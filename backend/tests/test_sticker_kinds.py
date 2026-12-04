"""What a sticker says it is for, and the kinds an admin can add.

A tag sticker carries the tag's own name on its red band ("Key Safety QR",
"Bag Safety QR"). Before, every tag sticker of a print job carried the same
words. An admin can add a kind of their own with the "+" button.
"""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import commerce as cm
from app.routers.admin import packets as pk
from app.services import sticker_kinds as SK

ADMIN = {"id": "A1", "name": "Asha Admin", "is_admin": True}
run = asyncio.run


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(pk, "db", d)
    monkeypatch.setenv("FRONTEND_URL", "https://neksathi.in")
    return d


@pytest.mark.parametrize("kind,title", [
    ("Keys", "Key Safety QR"), ("keys", "Key Safety QR"),                 # the print job kind and the app's tag type
    ("Wallet / Documents", "Wallet Safety QR"), ("Luggage / Bag", "Bag Safety QR"), ("bag", "Bag Safety QR"),
    ("Pet", "Pet Safety QR"), ("Mobile / Gadget", "Mobile Safety QR"), ("phone", "Phone Safety QR"),
    ("Child / Kid", "Child Safety QR"), ("kid", "Child Safety QR"), ("Elderly / Senior", "Senior Safety QR"),
    ("Cycle", "Cycle Safety QR"), ("laptop", "Laptop Safety QR"), ("door", "Doorbell Safety QR"), ("Doorbell", "Doorbell Safety QR"),
    ("helmet", "Helmet Safety QR"), ("Laptop bag", "Laptop bag Safety QR"), ("  ID   card ", "ID card Safety QR"),
    ("Other", "Safety QR Tag"), ("", "Safety QR Tag"), (None, "Safety QR Tag"),
])
def test_a_tag_sticker_carries_the_tags_own_name(kind, title):
    assert SK.tag_sticker_title(kind) == title


def test_no_two_built_in_tag_kinds_share_a_title_and_all_fit_the_band():
    titles = [SK.tag_sticker_title(k) for k in SK.BUILTIN["tag"]]
    assert len(set(titles)) == len(titles)
    assert all(len(t) <= 34 for t in titles)


def test_a_vehicle_sticker_keeps_the_words_of_the_artwork():
    assert SK.sticker_title("vehicle", "Car") is None and SK.sticker_title(None, None) is None
    assert SK.sticker_title("tag", "Keys") == "Key Safety QR"


def test_the_customers_own_tag_sticker_uses_the_same_names():
    assert cm._tag_sticker_title("keys") == "Key Safety QR" and cm._tag_sticker_title("pet") == "Pet Safety QR"
    assert cm._tag_sticker_title("bag") != cm._tag_sticker_title("keys")          # before: both "IF FOUND, PLEASE RETURN"


def _titles_printed(monkeypatch, product_type, kind):
    """Make a small print job and return the title given to every sticker of its box file."""
    seen = []
    real = pk.render_sticker

    def spy(url, code="", title=None, serial=None):
        seen.append(title)
        return real(url, code, title=title, serial=serial)
    monkeypatch.setattr(pk, "render_sticker", spy)
    j = run(pk.print_job_create(pk.PrintJobIn(packets=3, box_size=3, product_type=product_type, product_subtype=kind), admin=ADMIN))
    t = run(pk.print_job_ticket(j["id"], pk.TicketIn(kind="stickers", box_no=j["box_nos"][0]), admin=ADMIN))
    html = run(pk.print_job_page(j["id"], ticket=t["ticket"])).body.decode()
    assert html.split('class="grid"')[1].count("<img ") == 3
    return seen


def test_print_file_of_a_keys_job_says_key_on_every_sticker(db, monkeypatch):
    assert _titles_printed(monkeypatch, "tag", "Keys") == ["Key Safety QR"] * 3


def test_print_file_of_a_wallet_job_and_of_a_car_job(db, monkeypatch):
    assert _titles_printed(monkeypatch, "tag", "Wallet / Documents") == ["Wallet Safety QR"] * 3
    assert _titles_printed(monkeypatch, "vehicle", "Car") == [None] * 3           # the artwork's "Vehicle Safety QR"


# ---------------------------------------------------------------- the "+" button
def test_kinds_list_has_the_built_in_kinds_and_what_each_sticker_says(db):
    kinds = run(pk.kinds_list(_=ADMIN))
    assert [k["name"] for k in kinds["tag"]] == SK.BUILTIN["tag"] and not any(k["custom"] for k in kinds["tag"])
    by = {k["name"]: k["title"] for k in kinds["tag"]}
    assert by["Keys"] == "Key Safety QR" and by["Wallet / Documents"] == "Wallet Safety QR" and by["Other"] == "Safety QR Tag"
    assert {k["title"] for k in kinds["vehicle"]} == {"Vehicle Safety QR"} and kinds["card"][0]["title"] is None


