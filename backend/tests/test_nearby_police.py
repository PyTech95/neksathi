"""Safety -> Nearby Police Stations: the server side.

The stations come from public OpenStreetMap ("Overpass") servers, which are free
and not always there. So three servers are asked (the next when one fails or is
slow), one question covers a wide circle and is kept for a month for anyone
standing inside it, and when no server answers an older answer for a place
nearby is given, not an error.
"""
import asyncio
import time
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import safety as S
from app.utils import now_utc

USER = {"id": "U1", "name": "Rakesh"}
run = asyncio.run
find = S.nearby_police.__wrapped__          # the function under the rate limiter
HERE = (28.4595, 77.0266)                   # Gurugram

ELEMENTS = [
    {"type": "node", "id": 1, "lat": 28.4720, "lon": 77.0300, "tags": {"name": "Commissioner Of Police", "phone": "0124-2311200"}},
    {"type": "way", "id": 2, "center": {"lat": 28.4601, "lon": 77.0301}, "tags": {"name": "Police Station Sadar", "addr:street": "MG Road", "addr:city": "Gurugram"}},
    {"type": "node", "id": 3, "lat": 28.4455, "lon": 77.0421, "tags": {}},
    {"type": "relation", "id": 4, "tags": {"name": "No place given"}},           # skipped: nowhere to put it
    {"type": "node", "id": 1, "lat": 28.4720, "lon": 77.0300, "tags": {"name": "Commissioner Of Police"}},   # twice in the data
]


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(S, "db", d)
    return d


@pytest.fixture
def servers(monkeypatch):
    """Stand-in map servers. servers.plan[url] = a list, an Exception, or a number of seconds to wait first."""
    class Servers:
        asked = []
        plan = {}
    box = Servers()
    box.asked, box.plan = [], {}
    monkeypatch.setattr(S, "_RESTING", {})                            # no server is "resting" from an earlier test

    async def ask(url, q):
        box.asked.append(url)
        what = box.plan.get(url, ELEMENTS)
        if isinstance(what, tuple):
            await asyncio.sleep(what[0])
            what = what[1]
        if isinstance(what, Exception):
            raise what
        return what
    monkeypatch.setattr(S, "_overpass_ask", ask)
    return box


def call(lat=HERE[0], lng=HERE[1], radius=8000):
    return run(find(None, lat=lat, lng=lng, radius=radius, user=USER))


def test_stations_come_nearest_first_with_name_phone_and_address(db, servers):
    out = call()
    assert out["cached"] is False and out["count"] == 3
    names = [s["name"] for s in out["stations"]]
    assert names == ["Police Station Sadar", "Commissioner Of Police", "Police Station"]     # no name -> "Police Station"
    assert out["stations"][0]["address"] == "MG Road, Gurugram" and out["stations"][1]["phone"] == "0124-2311200"
    assert [s["distance_km"] for s in out["stations"]] == sorted(s["distance_km"] for s in out["stations"])
    assert servers.asked == [S.OVERPASS_SERVERS[0]]          # the first server answered: the second was not asked


def test_an_answer_is_reused_for_someone_standing_nearby(db, servers):
    first = call()
    again = call(lat=HERE[0] + 0.004, lng=HERE[1] - 0.003)            # about 500 m away
    assert again["cached"] is True and again["count"] == 3
    assert len(servers.asked) == 1                                    # no second trip to the map server
    by_id = {s["id"]: s["distance_km"] for s in first["stations"]}
    assert any(by_id[s["id"]] != s["distance_km"] for s in again["stations"])      # measured from the new spot
    assert [s["distance_km"] for s in again["stations"]] == sorted(s["distance_km"] for s in again["stations"])


def test_one_question_covers_a_wide_circle(db, servers):
    """What was asked for plus 6 km is fetched once. Someone 5 km away is answered from
    it, and sees a station the first person was too far from."""
    far = {"type": "node", "id": 9, "lat": HERE[0] + 0.105, "lon": HERE[1], "tags": {"name": "Sector 9 Police Post"}}      # 11.7 km north
    servers.plan[S.OVERPASS_SERVERS[0]] = ELEMENTS + [far]
    first = call()
    assert "Sector 9 Police Post" not in [s["name"] for s in first["stations"]]            # beyond this person's 8 km
    there = call(lat=HERE[0] + 0.045)                                                       # 5 km north of the first person
    assert there["cached"] is True and len(servers.asked) == 1
    assert "Sector 9 Police Post" in [s["name"] for s in there["stations"]]                 # 6.7 km from here
    kept = run(db.police_cache.find_one({}))
    assert kept["v"] == 2 and kept["radius"] == 14000 and kept["asked"] == 8000 and kept["count"] == 4


