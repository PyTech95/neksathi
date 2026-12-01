"""Partner enquiries — people who filled the "Become a partner" form on the
website. The form already saved them and sent a push to the admins; this is
the screen behind that push: see each enquiry, mark it contacted / converted /
closed and keep a short note.
"""
from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db import db
from app.security import require_admin
from app.utils import now_utc, safe_regex

router = APIRouter()

STATUSES = ("new", "contacted", "converted", "closed")


def _out(p: dict) -> dict:
    return {
        "id": p["id"], "name": p.get("name"), "company": p.get("company"), "phone": p.get("phone"),
        "email": p.get("email"), "partner_type": p.get("partner_type"), "city": p.get("city"),
        "message": p.get("message"), "status": p.get("status") or "new", "note": p.get("admin_note"),
        "updated_by_name": p.get("updated_by_name"),
        "created_at": p["created_at"].isoformat() if hasattr(p.get("created_at"), "isoformat") else p.get("created_at"),
        "updated_at": p["updated_at"].isoformat() if hasattr(p.get("updated_at"), "isoformat") else p.get("updated_at"),
    }


@router.get("/admin/partners")
async def admin_partners(_: dict = Depends(require_admin), status: Optional[str] = None, q: Optional[str] = None,
                         skip: int = 0, limit: int = 50):
    filt: dict = {}
    if status in STATUSES:
        filt["status"] = status
    if q:
        rx = {"$regex": safe_regex(q), "$options": "i"}
        filt["$or"] = [{"name": rx}, {"company": rx}, {"phone": rx}, {"city": rx}, {"email": rx}]
    skip, limit = max(0, skip), max(1, min(200, limit))
    total = await db.partner_leads.count_documents(filt)
    items = [_out(p) async for p in db.partner_leads.find(filt).sort("created_at", -1).skip(skip).limit(limit)]
    counts = {s: await db.partner_leads.count_documents({"status": s}) for s in STATUSES}
    return {"total": total, "items": items, "counts": counts}


class PartnerUpdateIn(BaseModel):
    status: Optional[Literal["new", "contacted", "converted", "closed"]] = None
    note: Optional[str] = Field(default=None, max_length=500)


@router.patch("/admin/partners/{lead_id}")
async def admin_partner_update(lead_id: str, body: PartnerUpdateIn, admin: dict = Depends(require_admin)):
    p = await db.partner_leads.find_one({"id": lead_id})
    if not p:
        raise HTTPException(404, "Enquiry not found")
    upd: dict = {"updated_at": now_utc(), "updated_by_name": admin.get("name")}
    if body.status is not None:
        upd["status"] = body.status
    if body.note is not None:
        upd["admin_note"] = body.note.strip() or None
    await db.partner_leads.update_one({"id": lead_id}, {"$set": upd})
    return _out({**p, **upd})
