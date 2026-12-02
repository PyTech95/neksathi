"""Packs (combos): the admin puts several plans together and sells them at one
price, for example "Family pack: Car QR + Key tag + Family safety pack".

A pack is a list of items; each item is a plan the customer could also buy on
its own (a vehicle QR plan, a tag QR plan or a safety service plan) and how
many of it. The customer adds the whole pack to the basket on "Buy a QR" (app
and website) and pays the pack price; the saving is taken off the items of the
pack. Everything else (one QR order per sticker, printing, shipping, plans
starting at payment) works as for single items.

A pack is on sale only while every plan in it is on sale.
"""
from __future__ import annotations

from collections import Counter
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db import db
from app.security import require_admin
from app.utils import new_id, now_utc

router = APIRouter()

VEHICLE_TYPES = ("car", "bike", "commercial", "tractor")
TAG_TYPES = ("person", "kid", "patient", "staff", "pet", "bag", "luggage", "keys", "phone", "laptop", "door")
MAX_PACK_ITEMS = 12          # stickers and services in one pack, counting quantities
PRODUCT_NAMES = {
    "car": "Car QR", "bike": "Bike QR", "commercial": "Truck or taxi QR", "tractor": "Tractor QR",
    "phone": "Phone tag", "laptop": "Laptop tag", "kid": "Child tag", "patient": "Patient tag",
    "person": "Person tag", "pet": "Pet tag", "bag": "Bag tag", "luggage": "Luggage tag",
    "keys": "Key tag", "door": "Smart doorbell", "staff": "Staff ID",
}


class PackItemIn(BaseModel):
    kind: Literal["vehicle", "tag", "service"]
    type: Optional[str] = Field(default=None, max_length=20)      # car / bike … or the tag type; empty for a service
    plan_id: str = Field(min_length=1, max_length=64)
    qty: int = Field(default=1, ge=1, le=10)


class PackIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: Optional[str] = Field(default=None, max_length=280)
    items: List[PackItemIn] = Field(min_length=1, max_length=MAX_PACK_ITEMS)
    price_cents: int = Field(ge=0, le=10_000_000)
    active: bool = True
    popular: bool = False
    sort: int = 0


async def _plan_of(kind: str, plan_id: str) -> Optional[dict]:
    coll = db.plans if kind == "vehicle" else db.tag_plans if kind == "tag" else db.service_plans
    return await coll.find_one({"id": plan_id})


def _norm_type(kind: str, t: Optional[str]) -> Optional[str]:
    if kind == "service":
        return None
    t = (t or "").strip().lower()
    return "car" if kind == "vehicle" and t in ("", "other") else t


async def _check(body: PackIn) -> dict:
    """The pack as it is stored: every plan must exist and fit its product."""
    items, seen_services, count = [], set(), 0
    for it in body.items:
        plan = await _plan_of(it.kind, it.plan_id)
        if not plan:
            raise HTTPException(422, "A plan in this pack no longer exists. Choose the plan again.")
        typ = _norm_type(it.kind, it.type)
        if it.kind == "vehicle":
            if typ not in VEHICLE_TYPES:
                raise HTTPException(422, "Choose the vehicle (car, bike, truck or taxi, tractor).")
            allowed = [t for t in (plan.get("applies_to") or []) if t]
            if allowed and typ not in allowed:
                raise HTTPException(422, f'The plan "{plan.get("name")}" is not for a {typ}.')
        elif it.kind == "tag":
            if typ not in TAG_TYPES or (plan.get("tag_type") and plan["tag_type"] != typ):
                raise HTTPException(422, f'The plan "{plan.get("name")}" is not for this kind of tag.')
        else:
            if it.plan_id in seen_services or it.qty != 1:
                raise HTTPException(422, "A safety service can be in a pack only once.")
            seen_services.add(it.plan_id)
        count += it.qty
        items.append({"kind": it.kind, "type": typ, "plan_id": it.plan_id, "qty": it.qty})
    if count > MAX_PACK_ITEMS:
        raise HTTPException(422, f"A pack can hold at most {MAX_PACK_ITEMS} items.")
    return {"name": body.name.strip(), "description": (body.description or "").strip() or None, "items": items,
            "price_cents": body.price_cents, "active": body.active, "popular": body.popular, "sort": body.sort}


async def pack_out(p: dict) -> dict:
    """A pack for the app, website and admin: every item with its plan name and
    price, the total of the items, and what the customer saves."""
    items, total, sellable = [], 0, True
    for it in p.get("items") or []:
        plan = await _plan_of(it["kind"], it["plan_id"])
        on_sale = bool(plan) and plan.get("active") is not False
        sellable = sellable and on_sale
        unit = int((plan or {}).get("price_cents") or 0)
        qty = int(it.get("qty") or 1)
        total += unit * qty
        items.append({
            "kind": it["kind"], "type": it.get("type"), "plan_id": it["plan_id"], "qty": qty,
            "product": (plan or {}).get("name") if it["kind"] == "service" else PRODUCT_NAMES.get(it.get("type") or "", "QR"),
            "plan_name": (plan or {}).get("name"), "unit_price_cents": unit,
            "validity_days": int((plan or {}).get("validity_days") or 365),
            "services": [s for s in ((plan or {}).get("services") or [])] if it["kind"] == "service" else None,
            "on_sale": on_sale})
    price = int(p.get("price_cents") or 0)
    return {"id": p["id"], "name": p.get("name"), "description": p.get("description"), "items": items,
            "price_cents": price, "total_cents": total, "save_cents": max(0, total - price),
            "active": bool(p.get("active", True)), "popular": bool(p.get("popular", False)),
            "sort": int(p.get("sort") or 0), "sellable": sellable, "currency": "INR"}


