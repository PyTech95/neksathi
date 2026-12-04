"""A customer activates stickers they have in hand.

Every sticker has its own QR. In the app the customer scans the stickers of one
vehicle (front and back; a bike may add the helmet) or of one tag, says what
they are for, picks a plan and sends a request. Who answers it depends on where
the stickers came from:

  from a distributor's box   that distributor accepts it (the plan price leaves
      ("distributor")        their wallet, as in any sale of theirs) or rejects
                             it. The admin sees these too and can answer for them.
  straight from Nek Sathi    the admin accepts or rejects it. On accepting, the
      ("direct")             admin says how the plan is paid: already paid to
                             Nek Sathi (the plan starts at once), or the customer
                             pays in the app (the plan starts with that payment).

Until it is answered the stickers are kept for this request (nobody else can
use them) and nothing is active. The customer is told "Waiting for approval
from Nek Sathi"; a distributor is not named to them.
"""
from __future__ import annotations

from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db import db
from app.security import current_user, require_admin, require_dealer
from app.services import wallet as W
from app.services.first_scan import FIRST_SCAN_TIMES
from app.services.stock_qr import approval_source, check_sticker_count, read_value, slots_for, sticker_owner, sticker_total
from app.utils import new_id, now_utc

router = APIRouter()

MAX_PENDING = 10
STATUS_TEXT = {"pending": "Waiting for approval", "working": "Waiting for approval", "approved": "Activated",
               "rejected": "Not approved", "cancelled": "Cancelled"}
NEEDS_APPROVAL_MSG = "These stickers are activated after approval. Send them for approval from the Nek Sathi app."


class ActivationIn(BaseModel):
    serials: List[str] = Field(min_length=1, max_length=4)       # scanned QR, serial or 6-digit code of each sticker
    kind: Literal["vehicle", "tag"] = "vehicle"
    number_plate: Optional[str] = Field(default=None, max_length=20)
    vehicle_type: str = Field(default="car", max_length=20)
    make_model: Optional[str] = Field(default=None, max_length=60)
    tag_type: Optional[str] = Field(default=None, max_length=20)
    item_name: Optional[str] = Field(default=None, max_length=60)
    plan_id: str = Field(min_length=1, max_length=64)


class AcceptIn(BaseModel):
    plan_id: Optional[str] = Field(default=None, max_length=64)   # the distributor may pick another plan before accepting
    # Stickers straight from Nek Sathi (the admin answers): True = the plan is already paid to
    # Nek Sathi, it starts now; False = the customer pays in the app. Not used for a distributor's stickers.
    paid: Optional[bool] = None


class RejectIn(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=200)


def _label(r: dict) -> str:
    return (r.get("item_name") if r.get("kind") == "tag" else r.get("number_plate")) or ("Tag" if r.get("kind") == "tag" else "Vehicle")


def _direct(r: dict) -> bool:
    """Stickers straight from Nek Sathi's stock: the admin answers, not a distributor."""
    return not r.get("vendor_id")


def _out(r: dict, staff: bool = False) -> dict:
    out = {
        "id": r["id"], "status": "pending" if r.get("status") == "working" else r.get("status"),
        "source": "direct" if _direct(r) else "distributor",
        "status_text": STATUS_TEXT.get(r.get("status") or "", r.get("status")),
        "kind": r.get("kind"), "label": _label(r), "number_plate": r.get("number_plate"), "vehicle_type": r.get("vehicle_type"),
        "tag_type": r.get("tag_type"), "item_name": r.get("item_name"),
        "plan_id": r.get("plan_id"), "plan_name": r.get("plan_name"), "stickers": len(r.get("inv_ids") or []),
        "created_at": r.get("created_at"), "answered_at": r.get("answered_at"), "reason": r.get("reason"),
        "vehicle_id": r.get("vehicle_id"), "tag_id": r.get("tag_id"),
        # accepted with "the customer pays in the app" and not paid yet: see activation_mine
        "needs_payment": False,
    }
    if _direct(r):
        # Nek Sathi's own price: the customer may pay it in the app. A shop's price is between the shop and the customer.
        out["plan_price_paise"] = int(r.get("plan_price_paise") or 0)
    if staff:
        out.update({"customer_name": r.get("user_name"), "customer_phone": r.get("user_phone"), "user_id": r.get("user_id"),
                    "plan_price_paise": int(r.get("plan_price_paise") or 0), "vendor_id": r.get("vendor_id"),
                    "vendor_name": r.get("vendor_name"), "serials": r.get("serials") or [],
                    "answered_by": r.get("answered_by_name"), "plan_paid": r.get("plan_paid")})
    return out


