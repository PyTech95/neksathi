"""Admin roles: the Super Admin creates admins with selected rights, and a
staff admin can only call the admin APIs of the sections they were given."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app import security
from app.routers.admin import team
from app.security import admin_can_call, admin_perms, is_super_admin

SUPER = {"id": "S1", "name": "Owner", "is_admin": True}                      # legacy admin: no role field
QR = {"id": "A1", "is_admin": True, "admin_role": "staff", "admin_perms": ["qr"]}
DEALER = {"id": "A2", "is_admin": True, "admin_role": "staff", "admin_perms": ["dealers"]}
CONTENT = {"id": "A3", "is_admin": True, "admin_role": "staff", "admin_perms": ["content"]}


def _db(monkeypatch):
    from app.services import audit as audit_svc
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(team, "db", db)
    monkeypatch.setattr(audit_svc, "db", db)
    return db


def test_admin_without_role_is_super_admin():
    assert is_super_admin(SUPER)
    assert "finance" in admin_perms(SUPER)
    assert admin_can_call(SUPER, "/api/admin/integrations/razorpay", "POST")


def test_staff_admin_only_reaches_own_sections():
    assert admin_can_call(QR, "/api/admin/qr/generate-bulk", "POST")
    assert not admin_can_call(QR, "/api/admin/users", "GET")
    assert not admin_can_call(QR, "/api/admin/vendors/V1", "PATCH")
    assert admin_can_call(DEALER, "/api/admin/vendors/V1/account", "POST")
    assert not admin_can_call(DEALER, "/api/admin/qr/generate-bulk", "POST")
    assert admin_can_call(CONTENT, "/api/admin/blog/posts", "POST")
    assert admin_can_call(CONTENT, "/api/admin/faqs", "POST")
    assert not admin_can_call(CONTENT, "/api/admin/support/tickets", "GET")


def test_read_only_extras_and_locked_by_default():
    # QR admin may list distributors (to give stock) but not change them.
    assert admin_can_call(QR, "/api/admin/vendors", "GET")
    assert not admin_can_call(QR, "/api/admin/vendors", "POST")
    # Anything not in the table is Super Admin only.
    assert not admin_can_call(DEALER, "/api/admin/integrations/razorpay", "GET")
    assert not admin_can_call(DEALER, "/api/admin/team", "GET")
    assert not admin_can_call(DEALER, "/api/admin/something-new", "GET")
    # A similar-looking prefix must not match.
    assert not admin_can_call(QR, "/api/admin/qrx", "GET")
    # Menu badges are open to every admin; non-admins get nothing.
    assert admin_can_call(CONTENT, "/api/admin/inbox/summary", "GET")
    assert not admin_can_call({"id": "U", "is_admin": False}, "/api/admin/qr", "GET")


def test_require_admin_blocks_a_staff_admin_on_another_section():
    class Req:
        method = "GET"
        class url:  # noqa: N801
            path = "/api/admin/users"
    with pytest.raises(HTTPException) as e:
        asyncio.run(security.require_admin(request=Req(), user=QR))
    assert e.value.status_code == 403
    assert asyncio.run(security.require_admin(request=Req(), user=SUPER))["id"] == "S1"
    with pytest.raises(HTTPException):
        asyncio.run(security.require_super_admin(user=QR))


def test_create_update_and_remove_admin(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await db.users.insert_one(dict(SUPER, email="owner@x.in"))
        made = await team.team_create(team.TeamCreateIn(
            name="  Ravi   Kumar ", email="Ravi@X.in", password="secret123", title="QR manager", perms=["orders", "qr"]),
            admin=SUPER)
        doc = await db.users.find_one({"id": made["id"]})
        listed = await team.team_list(_=SUPER)
        upd = await team.team_update(made["id"], team.TeamUpdateIn(perms=["dealers"], active=False), admin=SUPER)
        await team.team_remove(made["id"], admin=SUPER)
        gone = await db.users.find_one({"id": made["id"]})
        audit = await db.admin_audit.count_documents({})
        return made, doc, listed, upd, gone, audit

    made, doc, listed, upd, gone, audit = asyncio.run(go())
    assert made["name"] == "Ravi Kumar" and made["email"] == "ravi@x.in"
    assert made["perms"] == ["qr", "orders"] and made["full_access"] is False
    assert doc["admin_role"] == "staff" and doc["password_hash"] != "secret123"
    assert "password_hash" not in made
    assert listed["total"] == 2
    assert upd["perms"] == ["dealers"] and upd["active"] is False
    assert gone["is_admin"] is False and gone["suspended"] is True
    assert audit == 3


def test_team_guards(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await db.users.insert_one(dict(SUPER, email="owner@x.in"))
        errs = []
        for call in (
            lambda: team.team_create(team.TeamCreateIn(name="No Rights", email="a@x.in", password="secret123"), admin=SUPER),
            lambda: team.team_create(team.TeamCreateIn(name="Bad", email="b@x.in", password="secret123", perms=["root"]), admin=SUPER),
            lambda: team.team_create(team.TeamCreateIn(name="Dup", email="owner@x.in", password="secret123", perms=["qr"]), admin=SUPER),
            lambda: team.team_update("S1", team.TeamUpdateIn(full_access=False, perms=["qr"]), admin=SUPER),
            lambda: team.team_remove("S1", admin=SUPER),
        ):
            try:
                await call()
                errs.append(None)
            except HTTPException as e:
                errs.append(e.status_code)
        return errs

    assert asyncio.run(go()) == [400, 400, 400, 400, 400]


def test_last_super_admin_cannot_be_removed_by_another(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        await db.users.insert_one(dict(SUPER, email="owner@x.in"))
        second = await team.team_create(team.TeamCreateIn(
            name="Second Owner", email="two@x.in", password="secret123", full_access=True), admin=SUPER)
        actor = await db.users.find_one({"id": second["id"]})
        # With two Super Admins, one can switch the other off...
        await team.team_update("S1", team.TeamUpdateIn(active=False), admin=actor)
        # ...but then the last one cannot be demoted.
        try:
            await team.team_update(second["id"], team.TeamUpdateIn(full_access=False, perms=["qr"]), admin=SUPER)
            return None
        except HTTPException as e:
            return e.status_code

    assert asyncio.run(go()) == 400
