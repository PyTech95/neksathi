"""Rupee wallets and the money ledger (distributor wallets, customer wallets,
commission, referral rewards).

Rules this module guarantees:
  * Every amount is a whole number of paise.
  * A wallet can never go below zero: a debit is one atomic database update
    that only succeeds when the balance covers it, so two activations at the
    same moment cannot both spend the same money.
  * Every change writes exactly one ledger entry with the balance after it.
    Entries are never edited or deleted; a mistake is fixed with a reverse entry.
  * Money rules (commission %, referral %, minimum recharge ...) are settings the
    Super Admin changes in the admin panel. Nothing is fixed in code.
"""
from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import Optional

from pymongo import ReturnDocument

from app.db import db
from app.utils import new_id, now_utc

# ---------------------------------------------------------------- settings
MONEY_DEFAULTS = {
    # Distributor wallet system. OFF = distributors activate as before (no
    # balance needed, no commission). Switch ON after crediting their wallets.
    "wallet_enforced": False,
    "min_first_recharge_paise": 10000_00,
    "low_balance_paise": 1000_00,
    "default_commission_pct": 10.0,
    "commission_on_renewal": True,
    "min_withdraw_paise": 500_00,
    "max_subs_per_dealer": 20,
    # Referral program (direct online customers only).
    "referral_enabled": True,
    "friend_discount_pct": 10.0,
    "referrer_reward_pct": 10.0,
    "max_reward_paise": 0,          # 0 = no upper limit
    # Tax kept back from a commission withdrawal (TDS). 0 = nothing is kept back.
    "tds_pct": 0.0,
}

ENTRY_TYPES = [
    "admin_credit", "admin_debit", "online_recharge", "plan_activation", "commission",
    "referral", "refund", "adjustment", "transfer_in", "transfer_out", "withdrawal",
    "withdrawal_refund", "reversal", "online_payment", "cash_payment", "token_conversion",
    "wallet_payment",
]


# What a distributor's "payment history" lists: money paid in to the wallet, and
# an admin taking some of it back out (a correction).
PAYMENT_TYPES = ["admin_credit", "online_recharge", "transfer_in", "admin_debit"]


class InsufficientBalance(Exception):
    """The wallet does not hold enough money for this debit."""


async def money_settings() -> dict:
    s = dict(MONEY_DEFAULTS)
    doc = await db.app_settings.find_one({"_id": "money"}) or {}
    for k in MONEY_DEFAULTS:
        if doc.get(k) is not None:
            s[k] = doc[k]
    return s


async def save_money_settings(changes: dict, actor: Optional[dict] = None) -> dict:
    upd = {k: v for k, v in changes.items() if k in MONEY_DEFAULTS and v is not None}
    if upd:
        upd["updated_at"] = now_utc()
        upd["updated_by"] = (actor or {}).get("id")
        await db.app_settings.update_one({"_id": "money"}, {"$set": upd}, upsert=True)
    return await money_settings()