def test_beyond_the_kept_circle_is_asked_fresh(db, servers):
    call()
    out = call(lat=HERE[0] + 0.06)                                    # about 6.7 km away: 6.7 + 8 is more than the 14 km kept
    assert out["cached"] is False and len(servers.asked) == 2
    assert run(db.police_cache.count_documents({})) == 2


def test_second_server_is_asked_when_the_first_fails(db, servers):
    servers.plan[S.OVERPASS_SERVERS[0]] = RuntimeError("HTTP 429")
    out = call()
    assert out["count"] == 3 and out["cached"] is False
    assert servers.asked == S.OVERPASS_SERVERS[:2]


def test_second_server_is_asked_alongside_a_slow_first_one(db, servers, monkeypatch):
    monkeypatch.setattr(S, "OVERPASS_HEDGE_S", 0.05)
    servers.plan[S.OVERPASS_SERVERS[0]] = (1.0, ELEMENTS)             # answers after a second
    servers.plan[S.OVERPASS_SERVERS[1]] = ELEMENTS[:2]                # answers at once
    began = time.monotonic()
    out = call()
    assert out["count"] == 2 and time.monotonic() - began < 0.7       # did not wait for the slow one


def test_no_server_answers_an_older_answer_from_nearby_is_given(db, servers):
    call()                                                            # kept
    run(db.police_cache.update_many({}, {"$set": {"checked_at": now_utc() - timedelta(days=40)}}))
    for url in S.OVERPASS_SERVERS:
        servers.plan[url] = RuntimeError("down")
    out = call(lat=HERE[0] + 0.03)                                    # about 3 km from the kept answer
    assert out["cached"] is True and out["stale"] is True and out["count"] >= 1
    assert all(s["distance_km"] <= 8 for s in out["stations"])


def test_no_server_and_nothing_kept_is_an_error_the_app_can_show(db, servers):
    for url in S.OVERPASS_SERVERS:
        servers.plan[url] = RuntimeError("down")
    with pytest.raises(HTTPException) as e:
        call()
    assert e.value.status_code == 502 and "Try again" in e.value.detail
    assert servers.asked == S.OVERPASS_SERVERS                        # every server was tried
    assert run(db.police_cache.count_documents({})) == 0              # a failure is never kept


def test_an_answer_is_asked_again_after_a_month(db, servers):
    call()
    run(db.police_cache.update_many({}, {"$set": {"checked_at": now_utc() - timedelta(days=29)}}))
    assert call()["cached"] is True and len(servers.asked) == 1
    run(db.police_cache.update_many({}, {"$set": {"checked_at": now_utc() - timedelta(days=31)}}))
    out = call()
    assert out["cached"] is False and len(servers.asked) == 2
    assert run(db.police_cache.count_documents({})) == 1              # the same row, refreshed


def test_none_found_is_kept_for_six_hours_only(db, servers):
    servers.plan[S.OVERPASS_SERVERS[0]] = []
    out = call()
    assert out == {"count": 0, "stations": [], "cached": False}
    assert call()["cached"] is True and len(servers.asked) == 1
    run(db.police_cache.update_many({}, {"$set": {"checked_at": now_utc() - timedelta(hours=7)}}))
    servers.plan[S.OVERPASS_SERVERS[0]] = ELEMENTS
    out = call()
    assert out["cached"] is False and out["count"] == 3


def test_a_smaller_search_does_not_stand_in_for_a_bigger_one(db, servers):
    call(radius=1000)                                                 # kept: 1 km + 6 km
    out = call(radius=8000)
    assert out["cached"] is False and len(servers.asked) == 2
    assert run(db.police_cache.count_documents({})) == 1              # the same spot: the wider answer took its place
    assert call(radius=5000)["cached"] is True                        # the wider answer covers 5 km
    assert all(s["distance_km"] <= 5 for s in call(radius=5000)["stations"])


def test_radius_is_kept_within_limits(db, servers):
    call(radius=10)
    call(lat=10.0, lng=76.0, radius=900000)
    kept = sorted((r["asked"], r["radius"]) for r in run(db.police_cache.find({}).to_list(10)))
    assert kept == [(1000, 7000), (25000, 31000)]


def test_only_servers_that_allow_apps_are_used():
    assert len(S.OVERPASS_SERVERS) >= 3 and all(u.startswith("https://") for u in S.OVERPASS_SERVERS)
    assert len({u.split("/")[2] for u in S.OVERPASS_SERVERS}) == len(S.OVERPASS_SERVERS)     # run by different people
    assert not any("overpass-api.de" in u for u in S.OVERPASS_SERVERS)      # its rules do not allow apps; it blocks repeat callers
    assert "neksathi.in" in S.OVERPASS_HEADERS["User-Agent"]                # the servers ask who is calling


