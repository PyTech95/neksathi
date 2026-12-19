"""Common Alert Engine (app/services/alert_engine.py) — the single fan-out used
by theft / SOS / overspeed / crash. Offline (mongomock)."""
import asyncio

from mongomock_motor import AsyncMongoMockClient

from app.services import alert_engine as ae


def _setup(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(ae, "db", db)
    pushes, smss = [], []

    async def fake_push(recipients=None, data=None, idempotency_key=None, **k):
        pushes.append({"to": list(recipients or []), "type": (data or {}).get("type"),
                       "key": idempotency_key, "data_only": bool(k.get("data_only"))})

    async def fake_wa(to, text, meta=None):
        return {"status": "skipped"}

    async def fake_sms(to, text, meta=None):
        smss.append(to)
        return {"status": "sent"}

    monkeypatch.setattr(ae, "send_push", fake_push)
    monkeypatch.setattr(ae, "notify_whatsapp", fake_wa)
    monkeypatch.setattr(ae, "send_sms", fake_sms)
    return db, pushes, smss


async def _circle(db):
    # OWN + two members; FAM2 joined by invite (no phone on circle entry → from account).
    await db.users.insert_many([
        {"id": "OWN", "name": "Ravi", "phone": "+9199000"},
        {"id": "FAM1", "name": "Sita", "phone": "+9199111"},
        {"id": "FAM2", "name": "Mohan", "phone": "+9199222"}])
    await db.family_members.insert_many([
        {"id": "m0", "user_id": "OWN", "family_id": "F1", "phone": "+9199000"},
        {"id": "m1", "user_id": "FAM1", "family_id": "F1", "phone": "+9199111"},
        {"id": "m2", "user_id": "FAM2", "family_id": "F1"}])  # no phone on entry


def test_family_user_ids_and_contacts(monkeypatch):
    db, *_ = _setup(monkeypatch)

    async def run():
        await _circle(db)
        ids = await ae.family_user_ids("OWN")
        contacts = await ae.family_contacts("OWN")
        return ids, contacts

    ids, contacts = asyncio.run(run())
    assert set(ids) == {"FAM1", "FAM2"}          # owner excluded
    phones = {c["phone"] for c in contacts}
    assert phones == {"+9199111", "+9199222"}    # FAM2's phone filled from account


def test_dispatch_owner_family_records_and_idempotent(monkeypatch):
    db, pushes, smss = _setup(monkeypatch)

    async def run():
        await _circle(db)
        await ae.dispatch_alert(
            user_id="OWN", kind="theft", event_id="E1",
            owner_push={"type": "theft", "title": "t", "message": "m"},
            family_push={"type": "theft_siren", "title": "t", "message": "m"},
            data_only_family=True,
            family_visible_push={"type": "theft", "title": "t", "message": "m"},
            sms_text="help",
        )
        # retry → no duplicate event row
        await ae.dispatch_alert(
            user_id="OWN", kind="theft", event_id="E1",
            owner_push={"type": "theft", "title": "t", "message": "m"})
        evs = await db.alert_events.find({"id": "E1"}).to_list(length=5)
        dels = await db.alert_deliveries.find({"event_id": "E1"}).to_list(length=50)
        return evs, dels

    evs, dels = asyncio.run(run())
    assert len(evs) == 1 and evs[0]["kind"] == "theft" and evs[0]["status"] == "pending"
    # owner visible push (idem = event_id)
    assert any(p["to"] == ["OWN"] and p["type"] == "theft" and not p["data_only"] for p in pushes)
    # family siren (data-only, fam- key) + family visible (famn- key)
    assert any(set(p["to"]) == {"FAM1", "FAM2"} and p["type"] == "theft_siren" and p["data_only"] for p in pushes)
    assert any(set(p["to"]) == {"FAM1", "FAM2"} and p["type"] == "theft" and p["key"] == "famn-E1" for p in pushes)
    # SMS fallback hit both family numbers
    assert set(smss) == {"+9199111", "+9199222"}
    # deliveries recorded (push + sms)
    assert any(d["channel"] == "push" for d in dels) and any(d["channel"] == "sms" for d in dels)


def test_override_recipients_subset(monkeypatch):
    db, pushes, smss = _setup(monkeypatch)

    async def run():
        await _circle(db)
        # SOS-style: only a chosen subset, with explicit contacts.
        await ae.dispatch_alert(
            user_id="OWN", kind="sos", event_id="S1",
            family_user_ids_override=["FAM1"],
            family_push={"type": "sos", "title": "sos", "message": "m"},
            family_idem="sos-S1", data_only_family=True,
            contacts_override=[{"name": "Sita", "phone": "+9199111"}],
            sms_text="SOS",
        )
        return pushes, smss

    pushes, smss = asyncio.run(run())
    assert any(p["to"] == ["FAM1"] and p["type"] == "sos" and p["key"] == "sos-S1" for p in pushes)
    assert smss == ["+9199111"]          # only the chosen contact, not the whole circle


def test_no_family_still_owner(monkeypatch):
    db, pushes, smss = _setup(monkeypatch)

    async def run():
        await db.users.insert_one({"id": "SOLO", "name": "Solo"})
        await ae.dispatch_alert(
            user_id="SOLO", kind="overspeed", event_id="O1",
            owner_push={"type": "overspeed_self", "title": "slow", "message": "m"})
        return pushes

    pushes = asyncio.run(run())
    assert len(pushes) == 1 and pushes[0]["to"] == ["SOLO"]