async def _find_sticker(raw: str) -> Optional[dict]:
    kind, val = read_value(raw)
    if kind in ("empty", "item"):
        return None
    if kind == "code":
        rows = [d async for d in db.qr_inventory.find({"code": val, "status": "sold"}).limit(2)]
        if len(rows) == 1:
            return rows[0]
        if len(rows) > 1:
            raise HTTPException(409, "More than one sticker has this code. Please scan the QR instead.")
    return await db.qr_inventory.find_one({"serial_no": val}) or await db.qr_inventory.find_one({"serial_no": val.upper()})


async def _plan_for(kind: str, plan_id: str, vehicle_type: Optional[str], tag_type: Optional[str]) -> dict:
    from app.routers import commerce as cm
    if kind == "tag":
        plan = await cm._get_tag_plan(plan_id)
        if plan.get("active") is False or (plan.get("tag_type") and plan.get("tag_type") != tag_type):
            raise HTTPException(422, "Pick a plan for this kind of tag.")
        return plan
    plan = await cm._get_plan(plan_id, None)
    allowed = [t for t in (plan.get("applies_to") or []) if t]
    if allowed and (vehicle_type or "car") not in allowed:
        raise HTTPException(422, f'The plan "{plan.get("name")}" is not for a {vehicle_type or "vehicle"}. Pick a plan for this vehicle.')
    return plan


async def _release(rid: str) -> None:
    await db.qr_inventory.update_many({"hold_request_id": rid}, {"$unset": {"hold_request_id": "", "hold_at": ""}})


async def _tell_customer(r: dict, title: str, message: str, url: str) -> None:
    await W._push([r["user_id"]], {"type": "activation", "title": title, "message": message, "action_url": url,
                                   "event_id": f'act-{r["id"]}-{r.get("status")}'})


async def _tell_admins(title: str, message: str, key: str) -> None:
    """A message to the admins who look after the stickers (Super Admin and the "QR stickers" right)."""
    try:
        ids = [a["id"] async for a in db.users.find({"is_admin": True, "suspended": {"$ne": True}})
               if (a.get("admin_role") or "super") == "super" or "qr" in (a.get("admin_perms") or [])]
        await W._push(ids, {"type": "activation_admin", "title": title, "message": message,
                            "action_url": "/admin/qr?tab=asks", "event_id": key})
    except Exception:
        pass


def _rs(paise) -> str:
    v = int(paise or 0) / 100
    return f"\u20b9{v:,.0f}" if float(v).is_integer() else f"\u20b9{v:,.2f}"


