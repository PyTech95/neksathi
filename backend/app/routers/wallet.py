"""Money screens: the distributor wallet (balance, recharge, ledger, withdraw),
sub-distributors, and the admin side (wallet report, credit / debit, withdraw
requests, money settings).

Who can do what
  * Distributor: sees own wallet, recharges online, asks to withdraw commission,
    adds sub-distributors and gives them stock and balance from their own.
  * Sub-distributor: sees own wallet and stock. Gets both from their distributor.
  * Admin with the "finance" or "dealers" right: sees wallets and reports.
  * Super Admin only: credit / debit a wallet by hand, set a distributor's
    commission, and change the money settings.
"""
from __future__ import annotations

import csv
import io
import os
from datetime import datetime, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, EmailStr, Field

from app.db import db
from app.security import hash_password, require_admin, require_dealer, require_super_admin
from app.services import wallet as W
from app.utils import new_id, now_utc

router = APIRouter()

LOW_BALANCE_MSG = "Low wallet balance. Recharge your wallet to activate this plan."


# --------------------------------------------------------------------------- helpers
def _aware(dt):
    if dt is not None and getattr(dt, "tzinfo", None) is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _iso(dt):
    return _aware(dt).isoformat() if dt else None


def _mask(v: Optional[str]) -> Optional[str]:
    v = (v or "").strip()
    return ("•" * max(0, len(v) - 4) + v[-4:]) if v else None


def _entry_out(e: dict) -> dict:
    return {"id": e["id"], "type": e["type"], "amount_paise": int(e["amount_paise"]),
            "balance_after_paise": int(e["balance_after_paise"]), "note": e.get("note"),
            "reference_no": e.get("reference_no"), "ref": e.get("ref") or {},
            "actor_name": e.get("actor_name"), "actor_role": e.get("actor_role"),
            "created_at": _iso(e.get("created_at"))}


async def _vendor_of(user: dict) -> dict:
    v = await db.vendors.find_one({"id": user.get("vendor_id")})
    if not v:
        raise HTTPException(404, "Distributor profile not found")
    return v


def _inv_q(vendor: dict, extra: Optional[dict] = None) -> dict:
    """QR stock held by one distributor. Stock handed out before ids were saved
    is matched by the distributor's name."""
    q = {"$or": [{"sold_vendor_id": vendor["id"]},
                 {"sold_vendor_id": None, "sold_to_vendor": vendor.get("name")}]}
    if extra:
        q.update(extra)
    return q


async def _stock(vendor: dict) -> dict:
    inv = db.qr_inventory
    return {"total": await inv.count_documents(_inv_q(vendor)),
            "available": await inv.count_documents(_inv_q(vendor, {"status": "sold"})),
            "activated": await inv.count_documents(_inv_q(vendor, {"status": "assigned"}))}


async def _wallet_view(vendor: dict, s: Optional[dict] = None) -> dict:
    s = s or await W.money_settings()
    vid = vendor["id"]
    bal = await W.balance("dealer", vid)
    t = await W.totals("dealer", vid)
    g = lambda k: t.get(k, {}).get("sum", 0)   # noqa: E731
    parent = await db.vendors.find_one({"id": vendor["parent_vendor_id"]}) if vendor.get("parent_vendor_id") else None
    first_done = bool(t.get("online_recharge") or t.get("admin_credit"))
    min_first = vendor.get("min_first_recharge_paise")
    lasts = [x for x in (t.get("online_recharge", {}).get("last"), t.get("admin_credit", {}).get("last"),
                         t.get("transfer_in", {}).get("last")) if x]
    return {
        "enabled": bool(s["wallet_enforced"]),
        "balance_paise": bal,
        "low_balance": bool(s["wallet_enforced"]) and bal < int(s["low_balance_paise"]),
        "low_balance_paise": int(s["low_balance_paise"]),
        "commission_pct": await W.dealer_pct(vendor, s, parent),
        "is_sub": bool(parent), "parent_name": (parent or {}).get("name"),
        "can_recharge_online": not parent,
        "first_recharge_done": first_done,
        "min_recharge_paise": 0 if (first_done or parent) else int(s["min_first_recharge_paise"] if min_first is None else min_first),
        "recharged_paise": g("online_recharge") + g("admin_credit") + g("transfer_in"),
        "removed_paise": -g("admin_debit"),
        "commission_paise": g("commission"),
        "spent_paise": -g("plan_activation"),
        "sales_paise": (await W.sales_total(vid))["paise"],
        "withdrawn_paise": -(g("withdrawal") + g("withdrawal_refund")),
        "withdrawable_paise": 0 if parent else await W.withdrawable(vid),
        "min_withdraw_paise": int(s["min_withdraw_paise"]),
        "tds_pct": float(s.get("tds_pct") or 0), "pan": vendor.get("pan"),
        "max_subs": _sub_limit(vendor, s), "max_subs_own": vendor.get("max_subs"),
        "subs_count": await db.vendors.count_documents({"parent_vendor_id": vid}),
        "last_recharge_at": _iso(max(lasts)) if lasts else None,
        "payout": _payout_out(vendor.get("payout")),
    }


