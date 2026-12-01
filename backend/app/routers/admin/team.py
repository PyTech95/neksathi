"""Admin team — the Super Admin creates more admins and chooses what each one
may open (only Distributors, only QR codes, only Content, ...).

Every endpoint here is Super Admin only. The rights themselves are enforced in
`app.security.require_admin`, so an admin who is not given a section gets a 403
from that section's API even if they type the address by hand.
"""
from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field

from app.db import db
from app.security import (ADMIN_PERM_KEYS, ADMIN_PERMS, admin_perms, canon_phone, hash_password,
                          is_super_admin, require_super_admin)
from app.utils import new_id, now_utc

router = APIRouter()

# Ready-made roles so the Super Admin can set up a common admin in one tap.
ROLE_PRESETS = [
    {"key": "dealer_manager", "label": "Distributor manager", "perms": ["dealers"]},
    {"key": "qr_manager", "label": "QR manager", "perms": ["qr", "orders"]},
    {"key": "content_manager", "label": "Content manager", "perms": ["content"]},
    {"key": "support_agent", "label": "Support agent", "perms": ["support", "users"]},
    {"key": "accounts", "label": "Accounts", "perms": ["finance", "dealers", "orders"]},
]


class TeamCreateIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    email: EmailStr
    password: str = Field(min_length=8, max_length=72)
    phone: Optional[str] = Field(default=None, max_length=20)
    title: Optional[str] = Field(default=None, max_length=60)   # shown as the role name
    full_access: bool = False                                    # another Super Admin
    perms: List[str] = []


class TeamUpdateIn(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=80)
    title: Optional[str] = Field(default=None, max_length=60)
    full_access: Optional[bool] = None
    perms: Optional[List[str]] = None
    active: Optional[bool] = None
    password: Optional[str] = Field(default=None, min_length=8, max_length=72)


def _clean_perms(perms: Optional[List[str]]) -> List[str]:
    bad = [p for p in (perms or []) if p not in ADMIN_PERM_KEYS]
    if bad:
        raise HTTPException(400, f"Unknown right: {', '.join(bad)}")
    return [k for k in ADMIN_PERM_KEYS if k in (perms or [])]


def _member_out(u: dict) -> dict:
    return {
        "id": u["id"], "name": u.get("name"), "email": u.get("email"), "phone": u.get("phone"),
        "title": u.get("admin_title"), "full_access": is_super_admin(u), "perms": admin_perms(u),
        "active": not u.get("suspended", False),
        "created_at": u.get("created_at"), "last_seen": u.get("last_seen"),
        "created_by_name": u.get("admin_created_by_name"),
        "must_change_password": bool(u.get("must_change_password")),
    }


_TEAM_TEXT = {"team.create": "Added an admin", "team.update": "Changed an admin's rights or login", "team.remove": "Removed an admin"}


async def _audit(actor: dict, action: str, target: dict, detail: Optional[dict] = None) -> None:
    from app.services.audit import audit
    await audit(actor, _TEAM_TEXT.get(action, action), target_type="admin", target_id=target.get("id"),
                target_name=target.get("name"), detail=detail)


async def _other_active_supers(exclude_id: str) -> int:
    n = 0
    async for u in db.users.find({"is_admin": True, "id": {"$ne": exclude_id}}):
        if is_super_admin(u) and not u.get("suspended"):
            n += 1
    return n


@router.get("/admin/team/permissions")
async def team_permissions(_: dict = Depends(require_super_admin)):
    """The list of rights and the ready-made roles, so the page and the server
    always agree on what can be given."""
    return {"permissions": ADMIN_PERMS, "presets": ROLE_PRESETS}


@router.get("/admin/team")
async def team_list(_: dict = Depends(require_super_admin)):
    items = []
    async for u in db.users.find({"is_admin": True}).sort("created_at", 1):
        items.append(_member_out(u))
    return {"items": items, "total": len(items)}


@router.post("/admin/team")
async def team_create(body: TeamCreateIn, admin: dict = Depends(require_super_admin)):
    email = body.email.lower().strip()
    if await db.users.find_one({"email": email}):
        raise HTTPException(400, "This email is already used by another account.")
    perms = [] if body.full_access else _clean_perms(body.perms)
    if not body.full_access and not perms:
        raise HTTPException(400, "Choose at least one right for this admin.")
    phone = (body.phone or "").strip()
    doc = {
        "id": new_id(), "email": email, "name": " ".join(body.name.split()),
        "phone": phone or "-", "password_hash": hash_password(body.password),
        "is_admin": True, "admin_role": "super" if body.full_access else "staff",
        "admin_perms": perms, "admin_title": (body.title or "").strip() or None,
        "admin_created_by": admin["id"], "admin_created_by_name": admin.get("name"),
        "email_verified": True, "suspended": False, "created_at": now_utc(),
        "must_change_password": True,       # they set their own password at first login
    }
    if phone:
        norm = canon_phone(phone)
        if norm and not await db.users.find_one({"phone_norm": norm}):
            doc["phone_norm"] = norm     # lets them sign in with the mobile number too
    await db.users.insert_one(dict(doc))
    await _audit(admin, "team.create", doc, {"full_access": body.full_access, "perms": perms})
    return _member_out(doc)


@router.patch("/admin/team/{user_id}")
async def team_update(user_id: str, body: TeamUpdateIn, admin: dict = Depends(require_super_admin)):
    u = await db.users.find_one({"id": user_id, "is_admin": True})
    if not u:
        raise HTTPException(404, "Admin not found")
    was_super = is_super_admin(u)
    upd: dict = {}
    if body.name is not None:
        upd["name"] = " ".join(body.name.split())
    if body.title is not None:
        upd["admin_title"] = body.title.strip() or None
    if body.full_access is not None:
        upd["admin_role"] = "super" if body.full_access else "staff"
    if body.perms is not None:
        upd["admin_perms"] = _clean_perms(body.perms)
    if body.active is not None:
        upd["suspended"] = not body.active
    if body.password:
        upd["password_hash"] = hash_password(body.password)
        upd["must_change_password"] = user_id != admin["id"]

    after = {**u, **upd}
    losing_super = was_super and (not is_super_admin(after) or after.get("suspended"))
    if losing_super:
        if user_id == admin["id"]:
            raise HTTPException(400, "You cannot remove your own Super Admin access.")
        if await _other_active_supers(user_id) == 0:
            raise HTTPException(400, "At least one Super Admin must remain.")
    if not is_super_admin(after) and not after.get("admin_perms"):
        raise HTTPException(400, "Choose at least one right for this admin.")
    if upd:
        await db.users.update_one({"id": user_id}, {"$set": upd})
        detail = {k: v for k, v in upd.items() if k != "password_hash"}
        if "password_hash" in upd:
            detail["password_changed"] = True
        await _audit(admin, "team.update", u, detail)
    return _member_out(after)


@router.delete("/admin/team/{user_id}")
async def team_remove(user_id: str, admin: dict = Depends(require_super_admin)):
    """Take away admin access. The login is switched off; nothing else is deleted."""
    u = await db.users.find_one({"id": user_id, "is_admin": True})
    if not u:
        raise HTTPException(404, "Admin not found")
    if user_id == admin["id"]:
        raise HTTPException(400, "You cannot remove yourself.")
    if is_super_admin(u) and await _other_active_supers(user_id) == 0:
        raise HTTPException(400, "At least one Super Admin must remain.")
    await db.users.update_one({"id": user_id}, {"$set": {
        "is_admin": False, "admin_perms": [], "suspended": True, "admin_removed_at": now_utc()}})
    await _audit(admin, "team.remove", u)
    return {"ok": True}
