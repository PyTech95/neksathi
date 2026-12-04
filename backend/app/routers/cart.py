"""Buy several QR stickers in one payment (the app's "Buy a QR" page), and find
a sticker a customer got from a shop or distributor ("Activate my QR").

A cart is a group of ordinary QR orders (one per vehicle or tag, so printing,
shipping, tracking and refunds work exactly as for a single order) that share
one gateway order for the total. The plan of every item starts as soon as the
payment is complete.

Discounts follow the single-order rules: the referral discount, a coupon and
the wallet are used once, on the most expensive item.
"""
from __future__ import annotations

from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db import db
from app.routers import commerce as C
from app.security import current_user
from app.services import wallet as W
from app.services.stock_qr import read_value, approval_source, sticker_owner
from app.utils import new_id, now_utc

router = APIRouter()

MAX_ITEMS = 20


class CartItemIn(BaseModel):
    kind: Literal["vehicle", "tag", "service"]
    # the vehicle or tag (created first in the app); for a safety service, the service plan
    id: str = Field(min_length=1, max_length=64)
    plan_id: str = Field(min_length=1, max_length=64)
    # set on every item that came from a pack (combo), so the pack price applies
    pack_id: Optional[str] = Field(default=None, max_length=64)


class CartIn(BaseModel):
    items: List[CartItemIn] = Field(min_length=1, max_length=MAX_ITEMS)
    # needed only when a sticker is bought (safety services are not shipped)
    address: Optional[C.AddressIn] = None
    use_wallet: bool = False
    coupon_code: Optional[str] = None


class CartVerifyIn(BaseModel):
    cart_id: str
    razorpay_payment_id: Optional[str] = None
    razorpay_order_id: Optional[str] = None
    razorpay_signature: Optional[str] = None


async def _line(user: dict, item: CartItemIn) -> dict:
    """Check one item: it is the customer's, its plan exists, is on sale and is meant for it."""
    if item.kind == "service":
        plan = await db.service_plans.find_one({"id": item.plan_id})
        if not plan:
            raise HTTPException(404, "Service plan not found")
        if plan.get("active") is False:
            raise HTTPException(409, f'The plan "{plan.get("name")}" is no longer on sale.')
        return {"item": item, "doc": None, "plan": plan, "price": int(plan.get("price_cents") or 0)}
    if item.kind == "tag":
        doc = await db.tags.find_one({"id": item.id, "owner_id": user["id"]})
        if not doc:
            raise HTTPException(404, "Tag not found")
        plan = await C._get_tag_plan(item.plan_id)
        if plan.get("tag_type") and doc.get("tag_type") and plan["tag_type"] != doc["tag_type"]:
            raise HTTPException(422, f'The plan "{plan.get("name")}" is not for this kind of tag.')
    else:
        doc = await db.vehicles.find_one({"id": item.id, "owner_id": user["id"]})
        if not doc:
            raise HTTPException(404, "Vehicle not found")
        plan = await C._get_plan(item.plan_id)
        allowed = [t for t in (plan.get("applies_to") or []) if t]
        if allowed and (doc.get("vehicle_type") or "car") not in allowed:
            raise HTTPException(422, f'The plan "{plan.get("name")}" is not for a {doc.get("vehicle_type") or "vehicle"}.')
    if plan.get("active") is False:
        raise HTTPException(409, f'The plan "{plan.get("name")}" is no longer on sale.')
    return {"item": item, "doc": doc, "plan": plan, "price": int(plan.get("price_cents") or 0)}