def _payout_out(p: Optional[dict]) -> Optional[dict]:
    if not p:
        return None
    return {"method": p.get("method"), "upi_id": p.get("upi_id"), "account_name": p.get("account_name"),
            "account_no_masked": _mask(p.get("account_no")), "ifsc": p.get("ifsc")}


def _parse_day(v: Optional[str], end: bool = False):
    if not v:
        return None
    try:
        d = datetime.strptime(v[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
        return d.replace(hour=23, minute=59, second=59) if end else d
    except ValueError:
        raise HTTPException(400, "Use the date format YYYY-MM-DD")


TYPE_LABEL = {
    "admin_credit": "Added by admin", "admin_debit": "Removed by admin", "online_recharge": "Online recharge",
    "plan_activation": "Plan activation", "commission": "Commission", "referral": "Referral reward",
    "refund": "Refund", "adjustment": "Adjustment", "transfer_in": "Received from distributor",
    "transfer_out": "Given to sub-distributor", "withdrawal": "Withdrawal", "withdrawal_refund": "Withdrawal returned",
    "reversal": "Reversal", "online_payment": "Paid online", "cash_payment": "Paid in cash",
    "token_conversion": "Earlier reward points converted", "wallet_payment": "Paid from wallet",
}


def _ledger_csv(items: list, filename: str) -> StreamingResponse:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Date", "Type", "Amount (Rs)", "Balance after (Rs)", "Note", "Reference", "QR serial", "Vehicle", "Done by"])
    for e in items:
        ref = e.get("ref") or {}
        w.writerow([_iso(e.get("created_at")), TYPE_LABEL.get(e["type"], e["type"]),
                    f'{int(e["amount_paise"]) / 100:.2f}', f'{int(e["balance_after_paise"]) / 100:.2f}',
                    e.get("note") or "", e.get("reference_no") or "", ref.get("serial_no") or "",
                    ref.get("number_plate") or "", e.get("actor_name") or ""])
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="{filename}"'})


# =========================================================================== DISTRIBUTOR · wallet
@router.get("/dealer/wallet")
async def dealer_wallet(user: dict = Depends(require_dealer)):
    return await _wallet_view(await _vendor_of(user))


@router.get("/dealer/wallet/ledger")
async def dealer_wallet_ledger(type: Optional[str] = None, date_from: Optional[str] = None,
                               date_to: Optional[str] = None, skip: int = 0, limit: int = 50,
                               user: dict = Depends(require_dealer)):
    res = await W.ledger("dealer", user["vendor_id"], kind=type, since=_parse_day(date_from),
                         until=_parse_day(date_to, True), skip=skip, limit=limit)
    return {"total": res["total"], "items": [_entry_out(e) for e in res["items"]]}


@router.get("/dealer/wallet/ledger.csv")
async def dealer_wallet_ledger_csv(type: Optional[str] = None, date_from: Optional[str] = None,
                                   date_to: Optional[str] = None, user: dict = Depends(require_dealer)):
    res = await W.ledger("dealer", user["vendor_id"], kind=type, since=_parse_day(date_from),
                         until=_parse_day(date_to, True), limit=500)
    return _ledger_csv(res["items"], "wallet-ledger.csv")


class WalletRechargeIn(BaseModel):
    amount_rupees: float = Field(gt=0, le=1_000_000)


class WalletRechargeVerifyIn(BaseModel):
    recharge_id: str
    razorpay_payment_id: Optional[str] = None
    razorpay_order_id: Optional[str] = None
    razorpay_signature: Optional[str] = None


def _dry_recharge_allowed() -> bool:
    # A test gateway takes no real money, so it must not fill a real wallet.
    # Only a developer machine sets this to try the flow.
    return os.environ.get("WALLET_DRY_RUN_RECHARGE", "") == "1"


@router.post("/dealer/wallet/recharge/create")
async def dealer_wallet_recharge_create(body: WalletRechargeIn, user: dict = Depends(require_dealer)):
    from app.routers.commerce import _checkout_fields, _create_provider_order, pay_cfg
    vendor = await _vendor_of(user)
    if vendor.get("parent_vendor_id"):
        raise HTTPException(403, "Ask your distributor to add balance to your wallet.")
    view = await _wallet_view(vendor)
    amount = W.rupees_to_paise(body.amount_rupees)
    if amount < max(100_00, view["min_recharge_paise"]):
        need = max(100_00, view["min_recharge_paise"]) // 100
        raise HTTPException(400, f"The minimum recharge is ₹{need:,}.")
    cfg = await pay_cfg()
    if cfg["dry_run"] and not _dry_recharge_allowed():
        raise HTTPException(503, "Online recharge is not available yet. Pay the company directly and ask the admin to add the amount to your wallet.")
    rid = new_id()
    prov = await _create_provider_order(amount, receipt=rid[:20], customer={
        "id": user["id"], "phone": vendor.get("phone") or user.get("phone"), "name": vendor.get("contact_name") or vendor.get("name")})
    await db.wallet_recharges.insert_one({
        "id": rid, "vendor_id": vendor["id"], "user_id": user["id"], "amount_paise": amount,
        "provider": prov["provider"], "provider_order_id": prov["order_id"], "paid": False, "created_at": now_utc()})
    return {"recharge_id": rid, "provider_order_id": prov["order_id"], "amount_paise": amount, "currency": "INR",
            "key_id": prov["key_id"], "dry_run": prov["dry_run"], **_checkout_fields(prov), "name": "Nek Sathi wallet",
            "description": "Distributor wallet recharge",
            "prefill": {"name": vendor.get("contact_name") or vendor.get("name"), "contact": vendor.get("phone") or ""}}


async def complete_wallet_recharge(rec: dict, payment_id: Optional[str]) -> bool:
    """Credit a paid wallet recharge once (called by verify and by the webhook)."""
    got = await W.credit("dealer", rec["vendor_id"], rec["amount_paise"], "online_recharge",
                         note="Online recharge", reference_no=payment_id,
                         ref={"recharge_id": rec["id"], "provider": rec.get("provider"),
                              "provider_order_id": rec.get("provider_order_id")},
                         role="dealer", idem_key=f"wr:{rec['id']}")
    await db.wallet_recharges.update_one({"id": rec["id"]}, {"$set": {
        "paid": True, "paid_at": now_utc(), "payment_id": payment_id}})
    if got is not None:
        await W.notify_vendor(rec["vendor_id"], "Wallet recharged", f"{W._rs(rec['amount_paise'])} is added to your wallet.", key=f"wr-{rec['id']}")
    return got is not None


@router.post("/dealer/wallet/recharge/verify")
async def dealer_wallet_recharge_verify(body: WalletRechargeVerifyIn, user: dict = Depends(require_dealer)):
    from app.routers.commerce import _confirm_payment
    r = await db.wallet_recharges.find_one({"id": body.recharge_id, "vendor_id": user["vendor_id"]})
    if not r:
        raise HTTPException(404, "Recharge not found")
    if not r.get("paid"):
        if r.get("provider") == "dry" and not _dry_recharge_allowed():
            raise HTTPException(503, "Online recharge is not available yet.")
        await complete_wallet_recharge(r, await _confirm_payment(r, body))
    return {"ok": True, "balance_paise": await W.balance("dealer", user["vendor_id"])}


# =========================================================================== DISTRIBUTOR · withdraw
class WithdrawIn(BaseModel):
    amount_rupees: float = Field(gt=0, le=1_000_000)
    method: Literal["upi", "bank"]
    upi_id: Optional[str] = Field(default=None, max_length=80)
    account_name: Optional[str] = Field(default=None, max_length=80)
    account_no: Optional[str] = Field(default=None, max_length=24)
    ifsc: Optional[str] = Field(default=None, max_length=15)
    pan: Optional[str] = Field(default=None, max_length=10)       # asked only when tax (TDS) is kept back


def _withdraw_out(w: dict, admin: bool = False) -> dict:
    p = w.get("payout") or {}
    tds = int(w.get("tds_paise") or 0)
    out = {"id": w["id"], "amount_paise": int(w["amount_paise"]), "status": w["status"], "method": p.get("method"),
           "tds_pct": float(w.get("tds_pct") or 0), "tds_paise": tds, "net_paise": int(w["amount_paise"]) - tds, "pan": w.get("pan"),
           "upi_id": p.get("upi_id"), "account_name": p.get("account_name"),
           "account_no_masked": _mask(p.get("account_no")), "ifsc": p.get("ifsc"),
           "reference_no": w.get("reference_no"), "reason": w.get("reason"),
           "created_at": _iso(w.get("created_at")), "closed_at": _iso(w.get("closed_at"))}
    if admin:      # the person paying needs the full account number
        out.update({"vendor_id": w.get("vendor_id"), "vendor_name": w.get("vendor_name"),
                    "account_no": p.get("account_no"), "closed_by_name": w.get("closed_by_name")})
    return out


@router.post("/dealer/wallet/withdraw")
async def dealer_withdraw(body: WithdrawIn, user: dict = Depends(require_dealer)):
    vendor = await _vendor_of(user)
    if vendor.get("parent_vendor_id"):
        raise HTTPException(403, "Withdrawals are made by your distributor. Your commission stays in your wallet for activations.")
    s = await W.money_settings()
    amount = W.rupees_to_paise(body.amount_rupees)
    if amount < int(s["min_withdraw_paise"]):
        raise HTTPException(400, f"The minimum withdrawal is ₹{int(s['min_withdraw_paise']) // 100:,}.")
    if await db.withdrawals.find_one({"vendor_id": vendor["id"], "status": "pending"}):
        raise HTTPException(409, "You already have a withdraw request waiting for approval.")
    if body.method == "upi":
        upi = (body.upi_id or "").strip()
        if "@" not in upi or len(upi) < 5:
            raise HTTPException(400, "Enter a valid UPI ID, for example name@bank.")
        payout = {"method": "upi", "upi_id": upi}
    else:
        acc = "".join(ch for ch in (body.account_no or "") if ch.isdigit())
        ifsc = (body.ifsc or "").strip().upper()
        if not (body.account_name or "").strip() or not (6 <= len(acc) <= 20) or len(ifsc) != 11:
            raise HTTPException(400, "Enter the account holder name, account number and an 11-character IFSC.")
        payout = {"method": "bank", "account_name": body.account_name.strip(), "account_no": acc, "ifsc": ifsc}
    if amount > await W.withdrawable(vendor["id"]):
        raise HTTPException(400, "You can withdraw only the commission you have earned and not yet withdrawn.")
    if body.pan and not (len(body.pan.strip()) == 10 and body.pan.strip().isalnum()):
        raise HTTPException(400, "A PAN has 10 letters and digits, for example ABCDE1234F.")
    wid = new_id()
    try:
        entry = await W.debit("dealer", vendor["id"], amount, "withdrawal", note="Withdraw request",
                              ref={"withdrawal_id": wid}, actor=user, role="dealer")
    except W.InsufficientBalance:
        raise HTTPException(400, "Your wallet balance is lower than this amount.")
    tds_pct = float(s.get("tds_pct") or 0)
    pan = (body.pan or "").strip().upper() or vendor.get("pan")
    doc = {"id": wid, "vendor_id": vendor["id"], "vendor_name": vendor.get("name"), "amount_paise": amount,
           "payout": payout, "status": "pending", "ledger_entry_id": entry["id"],
           # tax kept back at the rate set by the Super Admin on the day of the request
           "tds_pct": tds_pct, "tds_paise": W.pct_of(amount, tds_pct) if tds_pct > 0 else 0, "pan": pan,
           "requested_by": user["id"], "created_at": now_utc()}
    await db.withdrawals.insert_one(dict(doc))
    await db.vendors.update_one({"id": vendor["id"]}, {"$set": {"payout": payout, **({"pan": pan} if pan else {})}})
    await W.notify_finance_admins("New withdraw request", f"{vendor.get('name')} asked for {W._rs(amount)}.",
                                  "/admin/withdrawals", key=f"wd-new-{wid}")
    return _withdraw_out(doc)


@router.get("/dealer/wallet/withdrawals")
async def dealer_withdrawals(user: dict = Depends(require_dealer)):
    items = []
    async for w in db.withdrawals.find({"vendor_id": user["vendor_id"]}).sort("created_at", -1).limit(100):
        items.append(_withdraw_out(w))
    return {"items": items}


async def _close_withdrawal(w: dict, status: str, actor: dict, *, reference_no=None, reason=None) -> dict:
    """Finish a pending request. Only the first caller wins, so one request can
    never be both paid and refunded."""
    upd = {"status": status, "closed_at": now_utc(), "closed_by": actor.get("id"),
           "closed_by_name": actor.get("name"), "reference_no": reference_no, "reason": reason}
    r = await db.withdrawals.update_one({"id": w["id"], "status": "pending"}, {"$set": upd})
    if r.modified_count == 0:
        raise HTTPException(409, "This request is already closed.")
    if status in ("rejected", "cancelled"):
        await W.credit("dealer", w["vendor_id"], w["amount_paise"], "withdrawal_refund",
                       note=("Withdraw request rejected" if status == "rejected" else "Withdraw request cancelled")
                       + (f": {reason}" if reason else ""),
                       ref={"withdrawal_id": w["id"]}, actor=actor, idem_key=f"wd:{w['id']}:refund")
    if status == "paid":
        net = int(w["amount_paise"]) - int(w.get("tds_paise") or 0)
        await W.notify_vendor(w["vendor_id"], "Withdrawal paid", f"{W._rs(net)} has been sent to you"
                              + (f" (ref {reference_no})." if reference_no else "."), key=f"wd-paid-{w['id']}")
    elif status == "rejected":
        await W.notify_vendor(w["vendor_id"], "Withdraw request not approved",
                              (f"{reason}. " if reason else "") + f"{W._rs(w['amount_paise'])} is back in your wallet.", key=f"wd-rej-{w['id']}")
    return {**w, **upd}


@router.post("/dealer/wallet/withdrawals/{wid}/cancel")
async def dealer_withdraw_cancel(wid: str, user: dict = Depends(require_dealer)):
    w = await db.withdrawals.find_one({"id": wid, "vendor_id": user["vendor_id"]})
    if not w:
        raise HTTPException(404, "Request not found")
    return _withdraw_out(await _close_withdrawal(w, "cancelled", user))


# =========================================================================== DISTRIBUTOR · sub-distributors
class SubIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)             # shop / business name
    contact_name: Optional[str] = Field(default=None, max_length=80)
    phone: str = Field(min_length=10, max_length=15)
    city: Optional[str] = Field(default=None, max_length=80)
    email: EmailStr                                              # login
    password: str = Field(min_length=6, max_length=72)
    commission_pct: float = Field(ge=0, le=100)


class SubUpdateIn(BaseModel):
    commission_pct: Optional[float] = Field(default=None, ge=0, le=100)
    active: Optional[bool] = None
    password: Optional[str] = Field(default=None, min_length=6, max_length=72)


class SubStockIn(BaseModel):
    count: int = Field(ge=1, le=5000)


class SubBalanceIn(BaseModel):
    amount_rupees: float = Field(gt=0, le=1_000_000)
    note: Optional[str] = Field(default=None, max_length=160)


def _sub_limit(vendor: dict, s: dict) -> int:
    """How many sub-distributors this distributor may add: their own limit when
    the admin set one, otherwise the limit from Settings (0 = no limit)."""
    own = vendor.get("max_subs")
    return int(s["max_subs_per_dealer"]) if own is None else int(own)


async def _parent_vendor(user: dict) -> dict:
    v = await _vendor_of(user)
    if v.get("parent_vendor_id"):
        raise HTTPException(403, "A sub-distributor cannot add or manage sub-distributors.")
    return v


async def _my_sub(parent: dict, sub_id: str) -> dict:
    sub = await db.vendors.find_one({"id": sub_id, "parent_vendor_id": parent["id"]})
    if not sub:
        raise HTTPException(404, "Sub-distributor not found")
    return sub


async def _sub_out(sub: dict, s: dict, parent: dict) -> dict:
    return {"id": sub["id"], "name": sub.get("name"), "contact_name": sub.get("contact_name"),
            "phone": sub.get("phone"), "city": sub.get("city"), "email": sub.get("account_email"),
            "active": sub.get("active", True), "commission_pct": await W.dealer_pct(sub, s, parent),
            "stock": await _stock(sub), "balance_paise": await W.balance("dealer", sub["id"]),
            "customers": await db.vehicles.count_documents({"vendor_id": sub["id"]}),
            "created_at": _iso(sub.get("created_at"))}


@router.get("/dealer/subs")
async def dealer_subs(user: dict = Depends(require_dealer)):
    v = await _vendor_of(user)
    s = await W.money_settings()
    if v.get("parent_vendor_id"):
        return {"can_manage": False, "items": [], "max": 0, "my_pct": await W.dealer_pct(v, s)}
    items = []
    async for sub in db.vendors.find({"parent_vendor_id": v["id"]}).sort("created_at", 1):
        items.append(await _sub_out(sub, s, v))
    return {"can_manage": True, "items": items, "max": _sub_limit(v, s),
            "my_pct": await W.dealer_pct(v, s), "my_stock": await _stock(v),
            "my_balance_paise": await W.balance("dealer", v["id"]), "wallet_enabled": bool(s["wallet_enforced"])}


@router.post("/dealer/subs")
async def dealer_sub_create(body: SubIn, user: dict = Depends(require_dealer)):
    parent = await _parent_vendor(user)
    s = await W.money_settings()
    limit = _sub_limit(parent, s)
    if limit and await db.vendors.count_documents({"parent_vendor_id": parent["id"]}) >= limit:
        raise HTTPException(400, f"You can add up to {limit} sub-distributors. Ask the admin to raise this limit.")
    my_pct = await W.dealer_pct(parent, s)
    if body.commission_pct > my_pct:
        raise HTTPException(400, f"Commission cannot be more than your own {my_pct:g}%.")
    name = " ".join(body.name.split())
    async for other in db.vendors.find({}, {"name": 1}):
        if (other.get("name") or "").strip().lower() == name.lower():
            raise HTTPException(400, "A distributor with this name already exists. Add the city or area to the name.")
    email = body.email.lower().strip()
    if await db.users.find_one({"email": email}):
        raise HTTPException(400, "This email is already used by another account.")
    phone = "".join(ch for ch in body.phone if ch.isdigit())[-10:]
    if len(phone) != 10:
        raise HTTPException(400, "Enter a 10-digit mobile number.")
    sub = {"id": new_id(), "name": name, "contact_name": (body.contact_name or "").strip() or None,
           "phone": phone, "city": (body.city or "").strip() or None, "email": email, "active": True,
           "parent_vendor_id": parent["id"], "commission_pct": float(body.commission_pct),
           "account_email": email, "has_login": True, "created_at": now_utc(), "created_by": user["id"]}
    await db.vendors.insert_one(dict(sub))
    await db.users.insert_one({
        "id": new_id(), "email": email, "name": sub["contact_name"] or name, "phone": phone,
        "password_hash": hash_password(body.password), "is_admin": False, "is_dealer": True,
        "vendor_id": sub["id"], "suspended": False, "created_at": now_utc()})
    return await _sub_out(sub, s, parent)


@router.patch("/dealer/subs/{sub_id}")
async def dealer_sub_update(sub_id: str, body: SubUpdateIn, user: dict = Depends(require_dealer)):
    parent = await _parent_vendor(user)
    sub = await _my_sub(parent, sub_id)
    s = await W.money_settings()
    upd: dict = {}
    if body.commission_pct is not None:
        my_pct = await W.dealer_pct(parent, s)
        if body.commission_pct > my_pct:
            raise HTTPException(400, f"Commission cannot be more than your own {my_pct:g}%.")
        upd["commission_pct"] = float(body.commission_pct)
    if body.active is not None:
        upd["active"] = bool(body.active)
    if upd:
        await db.vendors.update_one({"id": sub_id}, {"$set": upd})
    if body.password:
        await db.users.update_many({"vendor_id": sub_id, "is_dealer": True},
                                   {"$set": {"password_hash": hash_password(body.password)}})
    return await _sub_out({**sub, **upd}, s, parent)


@router.post("/dealer/subs/{sub_id}/stock")
async def dealer_sub_give_stock(sub_id: str, body: SubStockIn, user: dict = Depends(require_dealer)):
    """Give the next unused QR stickers from the distributor's own stock."""
    parent = await _parent_vendor(user)
    sub = await _my_sub(parent, sub_id)
    moved, first, last = await _move_stock(parent, sub, body.count)
    if moved == 0:
        raise HTTPException(400, "You have no unused QR left in your stock.")
    return {"moved": moved, "serial_from": first, "serial_to": last,
            "my_stock": await _stock(parent), "sub_stock": await _stock(sub)}


@router.post("/dealer/subs/{sub_id}/stock/return")
async def dealer_sub_take_stock(sub_id: str, body: SubStockIn, user: dict = Depends(require_dealer)):
    """Take unused QR stickers back from a sub-distributor."""
    parent = await _parent_vendor(user)
    sub = await _my_sub(parent, sub_id)
    moved, _first, _last = await _move_stock(sub, parent, body.count)
    if moved == 0:
        raise HTTPException(400, "This sub-distributor has no unused QR to return.")
    return {"moved": moved, "my_stock": await _stock(parent), "sub_stock": await _stock(sub)}


async def _move_stock(src: dict, dst: dict, count: int):
    """Move up to `count` unused QR (lowest serial first) from one distributor to
    another. Each QR moves with its own guarded update, so a QR activated a
    moment ago is skipped instead of being moved. Returns (moved, first, last)."""
    moved, first, last = 0, None, None
    cursor = db.qr_inventory.find(_inv_q(src, {"status": "sold"})).sort("serial_no", 1).limit(int(count))
    async for d in cursor:
        r = await db.qr_inventory.update_one(
            _inv_q(src, {"id": d["id"], "status": "sold"}),
            {"$set": {"sold_vendor_id": dst["id"], "sold_to_vendor": dst["name"],
                      "moved_from_vendor_id": src["id"], "moved_at": now_utc()}})
        if r.modified_count:
            moved += 1
            first = first or d["serial_no"]
            last = d["serial_no"]
    return moved, first, last


@router.post("/dealer/subs/{sub_id}/balance")
async def dealer_sub_give_balance(sub_id: str, body: SubBalanceIn, user: dict = Depends(require_dealer)):
    """Give wallet balance from the distributor's own wallet."""
    parent = await _parent_vendor(user)
    sub = await _my_sub(parent, sub_id)
    amount = W.rupees_to_paise(body.amount_rupees)
    try:
        await W.transfer("dealer", parent["id"], "dealer", sub["id"], amount, note=(body.note or "").strip() or None,
                         actor=user, from_name=parent.get("name"), to_name=sub.get("name"))
    except W.InsufficientBalance:
        raise HTTPException(400, "Your wallet balance is lower than this amount.")
    await W.notify_vendor(sub["id"], "Wallet balance received", f"{W._rs(amount)} from {parent.get('name')}.")
    await W.low_balance_alert(parent["id"])
    return {"ok": True, "my_balance_paise": await W.balance("dealer", parent["id"]),
            "sub_balance_paise": await W.balance("dealer", sub["id"])}


@router.get("/dealer/subs/{sub_id}/customers")
async def dealer_sub_customers(sub_id: str, skip: int = 0, limit: int = 50, user: dict = Depends(require_dealer)):
    from app.routers.commerce import plan_state
    parent = await _parent_vendor(user)
    await _my_sub(parent, sub_id)
    total = await db.vehicles.count_documents({"vendor_id": sub_id})
    items = []
    async for v in db.vehicles.find({"vendor_id": sub_id}, {"photo_base64": 0}).sort("created_at", -1).skip(max(0, skip)).limit(max(1, min(limit, 100))):
        st = plan_state(v)
        owner = await db.users.find_one({"id": v["owner_id"]}, {"_id": 0, "name": 1})
        items.append({"vehicle_id": v["id"], "number_plate": v.get("number_plate"),
                      "customer_name": (owner or {}).get("name"), "plan_name": v.get("plan_name"),
                      "plan_status": st["status"], "days_left": st["days_left"],
                      "assigned_at": _iso(v.get("created_at"))})
    return {"total": total, "items": items}


# =========================================================================== ADMIN · wallets
class AdminWalletIn(BaseModel):
    amount_rupees: float = Field(gt=0, le=10_000_000)
    note: str = Field(min_length=3, max_length=200)        # every manual entry needs a reason
    reference_no: Optional[str] = Field(default=None, max_length=60)


class DealerTermsIn(BaseModel):
    commission_pct: Optional[float] = Field(default=None, ge=0, le=100)
    use_default_commission: bool = False
    min_first_recharge_rupees: Optional[float] = Field(default=None, ge=0, le=10_000_000)
    use_default_min_recharge: bool = False
    max_subs: Optional[int] = Field(default=None, ge=0, le=1000)     # this distributor's own limit of sub-distributors
    use_default_max_subs: bool = False


async def _admin_vendor(vendor_id: str) -> dict:
    v = await db.vendors.find_one({"id": vendor_id})
    if not v:
        raise HTTPException(404, "Distributor not found")
    return v


@router.get("/admin/wallets/dealers")
async def admin_wallets_dealers(_: dict = Depends(require_admin)):
    """One row per distributor: balance, sales, commission, recharge."""
    s = await W.money_settings()
    names = {}
    vendors = []
    async for v in db.vendors.find({}).sort("created_at", -1).limit(1000):
        vendors.append(v)
        names[v["id"]] = v.get("name")
    rows, tot = [], {"balance_paise": 0, "recharged_paise": 0, "commission_paise": 0, "sales_paise": 0}
    for v in vendors:
        w = await _wallet_view(v, s)
        row = {"vendor_id": v["id"], "name": v.get("name"), "city": v.get("city"), "active": v.get("active", True),
               "parent_name": names.get(v.get("parent_vendor_id")), "is_sub": bool(v.get("parent_vendor_id")),
               "customers": await db.vehicles.count_documents({"vendor_id": v["id"]}),
               "active_customers": await db.vehicles.count_documents({"vendor_id": v["id"], "plan_expires_at": {"$gt": now_utc()}}),
               "balance_paise": w["balance_paise"], "low_balance": w["low_balance"],
               "commission_pct": w["commission_pct"], "commission_custom": v.get("commission_pct") is not None,
               "recharged_paise": w["recharged_paise"], "commission_paise": w["commission_paise"],
               "sales_paise": w["sales_paise"], "spent_paise": w["spent_paise"],
               "last_recharge_at": w["last_recharge_at"]}
        rows.append(row)
        for k in tot:
            tot[k] += row[k]
    pending = await db.withdrawals.count_documents({"status": "pending"})
    return {"enabled": bool(s["wallet_enforced"]), "items": rows, "totals": tot, "pending_withdrawals": pending}


@router.get("/admin/wallets/dealer/{vendor_id}")
async def admin_wallet_dealer(vendor_id: str, type: Optional[str] = None, skip: int = 0, limit: int = 50,
                              _: dict = Depends(require_admin)):
    v = await _admin_vendor(vendor_id)
    # `type` = one entry type, several joined by commas, or "payments" (money paid
    # in by the distributor, used by the payment history on the distributor page).
    kinds = W.PAYMENT_TYPES if type == "payments" else [t.strip() for t in (type or "").split(",") if t.strip()]
    res = await W.ledger("dealer", vendor_id, kind=kinds, skip=skip, limit=limit)
    return {"vendor": {"id": v["id"], "name": v.get("name"), "city": v.get("city"), "phone": v.get("phone"),
                       "is_sub": bool(v.get("parent_vendor_id")),
                       "commission_custom": v.get("commission_pct") is not None,
                       "min_recharge_custom_paise": v.get("min_first_recharge_paise")},
            "wallet": await _wallet_view(v), "total": res["total"], "items": [_entry_out(e) for e in res["items"]]}


@router.get("/admin/wallets/dealer/{vendor_id}/ledger.csv")
async def admin_wallet_dealer_csv(vendor_id: str, _: dict = Depends(require_admin)):
    await _admin_vendor(vendor_id)
    res = await W.ledger("dealer", vendor_id, limit=500)
    return _ledger_csv(res["items"], f"wallet-{vendor_id[:8]}.csv")


@router.post("/admin/wallets/dealer/{vendor_id}/credit")
async def admin_wallet_credit(vendor_id: str, body: AdminWalletIn, admin: dict = Depends(require_super_admin)):
    await _admin_vendor(vendor_id)
    e = await W.credit("dealer", vendor_id, W.rupees_to_paise(body.amount_rupees), "admin_credit",
                       note=body.note.strip(), reference_no=(body.reference_no or "").strip() or None,
                       actor=admin, role="admin")
    await W.notify_vendor(vendor_id, "Money added to your wallet", f"{W._rs(e['amount_paise'])} added by Nek Sathi. {body.note.strip()}")
    return {"ok": True, "entry": _entry_out(e), "balance_paise": await W.balance("dealer", vendor_id)}


@router.post("/admin/wallets/dealer/{vendor_id}/debit")
async def admin_wallet_debit(vendor_id: str, body: AdminWalletIn, admin: dict = Depends(require_super_admin)):
    await _admin_vendor(vendor_id)
    try:
        e = await W.debit("dealer", vendor_id, W.rupees_to_paise(body.amount_rupees), "admin_debit",
                          note=body.note.strip(), reference_no=(body.reference_no or "").strip() or None,
                          actor=admin, role="admin")
    except W.InsufficientBalance:
        raise HTTPException(400, "The wallet balance is lower than this amount.")
    await W.notify_vendor(vendor_id, "Money removed from your wallet", f"{W._rs(-e['amount_paise'])} removed by Nek Sathi. {body.note.strip()}")
    return {"ok": True, "entry": _entry_out(e), "balance_paise": await W.balance("dealer", vendor_id)}


@router.patch("/admin/wallets/dealer/{vendor_id}/terms")
async def admin_wallet_terms(vendor_id: str, body: DealerTermsIn, admin: dict = Depends(require_super_admin)):
    """Set this distributor's own commission % and first-recharge minimum (or go
    back to the default from Settings)."""
    v = await _admin_vendor(vendor_id)
    setv, unset = {}, {}
    if body.use_default_commission:
        unset["commission_pct"] = ""
    elif body.commission_pct is not None:
        if v.get("parent_vendor_id"):
            raise HTTPException(400, "A sub-distributor's commission is set by their distributor.")
        setv["commission_pct"] = float(body.commission_pct)
    if body.use_default_min_recharge:
        unset["min_first_recharge_paise"] = ""
    elif body.min_first_recharge_rupees is not None:
        setv["min_first_recharge_paise"] = W.rupees_to_paise(body.min_first_recharge_rupees)
    if body.use_default_max_subs:
        unset["max_subs"] = ""
    elif body.max_subs is not None:
        setv["max_subs"] = int(body.max_subs)
    op = {}
    if setv:
        op["$set"] = setv
    if unset:
        op["$unset"] = unset
    if op:
        await db.vendors.update_one({"id": vendor_id}, op)
    return await _wallet_view(await _admin_vendor(vendor_id))


# =========================================================================== ADMIN · withdraw requests
class WithdrawPayIn(BaseModel):
    reference_no: str = Field(min_length=3, max_length=60)      # UTR / transaction number


class WithdrawRejectIn(BaseModel):
    reason: str = Field(min_length=3, max_length=200)


@router.get("/admin/withdrawals")
async def admin_withdrawals(status: Optional[str] = None, _: dict = Depends(require_admin)):
    q = {"status": status} if status else {}
    items = []
    async for w in db.withdrawals.find(q).sort("created_at", -1).limit(300):
        items.append(_withdraw_out(w, admin=True))
    return {"items": items, "pending": await db.withdrawals.count_documents({"status": "pending"})}


@router.post("/admin/withdrawals/{wid}/pay")
async def admin_withdrawal_pay(wid: str, body: WithdrawPayIn, admin: dict = Depends(require_admin)):
    """Mark a request as paid after sending the money by bank or UPI."""
    w = await db.withdrawals.find_one({"id": wid})
    if not w:
        raise HTTPException(404, "Request not found")
    return _withdraw_out(await _close_withdrawal(w, "paid", admin, reference_no=body.reference_no.strip()), admin=True)


@router.post("/admin/withdrawals/{wid}/reject")
async def admin_withdrawal_reject(wid: str, body: WithdrawRejectIn, admin: dict = Depends(require_admin)):
    w = await db.withdrawals.find_one({"id": wid})
    if not w:
        raise HTTPException(404, "Request not found")
    return _withdraw_out(await _close_withdrawal(w, "rejected", admin, reason=body.reason.strip()), admin=True)


# =========================================================================== ADMIN · money settings (Super Admin)
class MoneySettingsIn(BaseModel):
    wallet_enforced: Optional[bool] = None
    min_first_recharge_rupees: Optional[float] = Field(default=None, ge=0, le=10_000_000)
    low_balance_rupees: Optional[float] = Field(default=None, ge=0, le=10_000_000)
    default_commission_pct: Optional[float] = Field(default=None, ge=0, le=100)
    commission_on_renewal: Optional[bool] = None
    min_withdraw_rupees: Optional[float] = Field(default=None, ge=0, le=10_000_000)
    max_subs_per_dealer: Optional[int] = Field(default=None, ge=0, le=1000)
    referral_enabled: Optional[bool] = None
    friend_discount_pct: Optional[float] = Field(default=None, ge=0, le=90)
    referrer_reward_pct: Optional[float] = Field(default=None, ge=0, le=90)
    max_reward_rupees: Optional[float] = Field(default=None, ge=0, le=1_000_000)
    tds_pct: Optional[float] = Field(default=None, ge=0, le=30)


def _settings_out(s: dict) -> dict:
    return {
        "wallet_enforced": bool(s["wallet_enforced"]),
        "min_first_recharge_rupees": int(s["min_first_recharge_paise"]) / 100,
        "low_balance_rupees": int(s["low_balance_paise"]) / 100,
        "default_commission_pct": float(s["default_commission_pct"]),
        "commission_on_renewal": bool(s["commission_on_renewal"]),
        "min_withdraw_rupees": int(s["min_withdraw_paise"]) / 100,
        "max_subs_per_dealer": int(s["max_subs_per_dealer"]),
        "referral_enabled": bool(s["referral_enabled"]),
        "friend_discount_pct": float(s["friend_discount_pct"]),
        "referrer_reward_pct": float(s["referrer_reward_pct"]),
        "max_reward_rupees": int(s["max_reward_paise"]) / 100,
        "tds_pct": float(s.get("tds_pct") or 0),
    }


@router.get("/admin/settings/money")
async def admin_money_settings(_: dict = Depends(require_super_admin)):
    return _settings_out(await W.money_settings())


@router.put("/admin/settings/money")
async def admin_money_settings_save(body: MoneySettingsIn, admin: dict = Depends(require_super_admin)):
    b = body.model_dump()
    changes = {k: b[k] for k in ("wallet_enforced", "default_commission_pct", "commission_on_renewal",
                                 "max_subs_per_dealer", "referral_enabled", "friend_discount_pct",
                                 "referrer_reward_pct", "tds_pct") if b.get(k) is not None}
    for src, dst in (("min_first_recharge_rupees", "min_first_recharge_paise"), ("low_balance_rupees", "low_balance_paise"),
                     ("min_withdraw_rupees", "min_withdraw_paise"), ("max_reward_rupees", "max_reward_paise")):
        if b.get(src) is not None:
            changes[dst] = W.rupees_to_paise(b[src])
    return _settings_out(await W.save_money_settings(changes, admin))