def test_a_server_with_the_map_of_asia_only_is_not_asked_about_other_places(db, servers):
    asia = [u for u in S.OVERPASS_SERVERS if u in S.OVERPASS_REGION]
    assert asia and S.OVERPASS_SERVERS[0] in asia                     # the first one asked in India
    call()                                                            # Gurugram
    call(lat=8.08, lng=77.55)                                         # Kanyakumari, the southern tip
    call(lat=34.08, lng=74.80)                                        # Srinagar
    call(lat=11.62, lng=92.73)                                        # Port Blair
    assert servers.asked == [asia[0]] * 4
    servers.asked.clear()
    call(lat=51.5072, lng=-0.1276)                                    # London: it would say "nothing here"
    assert servers.asked == [u for u in S.OVERPASS_SERVERS if u not in asia][:1]


def test_a_server_that_just_failed_is_asked_last_for_a_while(db, servers, monkeypatch):
    a, b, c = S.OVERPASS_SERVERS[:3]
    servers.plan[a] = RuntimeError("HTTP 200 text/html")              # down: it sends an error page
    call()
    assert servers.asked == [a, b]
    servers.asked.clear()
    call(lat=HERE[0] + 0.5)                                           # another town: needs a server again
    assert servers.asked == [b]                                       # the one that failed is not waited for
    servers.asked.clear()
    servers.plan[b] = RuntimeError("HTTP 504 text/html")
    servers.plan[c] = RuntimeError("timed out")
    servers.plan[a] = ELEMENTS                                        # back again
    out = call(lat=HERE[0] + 1.0)
    assert servers.asked == [b, c, a] and out["cached"] is False      # still asked when the others fail
    servers.asked.clear()
    call(lat=HERE[0] + 1.5)
    assert servers.asked == [a]                                       # it answered: first in line again
    monkeypatch.setattr(S, "_RESTING", {b: S.time.monotonic() - 1})   # the rest is over
    assert S._servers_for(*HERE) == [a, b, c]


def test_when_there_are_too_many_places_the_kept_circle_is_only_as_wide_as_the_list(db, servers, monkeypatch):
    monkeypatch.setattr(S, "POLICE_KEEP", 2)
    call()
    kept = run(db.police_cache.find_one({}))
    assert kept["count"] == 2 and kept["radius"] < 2000               # as far as the second nearest station
    assert call()["cached"] is False                                  # so it cannot stand in for an 8 km search
    monkeypatch.setattr(S, "POLICE_KEEP", 1500)
    monkeypatch.setattr(S, "POLICE_ASK", 5)                           # the map server cut its list at 5
    call(lat=HERE[0] + 0.5)
    cut = run(db.police_cache.find_one({"lat": round(HERE[0] + 0.5, 3)}))
    assert cut["radius"] == 8000                                      # trusted for the asked circle only, not the wide one
    assert call(lat=HERE[0] + 0.5)["cached"] is True and call(lat=HERE[0] + 0.51)["cached"] is False


def test_answers_kept_the_old_way_are_asked_again_but_still_used_when_no_server_answers(db, servers):
    old = {"key": "28.46,77.027,8000", "lat": 28.46, "lng": 77.027, "radius": 8000, "checked_at": now_utc(),
           "stations": [{"id": "node/77", "name": "Old Row Station", "phone": None, "address": None, "latitude": 28.461, "longitude": 77.028, "distance_km": 0.2}]}
    run(db.police_cache.insert_one(dict(old)))
    out = call()
    assert out["cached"] is False and out["stations"][0]["name"] == "Police Station Sadar"   # asked the new, wider way
    run(db.police_cache.delete_many({"v": 2}))
    for url in S.OVERPASS_SERVERS:
        servers.plan[url] = RuntimeError("down")
    out = call()
    assert out["stale"] is True and [s["name"] for s in out["stations"]] == ["Old Row Station"]


def test_older_answers_for_the_same_neighbourhood_are_removed(db, servers):
    def row(key, lat, lng, days):
        return {"key": key, "v": 2, "lat": lat, "lng": lng, "radius": 14000, "asked": 8000, "count": 0, "stations": [],
                "checked_at": now_utc() - timedelta(days=days)}
    run(db.police_cache.insert_many([row("near-old", HERE[0] + 0.01, HERE[1], 40), row("near-new", HERE[0] + 0.02, HERE[1], 40.0 / 24 / 60),
                                     row("far-old", HERE[0] + 0.3, HERE[1], 40)]))
    run(db.police_cache.update_one({"key": "near-new"}, {"$set": {"radius": 100}}))       # too small to stand in
    call()
    keys = sorted(r["key"] for r in run(db.police_cache.find({}).to_list(10)))
    assert keys == sorted(["near-new", "far-old", f"{round(HERE[0], 3)},{round(HERE[1], 3)}"])