# ------------------------------------------------------------------ catalogue
@router.get("/packs")
async def list_packs():
    out = []
    async for p in db.packs.find({"active": True}).sort([("sort", 1), ("price_cents", 1)]):
        row = await pack_out(p)
        if row["sellable"]:
            out.append(row)
    return {"items": out}


@router.get("/admin/packs")
async def admin_packs(_: dict = Depends(require_admin)):
    out = []
    async for p in db.packs.find({}).sort([("sort", 1), ("price_cents", 1)]):
        row = await pack_out(p)
        carts = set()
        for coll in (db.qr_orders, db.service_orders):
            async for o in coll.find({"pack_id": p["id"], "paid": True}, {"cart_id": 1}).limit(5000):
                carts.add(o.get("cart_id"))
        row["sold"] = len(carts)
        out.append(row)
    return {"items": out}


@router.post("/admin/packs")
async def admin_pack_create(body: PackIn, _: dict = Depends(require_admin)):
    doc = {"id": new_id(), **(await _check(body)), "created_at": now_utc()}
    await db.packs.insert_one(dict(doc))
    return await pack_out(doc)


@router.put("/admin/packs/{pack_id}")
async def admin_pack_update(pack_id: str, body: PackIn, _: dict = Depends(require_admin)):
    r = await db.packs.update_one({"id": pack_id}, {"$set": {**(await _check(body)), "updated_at": now_utc()}})
    if not r.matched_count:
        raise HTTPException(404, "Pack not found")
    return await pack_out(await db.packs.find_one({"id": pack_id}))


@router.delete("/admin/packs/{pack_id}")
async def admin_pack_delete(pack_id: str, _: dict = Depends(require_admin)):
    """A pack that was ever bought is only switched off (its orders keep its name)."""
    p = await db.packs.find_one({"id": pack_id})
    if not p:
        raise HTTPException(404, "Pack not found")
    sold = await db.qr_orders.find_one({"pack_id": pack_id}) or await db.service_orders.find_one({"pack_id": pack_id})
    if sold:
        await db.packs.update_one({"id": pack_id}, {"$set": {"active": False}})
        return {"deleted": False, "switched_off": True}
    await db.packs.delete_one({"id": pack_id})
    return {"deleted": True}


# ------------------------------------------------------------------ the basket
def _line_key(ln: dict) -> tuple:
    item, doc = ln["item"], ln.get("doc") or {}
    if item.kind == "service":
        return ("service", None, item.plan_id)
    typ = doc.get("vehicle_type") if item.kind == "vehicle" else doc.get("tag_type")
    return (item.kind, _norm_type(item.kind, typ), item.plan_id)


async def apply_packs(lines: List[dict]) -> int:
    """Take each pack's saving off its items in the basket.

    `lines` are the checked basket lines ({"item", "doc", "plan", "price"}).
    Each gets "full" (the plan price), "pack" (the pack, or None) and
    "pack_disc"; "price" becomes what is left to pay for that line. A pack is
    honoured only when the basket holds exactly its items; otherwise the
    checkout stops with a clear message. Returns the total saving.
    """
    groups: dict = {}
    for ln in lines:
        ln["full"], ln["pack"], ln["pack_disc"] = ln["price"], None, 0
        pid = getattr(ln["item"], "pack_id", None)
        if pid:
            groups.setdefault(pid, []).append(ln)
    saved = 0
    for pid, group in groups.items():
        pack = await db.packs.find_one({"id": pid})
        if not pack or pack.get("active") is False:
            raise HTTPException(409, "This pack is no longer on sale. Remove it from your basket and add the items you want.")
        want = Counter()
        for it in pack.get("items") or []:
            want[(it["kind"], _norm_type(it["kind"], it.get("type")), it["plan_id"])] += int(it.get("qty") or 1)
        if Counter(_line_key(ln) for ln in group) != want:
            raise HTTPException(422, f'The pack "{pack.get("name")}" is not complete in your basket. Add the pack again from Buy a QR.')
        total = sum(ln["full"] for ln in group)
        disc = max(0, total - int(pack.get("price_cents") or 0))
        left = disc
        for ln in group:
            share = (disc * ln["full"] // total) if total else 0
            ln["pack"], ln["pack_disc"] = pack, share
            left -= share
        if left:                                   # rounding: the rest goes on the dearest item
            top = max(group, key=lambda x: x["full"] - x["pack_disc"])
            top["pack_disc"] += left
        for ln in group:
            ln["price"] = ln["full"] - ln["pack_disc"]
        saved += disc
    return saved