@router.post("/cart/checkout")
async def cart_checkout(body: CartIn, user: dict = Depends(current_user)):
    if not user.get("phone_verified"):
        raise HTTPException(403, "Please verify your mobile number before ordering a QR")
    ids = [(i.kind, i.plan_id if i.kind == "service" else i.id) for i in body.items]
    if len(set(ids)) != len(ids):
        raise HTTPException(422, "The same item is in the cart twice.")
    if body.address is None and any(i.kind != "service" for i in body.items):
        raise HTTPException(422, "Please add a delivery address for the sticker.")
    from app.routers.packs import apply_packs
    lines = [await _line(user, i) for i in body.items]
    pack_saving = await apply_packs(lines)                  # a pack's saving comes off its own items
    lines.sort(key=lambda x: -x["price"])                   # other discounts go on the most expensive item

    from app.routers.admin.system import cart_wide_percent
    await C._supersede_pending(user["id"])
    cart_id = new_id()
    now = now_utc()
    docs = []
    first_coupon = None
    for n, ln in enumerate(lines):
        item, doc, plan, price = ln["item"], ln["doc"], ln["plan"], ln["price"]
        pack, pack_disc = ln["pack"], ln["pack_disc"]
        pack_fields = {"pack_id": pack["id"], "pack_name": pack.get("name"), "pack_discount_paise": pack_disc} if pack else {}
        oid = new_id()
        if n == 0:
            c_disc, coupon = await C._coupon(user, body.coupon_code, price, doc, "new")
            amount, ref_disc, wallet_used, hold_id, ref_ok = await C._price_for(
                user, price, use_wallet=body.use_wallet, doc=doc, record_id=oid, coupon_disc=c_disc, supersede=False)
            first_coupon = coupon
        else:
            # a percent coupon (50% off, free) is taken off every item of the cart
            pct = cart_wide_percent(first_coupon)
            coupon = first_coupon if pct else None
            c_disc = min(price, W.pct_of(price, pct)) if pct else 0
            amount, ref_disc, wallet_used, hold_id, ref_ok = price - c_disc, 0, 0, None, False
        common = {
            "id": oid, "user_id": user["id"], "cart_id": cart_id, "cart_position": n,
            "referral_discount_paise": ref_disc, "wallet_used_paise": wallet_used, "wallet_hold_entry_id": hold_id,
            "referral_eligible": ref_ok, **C._coupon_fields(coupon, c_disc),
            "plan_id": plan["id"], "plan_name": plan.get("name"), "validity_days": C.plan_validity(plan),
            "amount_paise": amount, "base_amount_paise": ln["full"], "discount_paise": ref_disc + wallet_used + c_disc + pack_disc,
            **pack_fields,
            "currency": "INR", "payment_id": None, "paid": False, "created_at": now,
        }
        if item.kind == "service":
            docs.append({**common, "kind": "service", "services": list(plan.get("services") or [])})
            continue
        target = ({"tag_id": doc["id"], "tag_type": doc.get("tag_type"), "number_plate": doc.get("name")}
                  if item.kind == "tag" else {"vehicle_id": doc["id"], "number_plate": doc.get("number_plate")})
        docs.append({
            "id": oid, "user_id": user["id"], "product_type": item.kind, **target,
            "cart_id": cart_id, "cart_position": n,
            "referral_discount_paise": ref_disc, "wallet_used_paise": wallet_used, "wallet_hold_entry_id": hold_id,
            "referral_eligible": ref_ok, **C._coupon_fields(coupon, c_disc),
            "plan_id": plan["id"], "plan_code": plan.get("code"), "plan_name": plan.get("name"),
            "validity_days": C.plan_validity(plan), "amount_paise": amount, "base_amount_paise": ln["full"],
            **pack_fields,
            "tokens_used": 0, "discount_paise": ref_disc + wallet_used + c_disc + pack_disc, "currency": "INR",
            "address": body.address.model_dump(), "status": "pending_payment",
            "payment_id": None, "paid": False, "sticker_code": None, "sticker_count": int(plan.get("sticker_count") or 1),
            "timeline": [{"status": "pending_payment", "at": now}], "created_at": now,
        })
    total = sum(d["amount_paise"] for d in docs)
    name = body.address.name if body.address else (user.get("name") or "")
    phone = (body.address.phone if body.address else None) or user.get("phone")
    prov = await C._provider_for(total, receipt=cart_id[:20], customer={"id": user["id"], "phone": phone, "name": name})
    for d in docs:
        d.update({"provider": prov["provider"], "provider_order_id": prov["order_id"], "cart_total_paise": total})
        if d.get("kind") == "service":
            await db.service_orders.insert_one(dict(d))
        else:
            await db.qr_orders.insert_one(dict(d))
    first = docs[0]
    names = ", ".join(d["plan_name"] if d.get("kind") == "service" else f'{d.get("number_plate") or "QR"} ({d["plan_name"]})' for d in docs)
    return {
        "cart_id": cart_id, "qr_order_ids": [d["id"] for d in docs if d.get("kind") != "service"],
        "service_order_ids": [d["id"] for d in docs if d.get("kind") == "service"],
        "provider_order_id": prov["order_id"], "amount_paise": total,
        "base_amount_paise": sum(d["base_amount_paise"] for d in docs),
        "referral_discount_paise": first["referral_discount_paise"], "wallet_used_paise": first["wallet_used_paise"],
        "coupon_discount_paise": int(first.get("coupon_discount_paise") or 0),
        "pack_discount_paise": pack_saving,
        "currency": "INR", "key_id": prov["key_id"], "dry_run": prov["dry_run"], **C._checkout_fields(prov),
        "name": "Nek Sathi", "description": names[:250],
        "prefill": {"name": name, "contact": phone},
    }