# =========================================================================== the customer
@router.post("/me/activations")
async def activation_create(body: ActivationIn, user: dict = Depends(current_user)):
    from app.routers import commerce as cm
    kind = body.kind
    extra: dict = {}
    if kind == "vehicle":
        plate = cm._clean_plate(body.number_plate or "")
        if len(plate) < 4:
            raise HTTPException(422, "Enter the vehicle number.")
        vtype = (body.vehicle_type or "car").strip().lower()
        extra = {"number_plate": plate, "vehicle_type": vtype, "make_model": " ".join((body.make_model or "").split()) or None}
        plan = await _plan_for(kind, body.plan_id, vtype, None)
    else:
        tag_type = (body.tag_type or "").strip().lower()
        if tag_type not in cm.TAG_SALE_TYPES:
            raise HTTPException(422, "Choose what the tag is for.")
        extra = {"tag_type": tag_type, "item_name": " ".join((body.item_name or "").split()) or None}
        plan = await _plan_for(kind, body.plan_id, None, tag_type)
    phone = (user.get("phone") or "").strip()
    if len("".join(ch for ch in phone if ch.isdigit())) < 10:
        raise HTTPException(400, "Add your mobile number in Settings first.")

    stickers, seen, owners = [], set(), set()
    for raw in body.serials:
        if not (raw or "").strip():
            continue
        d = await _find_sticker(raw[:300])
        if not d:
            raise HTTPException(404, "We could not find one of these stickers. Scan it again.")
        if d["id"] in seen:
            raise HTTPException(409, cm.SAME_STICKER_MSG)
        seen.add(d["id"])
        st = d.get("status")
        if st == "assigned":
            raise HTTPException(409, "One of these stickers is already activated.")
        if st in ("blocked", "printing") or d.get("void"):
            raise HTTPException(409, "One of these stickers cannot be used. Please contact the shop or Nek Sathi support.")
        if d.get("hold_request_id"):
            raise HTTPException(409, "One of these stickers is already waiting for approval.")
        owner = await sticker_owner(db, d)          # a distributor, or None for Nek Sathi's own stock
        if approval_source(d, owner) is None:
            raise HTTPException(409, "One of these stickers is a digital card or belongs to an organisation. Scan it on its own to activate it.")
        owners.add(owner)
        stickers.append(d)
    wrong = check_sticker_count(kind, extra.get("vehicle_type"), len(stickers), sticker_total(stickers))
    if wrong:
        raise HTTPException(422, wrong)
    if len(owners) != 1:
        raise HTTPException(409, "These stickers were not bought from the same place. Use the stickers you got together.")
    vendor_id = owners.pop()                        # None: straight from Nek Sathi, the admin answers
    if await db.activation_requests.count_documents({"user_id": user["id"], "status": {"$in": ["pending", "working"]}}) >= MAX_PENDING:
        raise HTTPException(429, "You already have many requests waiting. Please wait for them to be answered.")
    vendor = await db.vendors.find_one({"id": vendor_id}, {"name": 1}) if vendor_id else None

    rid, now, held = new_id(), now_utc(), []
    for d in stickers:        # keep each sticker for this request; two requests can never hold the same one
        res = await db.qr_inventory.update_one({"id": d["id"], "status": d.get("status"), "hold_request_id": None},
                                               {"$set": {"hold_request_id": rid, "hold_at": now}})
        if res.modified_count != 1:
            await _release(rid)
            raise HTTPException(409, "One of these stickers was just used somewhere else. Scan again.")
        held.append(d["id"])
    req = {"id": rid, "status": "pending", "user_id": user["id"], "user_name": user.get("name"), "user_phone": phone,
           "vendor_id": vendor_id, "vendor_name": (vendor or {}).get("name"),
           "source": "distributor" if vendor_id else "direct", "kind": kind, **extra,
           "plan_id": plan["id"], "plan_name": plan.get("name"), "plan_price_paise": int(plan.get("price_cents") or 0),
           "serials": [d["serial_no"] for d in stickers], "inv_ids": held, "created_at": now}
    await db.activation_requests.insert_one(dict(req))
    who = user.get("name") or "A customer"
    if vendor_id:
        await W.notify_vendor(vendor_id, "Activation request",
                              f"{who} wants to activate {_label(req)}. Accept it if you sold these stickers.",
                              url="/dealer", key=f"act-{rid}", kind="activation_request")
    else:
        await _tell_admins("Activation request",
                           f"{who} wants to activate {_label(req)} with stickers from Nek Sathi stock. Accept or reject it.",
                           f"act-{rid}")
    return _out(req)


@router.get("/me/activations")
async def activation_mine(user: dict = Depends(current_user)):
    rows = [r async for r in db.activation_requests.find({"user_id": user["id"]}).sort("created_at", -1).limit(20)]
    items = [_out(r) for r in rows]
    for out, r in zip(items, rows):
        # Accepted with "the customer pays in the app": it waits for that payment until the plan has started.
        if r.get("status") == "approved" and r.get("plan_paid") is False:
            coll = db.tags if r.get("kind") == "tag" else db.vehicles
            item = await coll.find_one({"id": r.get("tag_id") or r.get("vehicle_id"), "owner_id": user["id"]}, {"plan_expires_at": 1})
            out["needs_payment"] = bool(item) and not item.get("plan_expires_at")
    return {"items": items,
            "pending": sum(1 for r in rows if r.get("status") in ("pending", "working"))}


@router.delete("/me/activations/{rid}")
async def activation_cancel(rid: str, user: dict = Depends(current_user)):
    r = await db.activation_requests.find_one_and_update(
        {"id": rid, "user_id": user["id"], "status": "pending"},
        {"$set": {"status": "cancelled", "answered_at": now_utc()}})
    if r is None:
        raise HTTPException(409, "This request is already answered.")
    await _release(rid)
    return {"ok": True}


