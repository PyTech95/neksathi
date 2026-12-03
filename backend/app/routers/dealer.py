from __future__ import annotations

from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from app.db import db
from app.schemas import DealerAccountIn, UserOut
from app.security import hash_password, require_admin, require_dealer, to_user_out
from app.utils import new_id, now_utc, safe_regex
from app.services.stock_qr import find_stock_qr

router = APIRouter()


@router.post("/admin/vendors/{vendor_id}/account", response_model=UserOut)
async def admin_create_dealer_account(vendor_id: str, payload: DealerAccountIn, _: dict = Depends(require_admin)):
    vendor = await db.vendors.find_one({"id": vendor_id})
    if not vendor:
        raise HTTPException(status_code=404, detail="Dealer not found")
    email = payload.email.lower().strip()
    if await db.users.find_one({"email": email}):
        raise HTTPException(status_code=400, detail="Email already in use")
    user = {
        "id": new_id(), "email": email,
        "name": (payload.name or vendor.get("name") or "Dealer").strip(),
        "phone": vendor.get("phone") or "-", "password_hash": hash_password(payload.password),
        "is_admin": False, "is_dealer": True, "vendor_id": vendor_id,
        "suspended": False, "created_at": now_utc(),
    }
    await db.users.insert_one(dict(user))
    await db.vendors.update_one({"id": vendor_id}, {"$set": {"account_email": email, "has_login": True}})
    return to_user_out(user)


async def _dealer_stock(vendor_name: str) -> dict:
    async def _c(extra):
        q = {"sold_to_vendor": vendor_name}
        q.update(extra)
        return await db.qr_inventory.count_documents(q)
    return {
        "assigned_total": await _c({}),           # total QR handed to this dealer
        "available": await _c({"status": "sold"}),  # with dealer, not yet activated
        "activated": await _c({"status": "assigned"}),  # sold to a customer & activated
        "blocked": await _c({"status": "blocked"}),
    }


@router.get("/dealer/me")
async def dealer_me(user: dict = Depends(require_dealer)):
    vendor = await db.vendors.find_one({"id": user["vendor_id"]})
    if not vendor:
        raise HTTPException(status_code=404, detail="Dealer profile not found")
    stock = await _dealer_stock(vendor["name"])
    return {
        "vendor": {"id": vendor["id"], "name": vendor["name"], "city": vendor.get("city"), "phone": vendor.get("phone"),
                   "contact_name": vendor.get("contact_name"), "email": vendor.get("email"),
                   "state": vendor.get("state"), "address": vendor.get("address"), "active": vendor.get("active", True)},
        "stock": stock,
    }


@router.get("/dealer/qr/lookup")
async def dealer_qr_lookup(value: str = "", user: dict = Depends(require_dealer)):
    """Check a sticker before the form is filled: the distributor scanned its QR
    or typed its serial or 6-digit code. Says whether it can be given out, and
    returns its serial number so the form shows the real one."""
    inv, problem = await find_stock_qr(db, value[:300], user["vendor_id"])
    if problem:
        # Another distributor's sticker: say so, but show nothing else about it.
        serial = inv.get("serial_no") if inv and problem[0] != 403 else None
        return {"ok": False, "serial_no": serial, "message": problem[1]}
    return {"ok": True, "serial_no": inv["serial_no"], "status": inv.get("status"),
            "sticker_count": max(1, int(inv.get("sticker_count") or 1)),      # an older packet: one QR on several stickers
            "message": "In your stock. Ready to give to the customer."}


@router.get("/dealer/inventory")
async def dealer_inventory(user: dict = Depends(require_dealer), status: Optional[str] = None, q: Optional[str] = None, limit: int = 200):
    vendor = await db.vendors.find_one({"id": user["vendor_id"]})
    if not vendor:
        raise HTTPException(status_code=404, detail="Dealer profile not found")
    filt: dict = {"sold_to_vendor": vendor["name"]}
    if status:
        filt["status"] = status
    if q:
        filt["serial_no"] = {"$regex": safe_regex(q), "$options": "i"}
    items = []
    async for d in db.qr_inventory.find(filt).sort("serial_no", 1).limit(limit):
        items.append({"id": d["id"], "serial_no": d["serial_no"], "status": d["status"], "sold_at": d.get("sold_at")})
    return {"count": len(items), "items": items}


@router.get("/dealer/boxes")
async def dealer_boxes(user: dict = Depends(require_dealer)):
    """The distributor's stock by box: how many packets came, how many are sold, how many are left."""
    vid = user["vendor_id"]
    by: dict = {}
    async for g in db.qr_inventory.aggregate([
        {"$match": {"sold_vendor_id": vid}},
        {"$group": {"_id": {"box": "$box_no", "s": "$status"}, "n": {"$sum": 1}, "first": {"$min": "$serial_no"}, "last": {"$max": "$serial_no"},
                    "at": {"$max": "$sold_at"}}},
    ]):
        b = by.setdefault(g["_id"].get("box") or "", {"box_no": g["_id"].get("box"), "total": 0, "left": 0, "sold": 0, "blocked": 0,
                                                      "first_serial": g["first"], "last_serial": g["last"], "given_at": g.get("at")})
        b["total"] += g["n"]
        b["first_serial"] = min(b["first_serial"], g["first"])
        b["last_serial"] = max(b["last_serial"], g["last"])
        if g.get("at") and (not b.get("given_at") or g["at"] > b["given_at"]):
            b["given_at"] = g["at"]
        st = g["_id"].get("s")
        b["left" if st == "sold" else "sold" if st == "assigned" else "blocked"] += g["n"]
    info = {}
    nos = [k for k in by if k]
    if nos:
        async for bx in db.qr_boxes.find({"box_no": {"$in": nos}}, {"box_no": 1, "product_type": 1, "product_subtype": 1, "sticker_count": 1, "status": 1}):
            info[bx["box_no"]] = bx
    out = []
    for k, b in by.items():
        bx = info.get(k) or {}
        out.append({**b, "product_type": bx.get("product_type"), "product_subtype": bx.get("product_subtype"),
                    "sticker_count": bx.get("sticker_count"), "box_blocked": bx.get("status") == "blocked"})
    out.sort(key=lambda x: (x["box_no"] is None, -(x["left"]), x["box_no"] or ""))
    # stickers a customer has scanned and that wait for this distributor's yes or no
    waiting = await db.qr_inventory.count_documents({"sold_vendor_id": vid, "status": "sold", "hold_request_id": {"$exists": True}})
    return {"boxes": out, "left": sum(b["left"] for b in out), "sold": sum(b["sold"] for b in out), "waiting": waiting}