@router.post("/cart/verify")
async def cart_verify(body: CartVerifyIn, user: dict = Depends(current_user)):
    from app.routers.services import mark_service_paid, service_order_out
    orders = [o async for o in db.qr_orders.find({"cart_id": body.cart_id, "user_id": user["id"]}).sort("cart_position", 1)]
    svc = [o async for o in db.service_orders.find({"cart_id": body.cart_id, "user_id": user["id"]}).sort("cart_position", 1)]
    if not orders and not svc:
        raise HTTPException(404, "Order not found")
    both = sorted(orders + svc, key=lambda o: o.get("cart_position") or 0)
    unpaid = [o for o in orders if not o.get("paid")]
    unpaid_svc = [o for o in svc if not o.get("paid")]
    if unpaid or unpaid_svc:
        first = both[0]
        if first.get("superseded") and first.get("provider") in ("dry", "free"):
            raise HTTPException(409, "This checkout was replaced by a newer one. Please start again.")
        total = sum(int(o.get("amount_paise") or 0) for o in both)
        pid = await C._confirm_payment(first, body, amount_paise=total)
        for o in unpaid:
            await C._mark_order_paid(o, pid)
        for o in unpaid_svc:
            await mark_service_paid(o, pid)
    out = []
    for o in orders:
        product, tid = C._order_target(o)
        doc = await C._coll(product).find_one({"id": tid}) if tid else None
        out.append({"id": o["id"], "product_type": product, "number_plate": o.get("number_plate"),
                    "plan_name": o.get("plan_name"), "plan": C.plan_state(doc) if doc else None})
    services = [service_order_out(await db.service_orders.find_one({"id": o["id"]}) or o) for o in svc]
    return {"ok": True, "cart_id": body.cart_id, "orders": out, "services": services}


@router.get("/me/cart/{cart_id}")
async def my_cart(cart_id: str, user: dict = Depends(current_user)):
    """The orders of one cart (the paid screen and order help)."""
    from app.routers.services import service_order_out
    orders = [o async for o in db.qr_orders.find({"cart_id": cart_id, "user_id": user["id"]}).sort("cart_position", 1)]
    svc = [o async for o in db.service_orders.find({"cart_id": cart_id, "user_id": user["id"]}).sort("cart_position", 1)]
    if not orders and not svc:
        raise HTTPException(404, "Order not found")
    out = []
    for o in orders:
        product, tid = C._order_target(o)
        doc = await C._coll(product).find_one({"id": tid}) if tid else None
        row = C._order_out(o, doc)
        if product == "vehicle":
            row["vehicle_type"] = (doc or {}).get("vehicle_type") or "car"
        out.append(row)
    both = orders + svc
    return {"cart_id": cart_id, "paid": all(o.get("paid") for o in both),
            "amount_paise": sum(int(o.get("amount_paise") or 0) for o in both),
            "provider": both[0].get("provider"), "orders": out,
            "services": [service_order_out(o) for o in svc]}


# ----------------------------------------------------------- "Activate my QR"
FIND_MSG = {
    "empty": "Scan the QR on your sticker.",
    "item": "This QR is already set up for a vehicle or tag. Scan a new sticker.",
    "none": "We could not find this sticker. Check the code, or scan the QR.",
    "assigned": "This sticker is already activated.",
    "blocked": "This sticker is blocked. Please contact the shop or Nek Sathi support.",
    "many": "More than one sticker has this code. Please scan the QR instead.",
    "printing": "This sticker is not ready to use yet. Please contact the shop or Nek Sathi support.",
    "waiting": "This sticker is already waiting for approval.",
}


@router.get("/qr/find")
async def qr_find(value: str = "", user: dict = Depends(current_user)):
    """A customer looks up a sticker by its QR (scanned), its serial (NS-…) or
    the 6-digit code printed on it, before activating it."""
    kind, val = read_value(value)
    if kind in ("empty", "item"):
        return {"ok": False, "reason": kind, "message": FIND_MSG[kind]}
    inv = None
    if kind == "serial":
        inv = await db.qr_inventory.find_one({"serial_no": val}) or await db.qr_inventory.find_one({"serial_no": val.upper()})
    else:
        free = [d async for d in db.qr_inventory.find({"code": val, "status": {"$nin": ["assigned", "blocked", "printing"]}}).limit(2)]
        if len(free) > 1:
            return {"ok": False, "reason": "many", "message": FIND_MSG["many"]}
        inv = free[0] if free else await db.qr_inventory.find_one({"code": val})
    if not inv:
        return {"ok": False, "reason": "none", "message": FIND_MSG["none"]}
    status = inv.get("status") or ""
    if inv.get("void"):
        status = "blocked"
    if status in ("assigned", "blocked", "printing"):
        return {"ok": False, "reason": status, "message": FIND_MSG[status], "serial_no": inv.get("serial_no")}
    if inv.get("hold_request_id"):
        return {"ok": False, "reason": "waiting", "message": FIND_MSG["waiting"], "serial_no": inv.get("serial_no")}
    vendor_id = await sticker_owner(db, inv)
    vendor = await db.vendors.find_one({"id": vendor_id}, {"name": 1}) if vendor_id else None
    source = approval_source(inv, vendor_id)
    return {"ok": True, "serial_no": inv.get("serial_no"), "status": status,
            # A vehicle or tag sticker is activated after a yes: from the distributor whose box it
            # came in ("distributor"), or from the admin for Nek Sathi's own stock ("direct").
            "needs_approval": bool(source), "source": source,
            "intended_type": inv.get("intended_type"), "intended_subtype": inv.get("intended_subtype"),
            "shop": (vendor or {}).get("name"),
            "org_name": inv.get("org_name")}