# =========================================================================== accept / reject (distributor and admin)
MOVED_MSG = ("These stickers are now with a distributor. Reject this request; "
             "the customer can send it again and that distributor will answer.")
HOW_PAID_MSG = "Say how the plan is paid: already paid to Nek Sathi, or the customer pays in the app."


async def _set_up_direct(r: dict, plan: dict, paid: bool) -> dict:
    """Stickers from Nek Sathi's own stock, accepted by the admin: the vehicle or
    tag is made for the customer and every sticker is tied to it. With `paid`
    the plan starts now; without it the item waits for the customer's payment
    in the app. Nothing stays half-saved if a step fails."""
    from app.routers import commerce as cm
    kind, rid, now = r["kind"], r["id"], now_utc()
    cust = await db.users.find_one({"id": r["user_id"]})
    if not cust:
        raise HTTPException(409, "This customer's account no longer exists. Reject the request.")
    invs = []
    for i in r.get("inv_ids") or []:
        x = await db.qr_inventory.find_one({"id": i})
        if not x or x.get("hold_request_id") != rid or x.get("status") in ("assigned", "blocked", "printing") or x.get("void"):
            raise HTTPException(409, "The stickers of this request can no longer be used. Reject it.")
        if await sticker_owner(db, x):
            raise HTTPException(409, MOVED_MSG)
        invs.append(x)
    if not invs:
        raise HTTPException(409, "The stickers of this request are no longer in stock. Reject it.")
    item_id, qr_id = new_id(), invs[0]["qr_id"]
    slot_keys = [k for k, _, _ in slots_for(kind, r.get("vehicle_type"))]
    coll = db.tags if kind == "tag" else db.vehicles
    taken, made, exp = [], False, None
    try:
        for n, x in enumerate(invs):        # each sticker only if it is still kept for this request
            got = await db.qr_inventory.update_one(
                {"id": x["id"], "status": x.get("status"), "hold_request_id": rid},
                {"$set": {"status": "assigned", "assigned_at": now, "product_type": kind, "assigned_to_user_id": cust["id"],
                          "item_id": item_id, "slot": slot_keys[n] if n < len(slot_keys) else "extra",
                          **({"linked_qr_id": qr_id} if n else {})},
                 "$unset": {"hold_request_id": "", "hold_at": ""}})
            if got.modified_count != 1:
                raise HTTPException(409, "One of these stickers was just used somewhere else. Reject this request.")
            taken.append(x)
        base = {"id": item_id, "owner_id": cust["id"], "qr_id": qr_id, "lost_mode": False, "qr_ordered": True,
                "assigned_by": "admin", "first_scan_left": FIRST_SCAN_TIMES, "created_at": now,
                **({"paid_mode": "cash"} if paid else {})}
        if kind == "tag":
            await db.tags.insert_one({**base, "name": r.get("item_name") or "My tag", "tag_type": r.get("tag_type") or "bag"})
        else:
            await db.vehicles.insert_one({**base, "number_plate": r.get("number_plate") or "UNSET",
                                          "vehicle_type": r.get("vehicle_type") or "car", "make_model": r.get("make_model"),
                                          "speed_limit_kmh": 80})
        made = True
        if paid:
            exp = await cm._activate_plan(item_id, plan, product="tag" if kind == "tag" else "vehicle")
    except Exception:
        for x in taken:
            await db.qr_inventory.update_one({"id": x["id"]}, {
                "$set": {"status": x.get("status"), "hold_request_id": rid, "hold_at": x.get("hold_at"),
                         "assigned_at": None, "assigned_to_user_id": None, "product_type": None},
                "$unset": {"item_id": "", "slot": "", "linked_qr_id": ""}})
        if made:
            await coll.delete_one({"id": item_id})
        raise
    if paid:
        try:        # the customer's own history shows the plan as paid; bookkeeping never undoes an active plan
            if (await W.money_settings())["wallet_enforced"]:
                await W.record_customer_payment(
                    cust["id"], int(plan.get("price_cents") or 0), cash=True, idem=f"activation:{rid}",
                    ref={"activation_id": rid, "kind": kind, "plan_name": plan.get("name"), "payment_mode": "cash",
                         "vehicle_id": None if kind == "tag" else item_id, "tag_id": item_id if kind == "tag" else None},
                    note=f'{plan.get("name")} \u00b7 {_label(r)}', paid_to="Paid to Nek Sathi")
        except Exception:
            pass
    return {"vehicle_id": None if kind == "tag" else item_id, "tag_id": item_id if kind == "tag" else None,
            "expires_at": exp.isoformat() if exp else None}