def test_admin_adds_a_kind_and_prints_it(db, monkeypatch):
    out = run(pk.kinds_add(pk.KindIn(product_type="tag", name="  helmet "), admin=ADMIN))
    assert out["added"] == "helmet"
    names = [k["name"] for k in out["kinds"]["tag"]]
    assert names[-1] == "Other" and names[-2] == "helmet"                         # the added kind sits before "Other"
    row = next(k for k in out["kinds"]["tag"] if k["name"] == "helmet")
    assert row["custom"] is True and row["title"] == "Helmet Safety QR"
    assert [k["name"] for k in out["kinds"]["vehicle"]] == SK.BUILTIN["vehicle"]  # only tags got it
    assert _titles_printed(monkeypatch, "tag", "helmet") == ["Helmet Safety QR"] * 3


@pytest.mark.parametrize("name,part", [("Keys", "already"), ("keys", "already"), ("x", "name"), ("<b>bad</b>", "letters"), ("a" * 30, "letters")])
def test_a_kind_that_is_there_or_not_a_name_is_refused(db, name, part):
    with pytest.raises(HTTPException) as e:
        run(pk.kinds_add(pk.KindIn(product_type="tag", name=name), admin=ADMIN))
    assert e.value.status_code == 422 and part in e.value.detail


def test_the_same_added_kind_twice_is_refused(db):
    run(pk.kinds_add(pk.KindIn(product_type="tag", name="Helmet"), admin=ADMIN))
    with pytest.raises(HTTPException) as e:
        run(pk.kinds_add(pk.KindIn(product_type="tag", name="HELMET"), admin=ADMIN))
    assert e.value.status_code == 422
    assert run(pk.kinds_add(pk.KindIn(product_type="vehicle", name="Helmet"), admin=ADMIN))["added"] == "Helmet"   # another product: fine


def test_an_added_kind_can_be_removed_a_built_in_one_cannot(db):
    run(pk.kinds_add(pk.KindIn(product_type="tag", name="Helmet"), admin=ADMIN))
    out = run(pk.kinds_remove(product_type="tag", name="helmet", admin=ADMIN))
    assert "Helmet" not in [k["name"] for k in out["kinds"]["tag"]]
    for name in ("Keys", "Helmet"):
        with pytest.raises(HTTPException) as e:
            run(pk.kinds_remove(product_type="tag", name=name, admin=ADMIN))
        assert e.value.status_code == 404
    assert [k["name"] for k in run(pk.kinds_list(_=ADMIN))["tag"]] == SK.BUILTIN["tag"]


def test_there_is_a_limit_to_added_kinds(db, monkeypatch):
    monkeypatch.setattr(SK, "MAX_CUSTOM", 2)
    run(pk.kinds_add(pk.KindIn(product_type="tag", name="Helmet"), admin=ADMIN))
    run(pk.kinds_add(pk.KindIn(product_type="tag", name="Umbrella"), admin=ADMIN))
    with pytest.raises(HTTPException) as e:
        run(pk.kinds_add(pk.KindIn(product_type="tag", name="Camera"), admin=ADMIN))
    assert e.value.status_code == 422 and "Remove one" in e.value.detail


def test_doorbell_is_a_built_in_tag_kind_and_is_listed_once(db):
    names = [k["name"] for k in run(pk.kinds_list(_=ADMIN))["tag"]]
    assert "Doorbell" in names and names[-1] == "Other" and names.index("Doorbell") == len(names) - 2
    assert next(k for k in run(pk.kinds_list(_=ADMIN))["tag"] if k["name"] == "Doorbell")["title"] == "Doorbell Safety QR"
    # an admin had added "doorbell" by hand before it became a built-in kind: it is not listed twice
    run(db.app_settings.update_one({"_id": "sticker_kinds"}, {"$set": {"tag": ["doorbell", "Aeroplane"]}}, upsert=True))
    names = [k["name"] for k in run(pk.kinds_list(_=ADMIN))["tag"]]
    assert [n for n in names if n.lower() == "doorbell"] == ["Doorbell"] and names[-2:] == ["Aeroplane", "Other"]
    with pytest.raises(HTTPException) as e:                                       # and it cannot be added again
        run(pk.kinds_add(pk.KindIn(product_type="tag", name="Doorbell"), admin=ADMIN))
    assert e.value.status_code == 422 and "already" in str(e.value.detail)
