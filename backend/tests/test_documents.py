"""Vehicle papers in the app (insurance, PUC, RC, licence…) and the reminders
before each one ends."""
import asyncio
from datetime import date, timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import documents as D

U = {"id": "U1", "name": "Sunil Kumar"}
OTHER = {"id": "U2", "name": "Asha"}


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(D, "db", db)

    async def seed():
        await db.users.insert_many([{"id": "U1", "lang": "en"}, {"id": "U2", "lang": "hi"}])
        await db.vehicles.insert_many([{"id": "V1", "owner_id": "U1", "number_plate": "HR26DK8337"},
                                       {"id": "V9", "owner_id": "U2", "number_plate": "DL1CAA1111"}])
    asyncio.run(seed())
    return db


def _in(n):
    return (D._today() + timedelta(days=n))


async def _status(coro):
    try:
        await coro
        return 200
    except HTTPException as e:
        return e.status_code


def test_add_list_edit_delete_and_what_needs_attention_first(monkeypatch):
    _db(monkeypatch)

    async def go():
        ins = await D.add_document(D.DocIn(doc_type="insurance", vehicle_id="V1", number=" POL  123 ", expires_on=_in(200), photo_base64="QUJD"), user=U)
        puc = await D.add_document(D.DocIn(doc_type="puc", vehicle_id="V1", expires_on=_in(5)), user=U)
        lic = await D.add_document(D.DocIn(doc_type="licence", expires_on=_in(-3)), user=U)
        rc = await D.add_document(D.DocIn(doc_type="rc", vehicle_id="V1"), user=U)
        bad = [await _status(D.add_document(D.DocIn(doc_type="other"), user=U)),                       # needs a name
               await _status(D.add_document(D.DocIn(doc_type="insurance", vehicle_id="V9"), user=U)),   # not my vehicle
               await _status(D.my_document(ins["id"], user=OTHER)),
               await _status(D.delete_document(ins["id"], user=OTHER))]
        listed = await D.my_documents(user=U)
        one = await D.my_document(ins["id"], user=U)
        kept = await D.update_document(ins["id"], D.DocIn(doc_type="insurance", vehicle_id="V1", expires_on=_in(400)), user=U)   # photo not sent
        cleared = await D.update_document(ins["id"], D.DocIn(doc_type="insurance", vehicle_id="V1", expires_on=_in(400), photo_base64=""), user=U)
        await D.delete_document(rc["id"], user=U)
        after = await D.my_documents(vehicle_id="V1", user=U)
        return ins, puc, lic, bad, listed, one, kept, cleared, after

    ins, puc, lic, bad, listed, one, kept, cleared, after = asyncio.run(go())
    assert ins["number"] == "POL 123" and ins["number_plate"] == "HR26DK8337" and ins["status"] == "ok" and ins["days_left"] == 200
    assert puc["status"] == "soon" and lic["status"] == "expired" and lic["number_plate"] is None
    assert bad == [422, 404, 404, 404]
    assert [d["doc_type"] for d in listed["items"]] == ["licence", "puc", "insurance", "rc"]      # ended, soon, fine, no date
    assert "photo_base64" not in listed["items"][2] and listed["items"][2]["has_photo"] is True
    assert one["photo_base64"] == "QUJD"
    assert kept["has_photo"] is True and kept["days_left"] == 400 and cleared["has_photo"] is False
    assert [d["doc_type"] for d in after["items"]] == ["puc", "insurance"]


def test_reminders_go_once_per_milestone_and_again_after_a_new_date(monkeypatch):
    db = _db(monkeypatch)
    sent = []

    async def push(recipients, data, idempotency_key=None):
        sent.append((recipients[0], data["title"], data["message"], data["action_url"]))

    async def go():
        a = await D.add_document(D.DocIn(doc_type="insurance", vehicle_id="V1", expires_on=_in(7)), user=U)
        await D.add_document(D.DocIn(doc_type="puc", vehicle_id="V1", expires_on=_in(90)), user=U)             # too early
        await D.add_document(D.DocIn(doc_type="rc", vehicle_id="V1", expires_on=_in(0), remind=False), user=U)  # reminders off
        await D.add_document(D.DocIn(doc_type="licence", expires_on=_in(-2)), user=OTHER)                       # Hindi user, ended
        first = await D.send_document_reminders(push)
        second = await D.send_document_reminders(push)               # nothing new
        await D.update_document(a["id"], D.DocIn(doc_type="insurance", vehicle_id="V1", expires_on=_in(1)), user=U)
        third = await D.send_document_reminders(push)
        return first, second, third

    first, second, third = asyncio.run(go())
    assert (first, second, third) == (2, 0, 1)
    assert sent[0] == ("U1", "⏳ A paper ends soon", "Insurance (HR26DK8337) ends in 7 days. Renew it in time.", "/documents")
    assert sent[1][0] == "U2" and "ड्राइविंग लाइसेंस" in sent[1][2] and "निकल" in sent[1][1]
    assert sent[2][2] == "Insurance (HR26DK8337) ends in 1 day. Renew it in time."


def test_reminder_milestones():
    assert [D.reminder_bucket(n) for n in (45, 30, 8, 7, 2, 1, 0, -1, -40)] == [None, "d30", "d30", "d7", "d7", "d1", "d0", "expired", "expired"]