async def _accept(rid: str, actor: dict, vendor_id: Optional[str], plan_id: Optional[str], paid: Optional[bool] = None) -> dict:
    from app.routers import commerce as cm
    scope = {"id": rid, **({"vendor_id": vendor_id} if vendor_id else {})}
    seen = await db.activation_requests.find_one(scope)
    if not seen:
        raise HTTPException(404, "Request not found")
    if _direct(seen) and paid is None and seen.get("status") == "pending":
        raise HTTPException(422, HOW_PAID_MSG)
    r = await db.activation_requests.find_one_and_update({**scope, "status": "pending"}, {"$set": {"status": "working"}})   # one answer only
    if r is None:
        raise HTTPException(409, "This request is already answered.")
    direct = _direct(r)
    aid = new_id()
    try:
        plan = await _plan_for(r["kind"], plan_id or r["plan_id"], r.get("vehicle_type"), r.get("tag_type"))
        if direct:
            done = await _set_up_direct(r, plan, bool(paid))
        else:
            inv = await db.qr_inventory.find_one({"id": r["inv_ids"][0]})
            if not inv:
                raise HTTPException(409, "The stickers of this request are no longer in stock. Reject it.")
            ar = {"id": aid, "kind": r["kind"], "vendor_id": r["vendor_id"], "serial_no": inv["serial_no"], "qr_id": inv["qr_id"],
                  "inv_id": inv["id"], "extra_inv_ids": list(r["inv_ids"][1:]), "request_id": rid,
                  "mobile": r.get("user_phone") or "", "customer_user_id": r["user_id"], "customer_name": r.get("user_name"),
                  "number_plate": r.get("number_plate"), "vehicle_type": r.get("vehicle_type"), "make_model": r.get("make_model"),
                  "tag_type": r.get("tag_type"), "item_name": r.get("item_name"),
                  "plan_id": plan["id"], "plan_name": plan.get("name"), "plan_price_paise": int(plan.get("price_cents") or 0),
                  "payment_mode": "cash", "otp_ok": True, "source": "customer_request",
                  "created_at": now_utc(), "expires_at": now_utc(), "used": False}
            await db.assign_requests.insert_one(dict(ar))
            done = await cm._complete_assignment(ar, actor)
    except Exception:
        await db.assign_requests.delete_one({"id": aid, "used": {"$ne": True}})
        await db.activation_requests.update_one({"id": rid, "status": "working"}, {"$set": {"status": "pending"}})
        raise
    price = int(plan.get("price_cents") or 0)
    await db.activation_requests.update_one({"id": rid}, {"$set": {
        "status": "approved", "answered_at": now_utc(), "answered_by": actor.get("id"), "answered_by_name": actor.get("name"),
        "plan_id": plan["id"], "plan_name": plan.get("name"), "plan_price_paise": price,
        "vehicle_id": done.get("vehicle_id"), "tag_id": done.get("tag_id"),
        **({"plan_paid": bool(paid)} if direct else {"assign_id": aid})}})
    r2 = await db.activation_requests.find_one({"id": rid})
    item = f'/vehicle/{done["vehicle_id"]}' if done.get("vehicle_id") else f'/tag/{done["tag_id"]}' if done.get("tag_id") else "/dashboard"
    if direct and not paid:
        await _tell_customer(r2, "Your QR is approved",
                             f'{_label(r2)} is set up. Pay {_rs(price)} in the app to start {plan.get("name")}.', "/activate")
    else:
        await _tell_customer(r2, "Your QR is active", f"{_label(r2)} is now protected by Nek Sathi.", item)
    return {"ok": True, "request": _out(r2, staff=True), "wallet_balance_paise": done.get("wallet_balance_paise"),
            "commission_paise": done.get("commission_paise")}


