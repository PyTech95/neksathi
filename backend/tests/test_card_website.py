"""Digital Card (Share Tap mini-website) — card CRUD with the new website
fields, the visitor inquiry flow (public submit → owner inbox → mark read),
the public card view, and the image-size safety cap."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

import server  # noqa: F401 — wires the FastAPI app + slowapi limiter so imports resolve
from app.routers import cards
from app.schemas import CardIn, CardMessageIn
from app.utils import now_utc

USER = {"id": "U1", "phone": "+919812345678"}
OTHER = {"id": "U2"}


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(cards, "db", db)

    async def _noop(*a, **k):
        return None

    monkeypatch.setattr(cards, "send_push", _noop)
    return db


def _card(**over):
    base = dict(display_name="Sunil Kumar", business_name="Herbveda Naturals",
                role="Founder", since_year="2012", about_us="About…",
                mission="Mission…", vision="Vision…", address="Shop 14, Noida",
                map_link="https://maps.google.com/?q=noida", whatsapp="9812345678",
                socials={"linkedin": "sunil"}, status="active")
    base.update(over)
    return CardIn(**base)


def test_create_and_get_card(monkeypatch):
    _db(monkeypatch)

    async def run():
        created = await cards.create_card(_card(), USER)
        assert created.qr_id
        assert created.business_name == "Herbveda Naturals"
        assert created.mission == "Mission…"
        got = await cards.get_card(created.id, USER)
        assert got.display_name == "Sunil Kumar"
        # another user cannot read it
        with pytest.raises(HTTPException) as ei:
            await cards.get_card(created.id, OTHER)
        assert ei.value.status_code == 404

    asyncio.run(run())


def test_update_card(monkeypatch):
    _db(monkeypatch)

    async def run():
        c = await cards.create_card(_card(), USER)
        updated = await cards.update_card(c.id, _card(business_name="New Biz", status="draft"), USER)
        assert updated.business_name == "New Biz"
        assert updated.status == "draft"

    asyncio.run(run())


def test_list_summary_has_unread_counts(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        c = await cards.create_card(_card(business_name="Biz A"), USER)
        await cards.create_card(_card(business_name="Biz B"), USER)
        await db.card_inquiries.insert_many([
            {"id": "i1", "card_id": c.id, "owner_id": "U1", "name": "A", "message": "m", "is_read": False, "created_at": now_utc()},
            {"id": "i2", "card_id": c.id, "owner_id": "U1", "name": "B", "message": "m", "is_read": False, "created_at": now_utc()},
            {"id": "i3", "card_id": c.id, "owner_id": "U1", "name": "C", "message": "m", "is_read": True, "created_at": now_utc()},
        ])
        lst = await cards.list_cards(USER)
        assert len(lst) == 2
        by_id = {x.id: x for x in lst}
        assert by_id[c.id].new_inquiries == 2            # only the 2 unread
        assert by_id[c.id].business_name == "Biz A"
        # summary must not leak heavy image blobs
        assert not hasattr(by_id[c.id], "slider_images")

    asyncio.run(run())


def test_public_view_and_inquiry_flow(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        c = await cards.create_card(_card(), USER)
        await db.users.insert_one({"id": "U1", "phone": "+919812345678"})

        # public view by qr_id (no auth)
        pub = await cards.public_card_view(c.qr_id)
        assert pub.business_name == "Herbveda Naturals"

        # visitor submits an inquiry (bypass the rate-limit wrapper via __wrapped__)
        msg = CardMessageIn(from_name="Ramesh", from_phone="9000000000", body="Price list chahiye")
        res = await cards.public_card_message.__wrapped__(None, c.qr_id, msg)
        assert res["ok"] is True

        # it lands in the owner's inbox, unread
        inbox = await cards.list_inquiries(c.id, USER)
        assert len(inbox) == 1
        assert inbox[0].name == "Ramesh" and inbox[0].is_read is False

        # an alert was also raised for immediate notification
        assert await db.alerts.count_documents({"card_id": c.id, "type": "card_message"}) == 1

        # list now shows 1 unread
        lst = await cards.list_cards(USER)
        assert lst[0].new_inquiries == 1

        # mark read → unread count drops to 0
        await cards.mark_read(c.id, inbox[0].id, USER)
        lst2 = await cards.list_cards(USER)
        assert lst2[0].new_inquiries == 0

    asyncio.run(run())


def test_inquiry_to_unknown_card_404(monkeypatch):
    _db(monkeypatch)

    async def run():
        with pytest.raises(HTTPException) as ei:
            await cards.public_card_message.__wrapped__(None, "nope", CardMessageIn(from_name="X", body="hi"))
        assert ei.value.status_code == 404

    asyncio.run(run())


def test_oversized_image_rejected(monkeypatch):
    _db(monkeypatch)
    with pytest.raises(Exception):  # pydantic ValidationError from the image cap
        _card(logo_base64="A" * 2_000_000)


def test_delete_card_removes_inquiries(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        c = await cards.create_card(_card(), USER)
        await db.card_inquiries.insert_one({"id": "i1", "card_id": c.id, "owner_id": "U1", "name": "A", "message": "m", "is_read": False, "created_at": now_utc()})
        await cards.delete_card(c.id, USER)
        assert await db.cards.count_documents({"id": c.id}) == 0
        assert await db.card_inquiries.count_documents({"card_id": c.id}) == 0

    asyncio.run(run())