def pct_of(amount_paise: int, pct) -> int:
    """`pct` percent of an amount, rounded to the nearest paisa."""
    if not amount_paise or not pct:
        return 0
    v = Decimal(int(amount_paise)) * Decimal(str(pct)) / Decimal(100)
    return int(v.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def rupees_to_paise(rupees) -> int:
    return int((Decimal(str(rupees)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


# ---------------------------------------------------------------- wallet core
def wallet_id(owner_type: str, owner_id: str) -> str:
    return f"{owner_type}:{owner_id}"


async def balance(owner_type: str, owner_id: str) -> int:
    w = await db.wallets.find_one({"_id": wallet_id(owner_type, owner_id)})
    return int((w or {}).get("balance_paise") or 0)


def _actor(actor: Optional[dict], role: Optional[str]) -> dict:
    if not actor:
        return {"actor_id": None, "actor_name": "System", "actor_role": role or "system"}
    r = role or ("admin" if actor.get("is_admin") else "dealer" if actor.get("is_dealer") else "customer")
    return {"actor_id": actor.get("id"), "actor_name": actor.get("name"), "actor_role": r}


async def _entry(owner_type, owner_id, kind, signed_amount, balance_after, *, note=None,
                 reference_no=None, ref=None, actor=None, role=None, idem_key=None, reverses=None) -> dict:
    e = {
        "id": new_id(), "wallet_id": wallet_id(owner_type, owner_id),
        "owner_type": owner_type, "owner_id": owner_id, "type": kind,
        "amount_paise": int(signed_amount), "balance_after_paise": int(balance_after),
        "note": (note or None), "reference_no": (reference_no or None), "ref": ref or {},
        "created_at": now_utc(), **_actor(actor, role),
    }
    if idem_key:
        e["idem_key"] = idem_key
    if reverses:
        e["reverses"] = reverses
    await db.wallet_ledger.insert_one(dict(e))
    return e


async def credit(owner_type: str, owner_id: str, amount_paise: int, kind: str, *, note=None,
                 reference_no=None, ref=None, actor=None, role=None, idem_key=None) -> Optional[dict]:
    """Add money. With `idem_key`, a second call with the same key does nothing
    (so a payment confirmed twice is only credited once) and returns None."""
    amount = int(amount_paise)
    if amount <= 0:
        return None
    if idem_key and await db.wallet_ledger.find_one({"idem_key": idem_key}):
        return None
    wid = wallet_id(owner_type, owner_id)
    w = await db.wallets.find_one_and_update(
        {"_id": wid},
        {"$inc": {"balance_paise": amount}, "$set": {"updated_at": now_utc()},
         "$setOnInsert": {"owner_type": owner_type, "owner_id": owner_id, "created_at": now_utc()}},
        upsert=True, return_document=ReturnDocument.AFTER)
    try:
        return await _entry(owner_type, owner_id, kind, amount, w["balance_paise"], note=note,
                            reference_no=reference_no, ref=ref, actor=actor, role=role, idem_key=idem_key)
    except Exception:
        # The ledger line could not be written (for example the same idem_key
        # arrived twice at the same moment): take the money back out.
        await db.wallets.update_one({"_id": wid}, {"$inc": {"balance_paise": -amount}})
        if idem_key:
            return None
        raise


async def debit(owner_type: str, owner_id: str, amount_paise: int, kind: str, *, note=None,
                reference_no=None, ref=None, actor=None, role=None) -> Optional[dict]:
    """Take money out. Raises InsufficientBalance when the wallet cannot cover it."""
    amount = int(amount_paise)
    if amount <= 0:
        return None
    wid = wallet_id(owner_type, owner_id)
    w = await db.wallets.find_one_and_update(
        {"_id": wid, "balance_paise": {"$gte": amount}},
        {"$inc": {"balance_paise": -amount}, "$set": {"updated_at": now_utc()}},
        return_document=ReturnDocument.AFTER)
    if w is None:
        raise InsufficientBalance()
    return await _entry(owner_type, owner_id, kind, -amount, w["balance_paise"], note=note,
                        reference_no=reference_no, ref=ref, actor=actor, role=role)


async def reverse(entry: Optional[dict], *, note=None, actor=None, role=None) -> Optional[dict]:
    """Undo one ledger entry with an opposite entry (the original stays)."""
    if not entry or await db.wallet_ledger.find_one({"reverses": entry["id"]}):
        return None
    amount = -int(entry["amount_paise"])
    wid = entry["wallet_id"]
    w = await db.wallets.find_one_and_update(
        {"_id": wid}, {"$inc": {"balance_paise": amount}, "$set": {"updated_at": now_utc()}},
        upsert=True, return_document=ReturnDocument.AFTER)
    return await _entry(entry["owner_type"], entry["owner_id"], "reversal", amount, w["balance_paise"],
                        note=note or f"Reversal of {entry['type'].replace('_', ' ')}", ref=entry.get("ref"),
                        actor=actor, role=role, reverses=entry["id"])


async def transfer(from_type, from_id, to_type, to_id, amount_paise: int, *, note=None, actor=None,
                   from_name=None, to_name=None) -> dict:
    """Move money between two wallets. The debit happens first, so the money
    must exist; the matching credit carries the same transfer id."""
    tid = new_id()
    out = await debit(from_type, from_id, amount_paise, "transfer_out", note=note, actor=actor,
                      ref={"transfer_id": tid, "to_id": to_id, "to_name": to_name})
    await credit(to_type, to_id, amount_paise, "transfer_in", note=note, actor=actor,
                 ref={"transfer_id": tid, "from_id": from_id, "from_name": from_name})
    return out


async def ledger(owner_type: str, owner_id: str, *, kind=None, since=None, until=None,
                 skip: int = 0, limit: int = 50) -> dict:
    """One wallet's entries, newest first. `kind` is one entry type or a list of them."""
    q: dict = {"wallet_id": wallet_id(owner_type, owner_id)}
    if isinstance(kind, (list, tuple, set)):
        kinds = [k for k in kind if k]
        if kinds:
            q["type"] = kinds[0] if len(kinds) == 1 else {"$in": kinds}
    elif kind:
        q["type"] = kind
    if since or until:
        q["created_at"] = {}
        if since:
            q["created_at"]["$gte"] = since
        if until:
            q["created_at"]["$lte"] = until
    total = await db.wallet_ledger.count_documents(q)
    items = []
    async for e in db.wallet_ledger.find(q, {"_id": 0}).sort([("created_at", -1), ("_id", -1)]).skip(max(0, skip)).limit(max(1, min(limit, 500))):
        items.append(e)
    return {"total": total, "items": items}


async def totals(owner_type: str, owner_id: str) -> dict:
    """Sum of ledger amounts by type for one wallet."""
    out: dict = {}
    async for g in db.wallet_ledger.aggregate([
        {"$match": {"wallet_id": wallet_id(owner_type, owner_id)}},
        {"$group": {"_id": "$type", "sum": {"$sum": "$amount_paise"}, "n": {"$sum": 1}, "last": {"$max": "$created_at"}}},
    ]):
        out[g["_id"]] = {"sum": int(g["sum"]), "n": int(g["n"]), "last": g.get("last")}
    return out


# ---------------------------------------------------------------- distributors
async def dealer_pct(vendor: dict, settings: Optional[dict] = None, parent: Optional[dict] = None) -> float:
    """The commission % this distributor earns on a sale. A sub-distributor's %
    is set by their distributor and can never be more than the distributor's own."""
    s = settings or await money_settings()
    if vendor.get("parent_vendor_id"):
        parent = parent or await db.vendors.find_one({"id": vendor["parent_vendor_id"]}) or {}
        top = await dealer_pct(parent, s) if parent else 0.0
        return max(0.0, min(float(vendor.get("commission_pct") or 0), top))
    own = vendor.get("commission_pct")
    return float(s["default_commission_pct"] if own is None else own)


async def pay_commission(vendor_id: Optional[str], base_paise: int, *, kind: str, ref: dict, idem: str) -> dict:
    """Credit commission for one customer payment (first sale, renewal or
    upgrade). For a sub-distributor's sale the sub gets their %, and their
    distributor gets the rest of the distributor's own %."""
    await record_sale(vendor_id, base_paise, kind=kind, ref=ref, idem=idem)
    s = await money_settings()
    if not vendor_id or not s["wallet_enforced"] or int(base_paise) <= 0:
        return {}
    if kind == "renewal" and not s["commission_on_renewal"]:
        return {}
    vendor = await db.vendors.find_one({"id": vendor_id})
    if not vendor:
        return {}
    out: dict = {}
    label = {"first_sale": "first sale", "renewal": "renewal", "upgrade": "upgrade"}.get(kind, kind)
    ref = {**ref, "sale_kind": kind, "base_paise": int(base_paise)}
    if vendor.get("parent_vendor_id"):
        parent = await db.vendors.find_one({"id": vendor["parent_vendor_id"]})
        top = await dealer_pct(parent, s) if parent else 0.0
        own = await dealer_pct(vendor, s, parent)
        amt = pct_of(base_paise, own)
        if amt:
            await credit("dealer", vendor["id"], amt, "commission", note=f"Commission {own:g}% on {label}",
                         ref={**ref, "pct": own}, idem_key=f"{idem}:own")
            out["own_paise"] = amt
        over = pct_of(base_paise, max(0.0, top - own))
        if parent and over:
            await credit("dealer", parent["id"], over, "commission",
                         note=f"Commission {top - own:g}% on {label} by {vendor.get('name')}",
                         ref={**ref, "pct": top - own, "sub_vendor_id": vendor["id"], "sub_name": vendor.get("name")},
                         idem_key=f"{idem}:parent")
            out["parent_paise"] = over
        return out
    own = await dealer_pct(vendor, s)
    amt = pct_of(base_paise, own)
    if amt:
        await credit("dealer", vendor["id"], amt, "commission", note=f"Commission {own:g}% on {label}",
                     ref={**ref, "pct": own}, idem_key=f"{idem}:own")
        out["own_paise"] = amt
    return out


async def record_sale(vendor_id: Optional[str], base_paise: int, *, kind: str, ref: dict, idem: str) -> None:
    """Remember every payment by a distributor's customer (cash or online, first
    sale, renewal or upgrade) so "total sales value" is right even when no
    commission was paid for it. Recorded once per payment."""
    if not vendor_id or int(base_paise) <= 0:
        return
    try:
        if await db.dealer_sales.find_one({"idem": idem}):
            return
        await db.dealer_sales.insert_one({"id": new_id(), "vendor_id": vendor_id, "base_paise": int(base_paise),
                                          "kind": kind, "ref": ref or {}, "idem": idem, "created_at": now_utc()})
    except Exception:
        pass


async def sales_total(vendor_id: str) -> dict:
    async for g in db.dealer_sales.aggregate([{"$match": {"vendor_id": vendor_id}},
                                              {"$group": {"_id": None, "sum": {"$sum": "$base_paise"}, "n": {"$sum": 1}}}]):
        return {"paise": int(g["sum"]), "count": int(g["n"])}
    return {"paise": 0, "count": 0}


async def withdrawable(vendor_id: str) -> int:
    """How much a distributor may ask to withdraw: commission earned and not
    yet withdrawn, and never more than the wallet balance."""
    t = await totals("dealer", vendor_id)
    earned = t.get("commission", {}).get("sum", 0)
    taken = -(t.get("withdrawal", {}).get("sum", 0)) - t.get("withdrawal_refund", {}).get("sum", 0)
    return max(0, min(await balance("dealer", vendor_id), earned - taken))


# ---------------------------------------------------------------- customers
async def record_customer_payment(user_id: str, amount_paise: int, *, cash: bool, ref: dict, idem: str,
                                  note: Optional[str] = None, paid_to: Optional[str] = None) -> None:
    """Show a plan payment in the customer's own wallet history: the money comes
    in (paid online, or cash to the distributor) and goes out for the plan, so
    the balance does not change."""
    amount = int(amount_paise)
    if not user_id or amount <= 0:
        return
    got = await credit("customer", user_id, amount, "cash_payment" if cash else "online_payment",
                       note=(paid_to or ("Paid in cash to the distributor" if cash else "Paid online")), ref=ref,
                       idem_key=f"{idem}:in")
    if got is None:
        return        # already recorded
    try:
        await debit("customer", user_id, amount, "plan_activation", note=note or "Plan payment", ref=ref)
    except InsufficientBalance:
        pass


# ---------------------------------------------------------------- messages about money
async def _push(recipients, data: dict) -> None:
    try:
        from app.services.fcm import send_push
        if recipients:
            await send_push(list(recipients), data, ttl_seconds=86400)
    except Exception:
        pass


def _rs(paise) -> str:
    v = int(paise or 0) / 100
    return f"\u20b9{v:,.0f}" if float(v).is_integer() else f"\u20b9{v:,.2f}"


async def notify_vendor(vendor_id: Optional[str], title: str, message: str, url: str = "/dealer/wallet", key: str = "",
                        kind: str = "wallet") -> None:
    """A message to every login of one distributor. `kind` is the event it belongs
    to in Admin -> Notification settings ("wallet", "activation_request" ...)."""
    try:
        ids = [u["id"] async for u in db.users.find({"vendor_id": vendor_id, "is_dealer": True}, {"id": 1})]
        await _push(ids, {"type": kind, "title": title, "message": message, "action_url": url, "event_id": key or new_id()})
    except Exception:
        pass


async def notify_finance_admins(title: str, message: str, url: str, key: str = "") -> None:
    """A message to the admins who handle money (Super Admin and the Wallets right)."""
    try:
        ids = []
        async for a in db.users.find({"is_admin": True, "suspended": {"$ne": True}}):
            if (a.get("admin_role") or "super") == "super" or "finance" in (a.get("admin_perms") or []):
                ids.append(a["id"])
        await _push(ids, {"type": "wallet_admin", "title": title, "message": message, "action_url": url, "event_id": key or new_id()})
    except Exception:
        pass


async def low_balance_alert(vendor_id: Optional[str]) -> bool:
    """After money leaves a distributor wallet: one message a day when the
    balance is under the low-balance line set by the Super Admin."""
    try:
        s = await money_settings()
        if not vendor_id or not s["wallet_enforced"]:
            return False
        bal = await balance("dealer", vendor_id)
        if bal >= int(s["low_balance_paise"]):
            return False
        today = now_utc().strftime("%Y-%m-%d")
        r = await db.wallets.update_one({"_id": wallet_id("dealer", vendor_id), "low_alert_day": {"$ne": today}},
                                        {"$set": {"low_alert_day": today}})
        if r.modified_count == 0:
            return False
        await notify_vendor(vendor_id, "Wallet balance is low", f"Only {_rs(bal)} is left. Recharge to keep activating plans.",
                            key=f"low-{vendor_id}-{today}")
        return True
    except Exception:
        return False