async def _reject(rid: str, actor: dict, vendor_id: Optional[str], reason: Optional[str]) -> dict:
    filt = {"id": rid, "status": "pending", **({"vendor_id": vendor_id} if vendor_id else {})}
    r = await db.activation_requests.find_one_and_update(filt, {"$set": {
        "status": "rejected", "answered_at": now_utc(), "answered_by": actor.get("id"), "answered_by_name": actor.get("name"),
        "reason": " ".join((reason or "").split())[:200] or None}})
    if r is None:
        if not await db.activation_requests.find_one({"id": rid, **({"vendor_id": vendor_id} if vendor_id else {})}):
            raise HTTPException(404, "Request not found")
        raise HTTPException(409, "This request is already answered.")
    await _release(rid)
    r2 = await db.activation_requests.find_one({"id": rid})
    await _tell_customer(r2, "Activation not approved",
                         f'{_label(r2)} was not approved. Contact {"Nek Sathi support" if _direct(r2) else "the shop or Nek Sathi support"}.', "/activate")
    return {"ok": True, "request": _out(r2, staff=True)}


async def _list(filt: dict, limit: int) -> list:
    return [_out(r, staff=True) async for r in db.activation_requests.find(filt).sort("created_at", -1).limit(max(1, min(200, limit)))]


def _status_filter(status: Optional[str]) -> dict:
    if status == "pending":
        return {"status": {"$in": ["pending", "working"]}}
    return {"status": status} if status in ("approved", "rejected", "cancelled") else {}


@router.get("/dealer/activations")
async def dealer_activations(status: Optional[str] = "pending", limit: int = 50, user: dict = Depends(require_dealer)):
    """Customers who scanned stickers from this distributor's boxes and wait for a yes or a no."""
    base = {"vendor_id": user["vendor_id"]}
    return {"items": await _list({**base, **_status_filter(status)}, limit),
            "pending": await db.activation_requests.count_documents({**base, "status": {"$in": ["pending", "working"]}})}


@router.post("/dealer/activations/{rid}/accept")
async def dealer_activation_accept(rid: str, body: AcceptIn, user: dict = Depends(require_dealer)):
    return await _accept(rid, user, user["vendor_id"], body.plan_id)


@router.post("/dealer/activations/{rid}/reject")
async def dealer_activation_reject(rid: str, body: RejectIn, user: dict = Depends(require_dealer)):
    return await _reject(rid, user, user["vendor_id"], body.reason)


PENDING = {"status": {"$in": ["pending", "working"]}}


@router.get("/admin/qr/activations")
async def admin_activations(status: Optional[str] = "pending", vendor_id: Optional[str] = None, limit: int = 100,
                            source: Optional[str] = None, _: dict = Depends(require_admin)):
    """Every request. `source` keeps one side: "direct" (stickers straight from
    Nek Sathi: the admin answers) or "distributor" (from a distributor's box: the
    distributor answers, the admin may answer for them). With it come how many
    wait on each side and how many each distributor has waiting."""
    filt = {**_status_filter(status), **({"vendor_id": vendor_id} if vendor_id else {})}
    if source == "direct":
        filt["vendor_id"] = None
    elif source == "distributor" and not vendor_id:
        filt["vendor_id"] = {"$ne": None}
    by = []
    async for g in db.activation_requests.aggregate([
            {"$match": {**PENDING, "vendor_id": {"$ne": None}}},
            {"$group": {"_id": {"id": "$vendor_id", "name": "$vendor_name"}, "n": {"$sum": 1}}}]):
        by.append({"vendor_id": g["_id"].get("id"), "vendor_name": g["_id"].get("name"), "count": g["n"]})
    direct = await db.activation_requests.count_documents({**PENDING, "vendor_id": None})
    dist = sum(x["count"] for x in by)
    return {"items": await _list(filt, limit), "pending": direct + dist, "pending_direct": direct, "pending_distributor": dist,
            "by_distributor": sorted(by, key=lambda x: -x["count"])}


@router.post("/admin/qr/activations/{rid}/accept")
async def admin_activation_accept(rid: str, body: AcceptIn, admin: dict = Depends(require_admin)):
    """A distributor's stickers: the admin accepts for the distributor and the plan
    price still leaves that distributor's wallet. Stickers straight from Nek Sathi:
    the admin is the one who answers, and says with `paid` how the plan is paid."""
    return await _accept(rid, admin, None, body.plan_id, body.paid)


@router.post("/admin/qr/activations/{rid}/reject")
async def admin_activation_reject(rid: str, body: RejectIn, admin: dict = Depends(require_admin)):
    return await _reject(rid, admin, None, body.reason)
