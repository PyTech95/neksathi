"""Safety -> Nearby Police Stations: the server side.

The stations come from public OpenStreetMap ("Overpass") servers, which are free
and not always there. So an answer is kept and reused for anyone near the same
place, a second server is asked when the first fails or is slow, and when no
server answers an older answer for a place nearby is given, not an error.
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


def test_far_away_is_asked_fresh(db, servers):
    call()
    out = call(lat=HERE[0] + 0.03)                                    # about 3 km away
    assert out["cached"] is False and len(servers.asked) == 2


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


def test_an_answer_is_asked_again_after_a_week(db, servers):
    call()
    run(db.police_cache.update_many({}, {"$set": {"checked_at": now_utc() - timedelta(days=8)}}))
    out = call()
    assert out["cached"] is False and len(servers.asked) == 2
    assert run(db.police_cache.count_documents({})) == 1              # the same row, refreshed


def test_none_found_is_kept_for_half_an_hour_only(db, servers):
    servers.plan[S.OVERPASS_SERVERS[0]] = []
    out = call()
    assert out == {"count": 0, "stations": [], "cached": False}
    assert call()["cached"] is True and len(servers.asked) == 1
    run(db.police_cache.update_many({}, {"$set": {"checked_at": now_utc() - timedelta(minutes=40)}}))
    servers.plan[S.OVERPASS_SERVERS[0]] = ELEMENTS
    out = call()
    assert out["cached"] is False and out["count"] == 3


def test_a_smaller_search_does_not_stand_in_for_a_bigger_one(db, servers):
    call(radius=2000)
    out = call(radius=8000)
    assert out["cached"] is False and len(servers.asked) == 2
    assert call(radius=5000)["cached"] is True                        # the 8 km answer covers 5 km
    assert all(s["distance_km"] <= 5 for s in call(radius=5000)["stations"])


def test_radius_is_kept_within_limits(db, servers):
    call(radius=10)
    call(lat=10.0, lng=76.0, radius=900000)
    kept = sorted(r["radius"] for r in run(db.police_cache.find({}).to_list(10)))
    assert kept == [1000, 25000]


def test_only_servers_that_allow_apps_are_used():
    assert len(S.OVERPASS_SERVERS) >= 2 and all(u.startswith("https://") for u in S.OVERPASS_SERVERS)
    assert not any("overpass-api.de" in u for u in S.OVERPASS_SERVERS)      # its rules do not allow apps; it blocks repeat callers
    assert "neksathi.in" in S.OVERPASS_HEADERS["User-Agent"]                # the servers ask who is calling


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