def test_how_the_last_question_went_is_kept_for_the_admin_health_page(db, servers):
    from app.routers.admin.system import maps_check
    assert maps_check({})[0] == "ok"
    a, b, c = S.OVERPASS_SERVERS[:3]
    servers.plan[a] = RuntimeError("HTTP 200 text/html")
    call()
    note = run(db.system_config.find_one({"id": "map_servers"}))
    assert note["ok_by"] == b.split("/")[2] and [(f["host"], f["why"]) for f in note["failed"]] == [(a.split("/")[2], "HTTP 200 text/html")] and "fail_at" not in note
    status, text = maps_check(note)
    assert status == "ok" and b.split("/")[2] in text and "India time" in text
    for url in (b, c):
        servers.plan[url] = RuntimeError("HTTP 504 text/html")
    with pytest.raises(HTTPException):
        call(lat=HERE[0] + 0.5)
    note = run(db.system_config.find_one({"id": "map_servers"}))
    status, text = maps_check(note)
    assert status == "warn" and "No outside map server answered" in text and "HTTP 504" in text and a.split("/")[2] in text
    assert "ok_by" in note                                            # when one last answered is still known


# ---------------------------------------------------------------- one server's answer
class _Resp:
    def __init__(self, status, body, ctype="application/json"):
        self.status_code, self._body, self.headers = status, body, {"content-type": ctype}

    def json(self):
        return self._body


def _client(resp, seen):
    class Client:
        def __init__(self, **kw):
            seen["kw"] = kw

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, data=None, headers=None):
            seen.update(url=url, data=data, headers=headers)
            return resp
    return Client


def test_one_server_good_answer(monkeypatch):
    seen = {}
    monkeypatch.setattr(S.httpx, "AsyncClient", _client(_Resp(200, {"elements": ELEMENTS}), seen))
    got = run(S._overpass_ask("https://x/api/interpreter", "QUERY"))
    assert got == ELEMENTS and seen["data"] == {"data": "QUERY"} and seen["headers"] == S.OVERPASS_HEADERS


@pytest.mark.parametrize("resp", [
    _Resp(429, {}),                                                   # too many requests
    _Resp(504, {}),                                                   # busy
    _Resp(200, "<html>moved</html>", "text/html"),                    # a page, not data
    _Resp(200, {"elements": [], "remark": "runtime error: Query timed out in 'query' at line 1 after 13 seconds."}),
])
def test_one_server_bad_answer_is_not_taken_as_no_stations(monkeypatch, resp):
    monkeypatch.setattr(S.httpx, "AsyncClient", _client(resp, {}))
    with pytest.raises(RuntimeError):
        run(S._overpass_ask("https://x/api/interpreter", "QUERY"))


# ---------------------------------------------------------------- hospitals: the same road, another kind of place
HOSPITALS = [
    {"type": "way", "id": 21, "center": {"lat": 28.4610, "lon": 77.0290}, "tags": {"name": "Civil Hospital", "phone": "0124-2322412", "addr:city": "Gurugram"}},
    {"type": "node", "id": 22, "lat": 28.4701, "lon": 77.0402, "tags": {"name:en": "City Care Hospital", "emergency:phone": "108"}},
    {"type": "node", "id": 23, "lat": 28.4400, "lon": 77.0100, "tags": {}},
]
hospitals = S.nearby_hospitals.__wrapped__


def test_hospitals_nearest_first_and_kept_apart_from_police(db, servers, monkeypatch):
    asked = []

    async def ask(url, q):
        asked.append(q)
        return HOSPITALS if '"amenity"="hospital"' in q else ELEMENTS
    monkeypatch.setattr(S, "_overpass_ask", ask)
    out = run(hospitals(None, lat=HERE[0], lng=HERE[1], radius=8000, user=USER))
    assert out["cached"] is False and [s["name"] for s in out["stations"]] == ["Civil Hospital", "City Care Hospital", "Hospital"]
    assert out["stations"][0]["phone"] == "0124-2322412" and out["stations"][1]["phone"] == "108"
    assert '"amenity"="hospital"' in asked[0] and "police" not in asked[0]
    police = call()                                                   # same place: police is asked on its own
    assert police["cached"] is False and police["stations"][0]["name"] == "Police Station Sadar"
    again = run(hospitals(None, lat=HERE[0] + 0.002, lng=HERE[1], radius=8000, user=USER))
    assert again["cached"] is True and again["stations"][0]["name"] == "Civil Hospital" and len(asked) == 2
    assert run(db.hospital_cache.count_documents({})) == 1 and run(db.police_cache.count_documents({})) == 1


def test_hospitals_no_server_and_nothing_kept(db, servers):
    for url in S.OVERPASS_SERVERS:
        servers.plan[url] = RuntimeError("down")
    with pytest.raises(HTTPException) as e:
        run(hospitals(None, lat=HERE[0], lng=HERE[1], radius=8000, user=USER))
    assert e.value.status_code == 502 and "hospitals" in e.value.detail
