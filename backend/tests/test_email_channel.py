"""Email as a third notification channel (alongside App + WhatsApp): the email
copy of a push goes only to recipients with a VERIFIED email who keep email on,
is gated by the admin's per-event tick, and never fires without SMTP configured.
Offline (mongomock), the way the other service tests run."""
import asyncio

from mongomock_motor import AsyncMongoMockClient

from app.services import notify_rules as nr

PAID = {"type": "payment_received", "title": "Payment received", "message": "₹499 received", "action_url": "/my-plans"}


def _setup(monkeypatch, configured=True):
    from app.services import email as email_mod   # deferred: avoids an import cycle at collection
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(nr, "db", db)
    nr.clear_cache()
    sent = []

    async def fake_send(to, subject, html, **k):
        sent.append((to, subject))
        return "mid"

    monkeypatch.setattr(email_mod, "send_email", fake_send)
    monkeypatch.setattr(email_mod, "email_configured", lambda: configured)
    return db, sent


def test_rules_expose_email_defaults(monkeypatch):
    _setup(monkeypatch)
    r = asyncio.run(nr.rules())
    assert r["payment_received"]["email"] is True      # record-worthy → default on
    assert r["sos"]["email"] is True                   # safety → default on
    assert r["referral"]["email"] is False             # low value → default off
    assert set(r["sos"].keys()) == {"app", "whatsapp", "email"}


def test_email_only_to_verified_opted_in(monkeypatch):
    db, sent = _setup(monkeypatch)

    async def run():
        await db.users.insert_many([
            {"id": "U1", "email": "a@x.com", "email_verified": True},
            {"id": "U2", "email": "b@x.com", "email_verified": False},                       # unverified
            {"id": "U3", "email_verified": True},                                             # no email
            {"id": "U4", "email": "d@x.com", "email_verified": True, "notify_prefs": {"email": False}},  # opted out
            {"id": "U5", "email": "e@x.com", "email_verified": True, "suspended": True},       # suspended
        ])
        return await nr.email_for_push(["U1", "U2", "U3", "U4", "U5"], PAID)

    n = asyncio.run(run())
    assert n == 1 and sent == [("a@x.com", "Payment received")]


def test_email_skipped_when_admin_unticked(monkeypatch):
    db, sent = _setup(monkeypatch)

    async def run():
        await db.users.insert_one({"id": "U1", "email": "a@x.com", "email_verified": True})
        await db.system_config.update_one({"id": "notify_rules"},
            {"$set": {"id": "notify_rules", "rules": {"payment_received": {"email": False}}}}, upsert=True)
        nr.clear_cache()
        return await nr.email_for_push(["U1"], PAID)

    assert asyncio.run(run()) == 0 and sent == []


def test_email_skipped_when_smtp_not_configured(monkeypatch):
    db, sent = _setup(monkeypatch, configured=False)

    async def run():
        await db.users.insert_one({"id": "U1", "email": "a@x.com", "email_verified": True})
        return await nr.email_for_push(["U1"], PAID)

    assert asyncio.run(run()) == 0 and sent == []


def test_unknown_event_not_emailed(monkeypatch):
    db, sent = _setup(monkeypatch)

    async def run():
        await db.users.insert_one({"id": "U1", "email": "a@x.com", "email_verified": True})
        return await nr.email_for_push(["U1"], {"type": "zzz_internal", "title": "x", "message": "y"})

    assert asyncio.run(run()) == 0 and sent == []


def test_save_one_toggle_keeps_other_channels(monkeypatch):
    # The page saves one toggle at a time; turning Email off must not reset the
    # WhatsApp tick the admin set earlier (and vice versa).
    db, _ = _setup(monkeypatch)

    async def run():
        admin = {"id": "A1", "name": "Admin"}
        await nr.save({"payment_received": {"whatsapp": False}}, admin)
        await nr.save({"payment_received": {"email": False}}, admin)
        nr.clear_cache()
        r = await nr.rules()
        return r["payment_received"]

    pr = asyncio.run(run())
    assert pr["app"] is True and pr["whatsapp"] is False and pr["email"] is False


def test_admin_view_has_email_fields(monkeypatch):
    _setup(monkeypatch)
    view = asyncio.run(nr.admin_view())
    item = next(i for g in view["groups"] for i in g["items"] if i["key"] == "sos")
    assert "email" in item and item["email_possible"] is True
