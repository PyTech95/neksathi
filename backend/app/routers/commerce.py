"""Nek Sathi commerce layer — QR orders (vehicles AND tags), Razorpay,
delivery tracking, plan activation / expiry / recharge, admin sticker
download/print, vendor scan-&-assign (OTP), per-vendor dashboard and the
admin tag-plan catalogue.

Self-contained: it registers its routes on server.py's `api` router. Razorpay
runs in DRY-RUN automatically when no keys are set, so the entire journey works
locally with no keys / no network. Add keys (env or admin panel) to go live.
"""
from __future__ import annotations

import hashlib
import hmac
import io
import json as _json
import math
import os
import random as _random
from datetime import timedelta, timezone
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.db import db
from app.security import canon_phone, current_user, require_admin, require_dealer
from app.services.phone_accounts import find_user_by_phone
from app.utils import new_id, now_utc, safe_regex
from app.services import comms
from app.services.first_scan import FIRST_SCAN_TIMES
from app.services import sticker
from app.services.stock_qr import check_sticker_count, find_stock_qr, slots_for, sticker_total
from app.services import wallet as W
from app.services import payments as PAY

router = APIRouter()

GRACE_DAYS = 3
OTP_TTL_MIN = 10
ORDER_FLOW = ["pending_payment", "paid", "generating", "printed",
              "shipped", "out_for_delivery", "delivered"]
# statuses from which the admin can download / print the physical sticker
STICKER_READY = {"printed", "shipped", "out_for_delivery", "delivered"}
TAG_TYPES = ["person", "kid", "patient", "staff", "pet", "bag",
             "luggage", "keys", "phone", "laptop", "door", "other"]


# --------------------------------------------------------------------------- utils
def _aware(dt):
    if dt is not None and getattr(dt, "tzinfo", None) is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _norm_phone(p: str) -> str:
    return (p or "").strip().replace(" ", "")


def _coll(product: str):
    """The collection that owns the plan for a product type."""
    return db.tags if product == "tag" else db.vehicles


def _order_target(o: dict):
    """(product_type, target_id) for an order document."""
    product = o.get("product_type", "vehicle")
    tid = o.get("tag_id") if product == "tag" else o.get("vehicle_id")
    return product, tid


def _public_base(request: Optional[Request] = None) -> str:
    # Scan / tag / register links are WEBSITE (React) routes, so prefer the
    # website origin (FRONTEND_URL) over the API origin (PUBLIC_APP_URL). This
    # keeps freshly generated QR stickers pointing at the site, not the API host.
    base = (os.environ.get("FRONTEND_URL") or os.environ.get("PUBLIC_WEB_URL") or os.environ.get("PUBLIC_APP_URL") or "").rstrip("/")
    if base:
        return base
    if request is not None:
        return str(request.base_url).rstrip("/")
    return ""


def _scan_url(product: str, qr_id: str, request: Optional[Request] = None) -> str:
    base = _public_base(request)
    path = "/t/" if product == "tag" else "/scan/"
    return f"{base}{path}{qr_id}"


async def _settings(key: str) -> dict:
    return (await db.app_settings.find_one({"_id": key})) or {}


async def rzp_cfg() -> dict:
    s = await _settings("razorpay")
    key_id = (s.get("key_id") or os.environ.get("RAZORPAY_KEY_ID") or "").strip()
    key_secret = (s.get("key_secret") or os.environ.get("RAZORPAY_KEY_SECRET") or "").strip()
    webhook_secret = (s.get("webhook_secret") or os.environ.get("RAZORPAY_WEBHOOK_SECRET") or "").strip()
    enabled = bool(s.get("enabled", True))
    dry_run = (not (key_id and key_secret)) or (not enabled)
    return {"key_id": key_id, "key_secret": key_secret,
            "webhook_secret": webhook_secret, "enabled": enabled, "dry_run": dry_run}


async def pay_cfg() -> dict:
    """The gateway used for NEW payments and whether it can take a payment.
    `dry_run` is True when the active gateway has no keys (nothing is charged)."""
    if await PAY.active_provider() == "cashfree":
        cf = await PAY.cashfree_cfg()
        return {"provider": "cashfree", "dry_run": not cf["ready"], "key_id": None, "cf_mode": cf["env"]}
    cfg = await rzp_cfg()
    return {"provider": "razorpay", "dry_run": cfg["dry_run"], "key_id": cfg["key_id"] or None, "cf_mode": None}


def _checkout_fields(prov: dict) -> dict:
    """What the browser needs to open the right checkout."""
    return {"provider": prov.get("provider"), "payment_session_id": prov.get("payment_session_id"),
            "cf_mode": prov.get("cf_mode"), "pay_page": prov.get("pay_page")}


PURCHASES_PAUSED_MSG = "Payments are paused for a short time. Please try again a little later."


async def _ensure_purchases_open() -> None:
    """Before any online payment is started: the Super Admin can pause
    purchases for a short time (System page). SOS and scanning are never paused."""
    s = (await db.app_settings.find_one({"_id": "app"})) or {}
    if s.get("pause_purchases"):
        raise HTTPException(503, PURCHASES_PAUSED_MSG)


def _api_base() -> str:
    return (os.environ.get("API_PUBLIC_URL") or os.environ.get("PUBLIC_APP_URL") or "").rstrip("/")


async def _create_provider_order(amount_paise: int, receipt: str, customer: Optional[dict] = None) -> dict:
    """Create the order on the active gateway. With no keys for that gateway the
    result is a dry-run order: the journey works but no money is taken."""
    await _ensure_purchases_open()
    dry = {"provider": "dry", "order_id": "order_dry_" + new_id().replace("-", "")[:16],
           "dry_run": True, "key_id": None}
    if await PAY.active_provider() == "cashfree":
        if not (await PAY.cashfree_cfg())["ready"]:
            return dry
        web, api = _public_base(), _api_base()
        try:
            order = await PAY.cashfree_create_order(
                amount_paise, customer or {}, return_url=f"{web}/pay/return" if web else None,
                notify_url=f"{api}/api/payments/cashfree/webhook" if api else None)
            # The Android app cannot open Cashfree from its own pages (their address is
            # https://localhost, which Cashfree does not approve), so it pays on this
            # page of the website, in the phone's browser.
            order["pay_page"] = f"{web}/pay/start" if web.startswith("https://") else None
            return order
        except ValueError as e:
            raise HTTPException(400, str(e))
        except Exception as e:
            raise HTTPException(502, f"Cashfree order failed (check your App ID / Secret Key): {e}")
    cfg = await rzp_cfg()
    if cfg["dry_run"]:
        return dry
    try:
        import razorpay  # shipped in requirements.txt; needed only in live mode
    except Exception:
        raise HTTPException(500, "Razorpay library not installed on server. Run: pip install razorpay")
    try:
        client = razorpay.Client(auth=(cfg["key_id"], cfg["key_secret"]))
        o = client.order.create({"amount": int(amount_paise), "currency": "INR",
                                  "receipt": receipt, "payment_capture": 1})
        return {"provider": "razorpay", "order_id": o["id"], "dry_run": False, "key_id": cfg["key_id"]}
    except Exception as e:
        raise HTTPException(502, f"Razorpay order failed (check your Key ID / Secret): {e}")


def _verify_sig(order_id, payment_id, signature, secret) -> bool:
    body = f"{order_id}|{payment_id}".encode()
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature or "")


async def _confirm_payment(rec: dict, body, amount_paise: Optional[int] = None) -> str:
    """Proof from the gateway that THIS record's order is paid; returns the
    payment id or raises. A "success" coming from the browser is never trusted,
    and the check always uses the gateway order the server created."""
    provider = rec.get("provider") or "razorpay"
    if provider == "free":                       # fully paid from the wallet
        return "free_" + new_id()[:8]
    if provider == "dry":                        # only while the gateway still has no keys
        if not (await pay_cfg())["dry_run"]:
            raise HTTPException(400, "This checkout has expired. Please start again.")
        return "dry_" + new_id()[:8]
    if provider == "cashfree":
        expect = amount_paise if amount_paise is not None else rec.get("amount_paise")
        state, pid = await PAY.cashfree_order_state(rec.get("provider_order_id"), expect_paise=expect)
        if state == "pending":
            raise HTTPException(409, "Payment is not completed yet. If money was taken, wait a minute and try again.")
        if state != "paid":
            raise HTTPException(400, "Payment was not completed.")
        return pid
    cfg = await rzp_cfg()
    pid, sig = getattr(body, "razorpay_payment_id", None), getattr(body, "razorpay_signature", None)
    if cfg["dry_run"] or not _verify_sig(rec.get("provider_order_id"), pid, sig, cfg["key_secret"]):
        raise HTTPException(400, "Payment verification failed")
    return pid


async def _unique_sticker_code() -> str:
    for _ in range(40):
        code = sticker.new_sticker_code()
        if not await db.qr_orders.find_one({"sticker_code": code}):
            return code
    return sticker.new_sticker_code()


# The words on a tag sticker's red band: the tag's own name ("Key Safety QR",
# "Bag Safety QR"), so a glance tells what the sticker is for. Before, most tag
# types shared one line ("IF FOUND, PLEASE RETURN"). Vehicles keep the words of
# the artwork (title stays None).
def _tag_sticker_title(tag_type: Optional[str]) -> str:
    from app.services.sticker_kinds import tag_sticker_title
    return tag_sticker_title(tag_type)


# --------------------------------------------------------------------------- referral (rupees) + customer wallet
import secrets as _secrets
import string as _string

TOKENS_PER_RUPEE = 10        # only used to turn old "Nek Coins" balances into rupees
HOLD_MINUTES = 30            # wallet money reserved for an unpaid checkout is released after this


def _gen_ref_code() -> str:
    alpha = _string.ascii_uppercase + _string.digits
    return "".join(_secrets.choice(alpha) for _ in range(6))


async def _ensure_ref_code(user_id: str) -> dict:
    u = await db.users.find_one({"id": user_id})
    if not u:
        raise HTTPException(404, "User not found")
    if u.get("referral_code"):
        return u
    for _ in range(30):
        code = _gen_ref_code()
        if not await db.users.find_one({"referral_code": code}):
            await db.users.update_one({"id": user_id}, {"$set": {"referral_code": code}})
            u["referral_code"] = code
            return u
    return u


async def _has_paid_plan(user_id: str) -> bool:
    """True once the user has bought anything: online, or through a distributor."""
    if await db.qr_orders.find_one({"user_id": user_id, "paid": True}):
        return True
    if await db.recharges.find_one({"user_id": user_id, "paid": True}):
        return True
    if await db.service_orders.find_one({"user_id": user_id, "paid": True}):
        return True
    return bool(await db.vehicles.find_one({"owner_id": user_id, "assigned_by": "vendor"}))


def _referral_open(u: dict) -> bool:
    return bool(u.get("referred_by")) and not u.get("referral_rewarded") and not u.get("referral_used")


async def _referral_eligible(user: dict, doc: Optional[dict]) -> bool:
    """A referred friend's FIRST paid plan, bought directly online. A customer
    activated by a distributor is outside the referral program (the distributor
    earns commission instead)."""
    if (doc or {}).get("vendor_id"):
        return False
    u = await db.users.find_one({"id": user["id"]}) or {}
    return _referral_open(u) and not await _has_paid_plan(user["id"])


async def _referral_discount(user: dict, plan_price: int, doc: Optional[dict]) -> int:
    """The friend's instant discount on that first plan (0 when not eligible)."""
    s = await W.money_settings()
    if not s["referral_enabled"] or not await _referral_eligible(user, doc):
        return 0
    return min(W.pct_of(plan_price, s["friend_discount_pct"]), int(plan_price))


async def _release_hold(coll, rec: dict, **flags) -> None:
    """Give back wallet money that was reserved for a checkout that was not paid."""
    upd = dict(flags)
    if rec.get("wallet_hold_entry_id") and not rec.get("wallet_hold_released"):
        entry = await db.wallet_ledger.find_one({"id": rec["wallet_hold_entry_id"]})
        await W.reverse(entry, note="Checkout not completed, money returned")
        upd["wallet_hold_released"] = True
    if upd:
        await coll.update_one({"id": rec["id"]}, {"$set": upd})


async def _supersede_pending(user_id: str, older_than_min: Optional[int] = None) -> None:
    """A new checkout replaces the user's older unpaid ones that carry a
    referral discount or reserved wallet money, so neither can be used twice."""
    q: dict = {"user_id": user_id, "paid": {"$ne": True}, "superseded": {"$ne": True},
               "$or": [{"referral_eligible": True}, {"wallet_used_paise": {"$gt": 0}}]}
    if older_than_min is not None:
        q["created_at"] = {"$lt": now_utc() - timedelta(minutes=older_than_min)}
    for coll in (db.qr_orders, db.recharges, db.service_orders):
        async for rec in coll.find(q):
            await _release_hold(coll, rec, superseded=True)


async def _coupon(user: dict, code: Optional[str], plan_price: int, doc: Optional[dict], kind: str):
    """(coupon discount, coupon) for this checkout. Raises a clear error for a
    code that cannot be used. Called before any wallet money is held."""
    if not (code or "").strip():
        return 0, None
    from app.routers.admin.system import coupon_discount
    return await coupon_discount(user, code, plan_price, kind=kind, referral_discount=await _referral_discount(user, plan_price, doc))


def _coupon_fields(coupon: Optional[dict], disc: int) -> dict:
    return {"coupon_id": coupon["id"], "coupon_code": coupon["code"], "coupon_discount_paise": int(disc)} if coupon else {}


async def _price_for(user: dict, plan_price: int, *, use_wallet: bool, doc: Optional[dict], record_id: str, coupon_disc: int = 0,
                     supersede: bool = True):
    """Work out what the customer pays now.
    Returns (amount_to_pay, referral_discount, wallet_used, wallet_hold_entry_id, referral_eligible).
    Wallet money is taken out at once and held for this checkout, so it cannot
    be spent twice; it is returned if the checkout is not paid.
    `supersede=False`: the caller (a cart) already replaced older checkouts."""
    if supersede:
        await _supersede_pending(user["id"])
    eligible = await _referral_eligible(user, doc)
    disc = await _referral_discount(user, plan_price, doc) if eligible else 0
    rest = int(plan_price) - disc - int(coupon_disc or 0)
    used, hold_id = 0, None
    if use_wallet and rest > 0:
        want = min(await W.balance("customer", user["id"]), rest)
        if want > 0:
            try:
                e = await W.debit("customer", user["id"], want, "wallet_payment", note="Used for a plan",
                                  ref={"checkout_id": record_id}, actor=user, role="customer")
                used, hold_id = want, e["id"]
            except W.InsufficientBalance:
                pass
    return rest - used, disc, used, hold_id, eligible


async def _reward_referral(buyer_id: str, base_paise: int, rec: dict, ref: dict) -> int:
    """Once per referred friend, on their first plan bought online: credit the
    referrer's wallet with a percentage of the plan price (in rupees)."""
    claimed = await db.users.find_one_and_update(
        {"id": buyer_id, "referred_by": {"$nin": [None, ""]}, "referral_used": {"$ne": True},
         "referral_rewarded": {"$ne": True}},
        {"$set": {"referral_used": True, "referral_used_at": now_utc(), "referral_record_id": rec.get("id")}})
    if claimed is None:
        return 0
    s = await W.money_settings()
    reward = W.pct_of(base_paise, s["referrer_reward_pct"]) if s["referral_enabled"] else 0
    if int(s["max_reward_paise"]) > 0:
        reward = min(reward, int(s["max_reward_paise"]))
    if reward > 0:
        friend = (claimed.get("name") or "a friend").split(" ")[0]
        await W.credit("customer", claimed["referred_by"], reward, "referral",
                       note=f"Reward for referring {friend}", ref={**ref, "friend_id": buyer_id},
                       idem_key=f"ref:{buyer_id}")
    await db.users.update_one({"id": buyer_id}, {"$set": {
        "referral_rewarded": reward > 0, "referral_rewarded_at": now_utc(), "referral_reward_paise": reward}})
    return reward


async def _settle_customer_money(rec: dict, kind: str, doc: Optional[dict], plan_name: Optional[str]) -> None:
    """Bookkeeping after a customer's online payment succeeded. Never raises:
    the plan is already active."""
    if rec.get("coupon_id"):
        from app.routers.admin.system import record_coupon_use
        await record_coupon_use(rec)
    try:
        uid = rec["user_id"]
        ref = {f"{kind}_id": rec["id"], "plan_name": plan_name,
               "number_plate": (doc or {}).get("number_plate") or (doc or {}).get("name") or rec.get("number_plate")}
        if rec.get("wallet_used_paise") and rec.get("wallet_hold_released"):
            # The checkout sat so long that the reserved wallet money was given
            # back, then the payment arrived: take the wallet part again.
            try:
                await W.debit("customer", uid, int(rec["wallet_used_paise"]), "wallet_payment",
                              note="Used for a plan", ref=ref)
            except W.InsufficientBalance:
                await _coll_for(kind).update_one({"id": rec["id"]}, {"$set": {"wallet_short": True}})
        await W.record_customer_payment(uid, int(rec.get("amount_paise") or 0), cash=False, ref=ref,
                                        idem=f"{kind}:{rec['id']}", note=plan_name or "Plan payment")
        if rec.get("referral_eligible") and not (doc or {}).get("vendor_id"):
            base = int(rec.get("base_amount_paise") or rec.get("amount_paise") or 0)
            await _reward_referral(uid, base, rec, ref)
    except Exception:
        pass
    # tell the customer what they paid and till when the plan runs; the admins; the distributor whose customer it is
    from app.services import notify_rules
    await notify_rules.payment_received(rec, kind, doc, plan_name)


def _coll_for(kind: str):
    return db.recharges if kind == "recharge" else db.service_orders if kind == "service" else db.qr_orders


# --------------------------------------------------------------------------- plans
async def _get_plan(plan_id=None, plan_code=None) -> dict:
    if plan_id:
        q = {"id": plan_id}
    elif plan_code:
        q = {"code": plan_code}
    else:
        raise HTTPException(400, "plan_id or plan_code required")
    p = await db.plans.find_one(q)
    if not p:
        raise HTTPException(404, "Plan not found")
    return p


async def _get_tag_plan(plan_id=None) -> dict:
    if not plan_id:
        raise HTTPException(400, "plan_id required")
    p = await db.tag_plans.find_one({"id": plan_id})
    if not p:
        raise HTTPException(404, "Tag plan not found")
    return p


def plan_validity(p: dict) -> int:
    return int(p.get("validity_days") or (365 if p.get("interval") == "year" else 30))


def plan_state(doc: dict) -> dict:
    exp = _aware((doc or {}).get("plan_expires_at"))
    name = (doc or {}).get("plan_name")
    if not exp:
        return {"status": "none", "days_left": 0, "expires_at": None, "plan_name": name}
    now = now_utc()
    secs = (exp - now).total_seconds()
    if secs >= 0:
        return {"status": "active", "days_left": max(0, math.ceil(secs / 86400)),
                "expires_at": exp.isoformat(), "plan_name": name}
    if (exp + timedelta(days=GRACE_DAYS) - now).total_seconds() >= 0:
        return {"status": "grace", "days_left": 0, "expires_at": exp.isoformat(), "plan_name": name}
    return {"status": "expired", "days_left": 0, "expires_at": exp.isoformat(), "plan_name": name}


def plan_blocked(doc: dict) -> Optional[str]:
    """Reporter-facing gate for the public QR flow. Returns a message when the
    item's paid subscription has lapsed past its grace period — so scanning it
    should NOT raise an alert or place a call until the owner renews — and None
    while it is active, in grace, or was never on a paid plan (status 'none')."""
    if plan_state(doc).get("status") == "expired":
        return ("This Nek Sathi QR's protection has expired. Alerts and calls are "
                "paused until the owner renews the subscription.")
    return None


async def has_active_service(user_id: str) -> bool:
    """True if the user owns any vehicle, tag or card with a live (active or grace)
    paid plan — i.e. they have bought a Nek Sathi service. Used to gate who can
    CREATE a family circle / safe zone (anyone can still JOIN one)."""
    for coll in (db.vehicles, db.tags, db.cards):
        try:
            async for d in coll.find({"owner_id": user_id, "plan_expires_at": {"$ne": None}},
                                     {"plan_expires_at": 1, "plan_name": 1}):
                if plan_state(d).get("status") in ("active", "grace"):
                    return True
        except Exception:
            pass
    return False


async def _activate_plan(target_id: str, plan: dict, start=None, product: str = "vehicle"):
    start = start or now_utc()
    vdays = plan_validity(plan)
    expires = start + timedelta(days=vdays)
    await _coll(product).update_one({"id": target_id}, {"$set": {
        "plan_id": plan.get("id"), "plan_code": plan.get("code"), "plan_name": plan.get("name"),
        "plan_validity_days": vdays, "plan_activated_at": start,
        "plan_expires_at": expires, "plan_status": "active",
        "renew_reminded": None,  # fresh plan — let renewal reminders fire again
    }})
    return expires


async def _extend_plan(doc: dict, plan: dict, product: str = "vehicle"):
    now = now_utc()
    cur = _aware(doc.get("plan_expires_at"))
    base = cur if (cur and cur > now) else now
    vdays = plan_validity(plan)
    expires = base + timedelta(days=vdays)
    await _coll(product).update_one({"id": doc["id"]}, {"$set": {
        "plan_id": plan.get("id"), "plan_code": plan.get("code"), "plan_name": plan.get("name"),
        "plan_validity_days": vdays, "plan_expires_at": expires, "plan_status": "active",
        "plan_activated_at": doc.get("plan_activated_at") or now,
        "renew_reminded": None,  # renewed — reminders reset for the new cycle
    }})
    return expires


# --------------------------------------------------------------------------- OTP (reuses comms + db.otp_codes)
async def _otp_send(phone: str) -> dict:
    code = f"{_random.randint(0, 999999):06d}"
    store = {"phone": phone, "code": code,
             "expires_at": now_utc() + timedelta(minutes=OTP_TTL_MIN), "created_at": now_utc()}
    try:
        if comms.whatsapp_otp_live():
            await db.otp_codes.update_one({"phone": phone}, {"$set": store}, upsert=True)
            await comms.send_whatsapp_otp(phone, code)
            return {"channel": "whatsapp", "dev_code": None}
        if comms.otp_live():
            await comms.send_otp(phone)
            return {"channel": "sms", "dev_code": None}
    except Exception:
        pass  # fall back to mock so the flow never dead-ends
    await db.otp_codes.update_one({"phone": phone}, {"$set": store}, upsert=True)
    return {"channel": "mock", "dev_code": code}


async def _otp_check(phone: str, code: str) -> bool:
    try:
        if comms.otp_live() and not comms.whatsapp_otp_live():
            return await comms.verify_otp(phone, code)
    except Exception:
        return False
    row = await db.otp_codes.find_one({"phone": phone})
    if not row:
        return False
    return row.get("code") == code and _aware(row["expires_at"]) >= now_utc()


# =========================================================================== PAYMENTS
@router.get("/payments/config")
async def payments_config(user: dict = Depends(current_user)):
    return await pay_cfg()


class AddressIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    phone: str = Field(min_length=6, max_length=20)
    line1: str = Field(min_length=1, max_length=160)
    line2: Optional[str] = Field(default=None, max_length=160)
    city: str = Field(min_length=1, max_length=80)
    pincode: str = Field(min_length=3, max_length=12)
    landmark: Optional[str] = Field(default=None, max_length=120)


class OrderCreateIn(BaseModel):
    vehicle_id: str
    plan_id: Optional[str] = None
    plan_code: Optional[str] = None
    address: AddressIn
    use_tokens: int = 0            # older app builds: any value above 0 means "use my wallet"
    use_wallet: bool = False
    coupon_code: Optional[str] = None


async def _provider_for(amount_paise: int, receipt: str, customer: Optional[dict] = None) -> dict:
    await _ensure_purchases_open()         # the Super Admin can pause purchases for a short time
    if int(amount_paise) <= 0:    # fully covered by the wallet -> no gateway needed
        return {"provider": "free", "order_id": "free_" + new_id().replace("-", "")[:16],
                "dry_run": True, "key_id": None}
    return await _create_provider_order(amount_paise, receipt, customer)


@router.post("/orders/create")
async def order_create(body: OrderCreateIn, user: dict = Depends(current_user)):
    if not user.get("phone_verified"):
        raise HTTPException(403, "Please verify your mobile number before ordering a QR")
    v = await db.vehicles.find_one({"id": body.vehicle_id, "owner_id": user["id"]})
    if not v:
        raise HTTPException(404, "Vehicle not found")
    plan = await _get_plan(body.plan_id, body.plan_code)
    base_amount = int(plan["price_cents"])
    oid = new_id()
    c_disc, coupon = await _coupon(user, body.coupon_code, base_amount, v, "new")
    amount, ref_disc, wallet_used, hold_id, ref_ok = await _price_for(
        user, base_amount, use_wallet=bool(body.use_wallet or body.use_tokens), doc=v, record_id=oid, coupon_disc=c_disc)
    tokens_used, discount = 0, ref_disc + wallet_used + c_disc
    prov = await _provider_for(amount, receipt=oid[:20], customer={
        "id": user["id"], "phone": body.address.phone or user.get("phone"), "name": body.address.name})
    doc = {
        "id": oid, "user_id": user["id"], "product_type": "vehicle",
        "referral_discount_paise": ref_disc, "wallet_used_paise": wallet_used, "wallet_hold_entry_id": hold_id,
        "referral_eligible": ref_ok, **_coupon_fields(coupon, c_disc),
        "vehicle_id": v["id"], "number_plate": v.get("number_plate"),
        "plan_id": plan["id"], "plan_code": plan["code"], "plan_name": plan["name"],
        "validity_days": plan_validity(plan), "amount_paise": amount, "base_amount_paise": base_amount,
        "tokens_used": tokens_used, "discount_paise": discount, "currency": "INR",
        "address": body.address.model_dump(), "status": "pending_payment",
        "provider": prov["provider"], "provider_order_id": prov["order_id"],
        "payment_id": None, "paid": False, "sticker_code": None, "sticker_count": int(plan.get("sticker_count") or 1),
        "timeline": [{"status": "pending_payment", "at": now_utc()}], "created_at": now_utc(),
    }
    await db.qr_orders.insert_one(dict(doc))
    return {"qr_order_id": oid, "provider_order_id": prov["order_id"], "amount_paise": amount,
            "base_amount_paise": base_amount, "tokens_used": tokens_used, "discount_paise": discount,
            "referral_discount_paise": ref_disc, "wallet_used_paise": wallet_used, "coupon_discount_paise": c_disc,
            "currency": "INR", "key_id": prov["key_id"], "dry_run": prov["dry_run"], **_checkout_fields(prov),
            "name": "Nek Sathi QR", "description": f'{plan["name"]} · {plan_validity(plan)} days',
            "prefill": {"name": body.address.name, "contact": body.address.phone}}


class TagOrderCreateIn(BaseModel):
    tag_id: str
    plan_id: str
    address: AddressIn
    use_tokens: int = 0
    use_wallet: bool = False
    coupon_code: Optional[str] = None


@router.post("/tag-orders/create")
async def tag_order_create(body: TagOrderCreateIn, user: dict = Depends(current_user)):
    if not user.get("phone_verified"):
        raise HTTPException(403, "Please verify your mobile number before ordering a QR")
    t = await db.tags.find_one({"id": body.tag_id, "owner_id": user["id"]})
    if not t:
        raise HTTPException(404, "Tag not found")
    plan = await _get_tag_plan(body.plan_id)
    base_amount = int(plan["price_cents"])
    oid = new_id()
    c_disc, coupon = await _coupon(user, body.coupon_code, base_amount, t, "new")
    amount, ref_disc, wallet_used, hold_id, ref_ok = await _price_for(
        user, base_amount, use_wallet=bool(body.use_wallet or body.use_tokens), doc=t, record_id=oid, coupon_disc=c_disc)
    tokens_used, discount = 0, ref_disc + wallet_used + c_disc
    prov = await _provider_for(amount, receipt=oid[:20], customer={
        "id": user["id"], "phone": body.address.phone or user.get("phone"), "name": body.address.name})
    doc = {
        "id": oid, "user_id": user["id"], "product_type": "tag",
        "referral_discount_paise": ref_disc, "wallet_used_paise": wallet_used, "wallet_hold_entry_id": hold_id,
        "referral_eligible": ref_ok, **_coupon_fields(coupon, c_disc),
        "tag_id": t["id"], "tag_type": t.get("tag_type"), "number_plate": t.get("name"),
        "plan_id": plan["id"], "plan_code": plan.get("code"), "plan_name": plan["name"],
        "validity_days": plan_validity(plan), "amount_paise": amount, "base_amount_paise": base_amount,
        "tokens_used": tokens_used, "discount_paise": discount, "currency": "INR",
        "address": body.address.model_dump(), "status": "pending_payment",
        "provider": prov["provider"], "provider_order_id": prov["order_id"],
        "payment_id": None, "paid": False, "sticker_code": None, "sticker_count": int(plan.get("sticker_count") or 1),
        "timeline": [{"status": "pending_payment", "at": now_utc()}], "created_at": now_utc(),
    }
    await db.qr_orders.insert_one(dict(doc))
    return {"qr_order_id": oid, "provider_order_id": prov["order_id"], "amount_paise": amount,
            "base_amount_paise": base_amount, "tokens_used": tokens_used, "discount_paise": discount,
            "referral_discount_paise": ref_disc, "wallet_used_paise": wallet_used, "coupon_discount_paise": c_disc,
            "currency": "INR", "key_id": prov["key_id"], "dry_run": prov["dry_run"], **_checkout_fields(prov),
            "name": "Nek Sathi QR Tag", "description": f'{plan["name"]} · {plan_validity(plan)} days',
            "prefill": {"name": body.address.name, "contact": body.address.phone}}


async def _mark_order_paid(order: dict, payment_id: str):
    """Mark a QR order paid exactly once (the app's verify call and the gateway
    webhook can both arrive)."""
    now = now_utc()
    claimed = await db.qr_orders.find_one_and_update(
        {"id": order["id"], "paid": {"$ne": True}},
        {"$set": {"paid": True, "status": "generating", "payment_id": payment_id, "paid_at": now},
         "$push": {"timeline": {"$each": [{"status": "paid", "at": now}, {"status": "generating", "at": now}]}}})
    if claimed is None:
        return False
    product, tid = _order_target(order)
    doc = None
    if tid:
        await _coll(product).update_one({"id": tid},
                                        {"$set": {"qr_ordered": True, "qr_order_id": order["id"],
                                                  "first_scan_left": FIRST_SCAN_TIMES}})
        doc = await _coll(product).find_one({"id": tid})
        # The plan starts the moment the payment is complete (the sticker follows
        # by courier; until then the app shows the QR). A plan that is still
        # running is extended, so no paid days are lost.
        await _start_order_plan(order, doc, product, now)
        doc = await _coll(product).find_one({"id": tid})
    await _settle_customer_money(claimed, "order", doc, order.get("plan_name"))
    await _notify_order_desk(claimed)
    return True


async def _order_plan(order: dict, product: str) -> dict:
    coll = db.tag_plans if product == "tag" else db.plans
    return (await coll.find_one({"id": order.get("plan_id")})) or {
        "id": order.get("plan_id"), "code": order.get("plan_code"), "name": order.get("plan_name"),
        "validity_days": order.get("validity_days", 30)}


async def _start_order_plan(order: dict, doc: Optional[dict], product: str, when=None) -> None:
    """Start (or extend) the plan of a paid QR order, once."""
    if not doc or order.get("activated_at"):
        return
    plan = await _order_plan(order, product)
    prev = _aware(doc.get("plan_expires_at"))
    running = bool(prev and prev > now_utc())
    exp = await (_extend_plan(doc, plan, product=product) if running
                 else _activate_plan(doc["id"], plan, start=when, product=product))
    await db.qr_orders.update_one({"id": order["id"], "activated_at": None}, {"$set": {
        "activated_at": when or now_utc(), "expires_at": exp, "activated_on": "payment",
        "prev_plan_expires_at": doc.get("plan_expires_at"), "prev_plan": {
            k: doc.get(k) for k in ("plan_id", "plan_code", "plan_name", "plan_validity_days",
                                    "plan_activated_at", "plan_status")}}})


async def _notify_order_desk(order: dict) -> None:
    """Tell the admins who print and send QR orders that a new paid order is waiting."""
    try:
        from app.security import admin_perms
        ids = [a["id"] async for a in db.users.find({"is_admin": True, "suspended": {"$ne": True}})
               if "orders" in admin_perms(a)]
        if not ids:
            return
        addr = order.get("address") or {}
        where = f" · {addr.get('city')}" if addr.get("city") else ""
        await _send_push_safe(ids, {
            "type": "new_qr_order", "title": "New QR order to print",
            "message": f"{order.get('number_plate') or 'QR'} · {order.get('plan_name') or ''}{where}",
            "action_url": "/admin/orders"}, "neworder-" + order["id"])
    except Exception:
        pass


async def _send_push_safe(recipients, data, key=None) -> None:
    try:
        from app.services.fcm import send_push
        await send_push(recipients, data, idempotency_key=key)
    except Exception:
        pass


class OrderVerifyIn(BaseModel):
    qr_order_id: str
    razorpay_payment_id: Optional[str] = None
    razorpay_order_id: Optional[str] = None
    razorpay_signature: Optional[str] = None


@router.post("/orders/verify")
async def order_verify(body: OrderVerifyIn, user: dict = Depends(current_user)):
    order = await db.qr_orders.find_one({"id": body.qr_order_id, "user_id": user["id"]})
    if not order:
        raise HTTPException(404, "Order not found")
    if order.get("paid"):
        return {"ok": True, "already": True, "status": order["status"]}
    if order.get("superseded") and order.get("provider") in ("dry", "free"):
        # (A real payment that the gateway confirms is always honoured.)
        raise HTTPException(409, "This checkout was replaced by a newer one. Please start again.")
    await _mark_order_paid(order, await _confirm_payment(order, body))
    return {"ok": True, "status": "generating"}


@router.post("/payments/webhook")
async def payments_webhook(request: Request):
    cfg = await rzp_cfg()
    raw = await request.body()
    if cfg["webhook_secret"]:
        sig = request.headers.get("X-Razorpay-Signature", "")
        expected = hmac.new(cfg["webhook_secret"].encode(), raw, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, sig):
            raise HTTPException(400, "bad signature")
    try:
        evt = _json.loads(raw.decode())
        ent = evt["payload"]["payment"]["entity"]
        oid, pid = ent.get("order_id"), ent.get("id")
    except Exception:
        return {"ok": True}
    await _complete_by_gateway_order(oid, pid)
    return {"ok": True}


async def _complete_by_gateway_order(oid: Optional[str], pid: Optional[str]) -> bool:
    """A gateway told us (signed webhook) that this gateway order is paid: finish
    whatever it belongs to. Safe to receive the same event twice."""
    if not oid:
        return False
    done = False
    # One gateway order can pay several QR orders (a cart): finish them all.
    async for order in db.qr_orders.find({"provider_order_id": oid}):
        if not order.get("paid"):
            done = bool(await _mark_order_paid(order, pid)) or done
    from app.routers.services import mark_service_paid
    async for so in db.service_orders.find({"provider_order_id": oid}):
        if not so.get("paid"):
            done = bool(await mark_service_paid(so, pid)) or done
    rec = await db.recharges.find_one({"provider_order_id": oid})
    if rec and not rec.get("paid"):
        try:
            done = (await _complete_recharge(rec, pid)) is not None or done
        except HTTPException:
            pass
    wr = await db.wallet_recharges.find_one({"provider_order_id": oid})
    if wr and not wr.get("paid"):
        from app.routers.wallet import complete_wallet_recharge
        done = bool(await complete_wallet_recharge(wr, pid)) or done
    ar = await db.assign_requests.find_one({"provider_order_id": oid})
    if ar and ar.get("otp_ok") and not ar.get("used"):
        try:
            await _complete_assignment(ar, None, payment_id=pid)
            done = True
        except HTTPException:
            pass
    return done


@router.post("/payments/cashfree/webhook")
async def cashfree_webhook(request: Request):
    """Cashfree server-to-server notification. The signature is checked on the
    exact bytes received; only a successful payment completes anything."""
    cf = await PAY.cashfree_cfg()
    raw = await request.body()
    if not PAY.cashfree_webhook_ok(raw, request.headers.get("x-webhook-timestamp", ""),
                                   request.headers.get("x-webhook-signature", ""), cf["secret_key"]):
        raise HTTPException(400, "bad signature")
    try:
        evt = _json.loads(raw.decode())
        data = evt.get("data") or {}
        oid = (data.get("order") or {}).get("order_id")
        pay = data.get("payment") or {}
    except Exception:
        return {"ok": True}
    if evt.get("type") == "PAYMENT_SUCCESS_WEBHOOK" and (pay.get("payment_status") or "").upper() == "SUCCESS":
        done = await _complete_by_gateway_order(oid, str(pay.get("cf_payment_id") or "") or None)
        return {"ok": True, "completed": done}
    return {"ok": True, "completed": False}


class PayConfirmIn(BaseModel):
    provider_order_id: str = Field(min_length=3, max_length=64)


@router.post("/payments/confirm")
async def payments_confirm(body: PayConfirmIn, user: dict = Depends(current_user)):
    """After a checkout that left the page (redirect), the return page calls
    this: the server asks the gateway and finishes the order if it is paid."""
    oid = body.provider_order_id
    orders = [o async for o in db.qr_orders.find({"provider_order_id": oid, "user_id": user["id"]})]
    svc = [o async for o in db.service_orders.find({"provider_order_id": oid, "user_id": user["id"]})]
    if orders or svc:
        from app.routers.services import mark_service_paid
        unpaid = [o for o in orders if not o.get("paid")]
        unpaid_svc = [o for o in svc if not o.get("paid")]
        if unpaid or unpaid_svc:
            # A cart: the gateway order is for the total of all its orders.
            both = orders + svc
            total = sum(int(o.get("amount_paise") or 0) for o in both)
            pid = await _confirm_payment(both[0], body, amount_paise=total if len(both) > 1 else None)
            for o in unpaid:
                await _mark_order_paid(o, pid)
            for o in unpaid_svc:
                await mark_service_paid(o, pid)
        first = (orders or svc)[0]
        if first.get("cart_id"):
            return {"ok": True, "kind": "cart", "id": first["cart_id"]}
        return {"ok": True, "kind": "order", "id": first["id"]}
    rec = await db.recharges.find_one({"provider_order_id": oid, "user_id": user["id"]})
    if rec:
        if not rec.get("paid"):
            await _complete_recharge(rec, await _confirm_payment(rec, body))
        return {"ok": True, "kind": "recharge", "id": rec["id"]}
    vid = user.get("vendor_id")
    if vid:
        wr = await db.wallet_recharges.find_one({"provider_order_id": oid, "vendor_id": vid})
        if wr:
            if not wr.get("paid"):
                from app.routers.wallet import complete_wallet_recharge
                await complete_wallet_recharge(wr, await _confirm_payment(wr, body))
            return {"ok": True, "kind": "wallet_recharge", "id": wr["id"]}
        ar = await db.assign_requests.find_one({"provider_order_id": oid, "vendor_id": vid})
        if ar:
            if not ar.get("used"):
                pid = await _confirm_payment(ar, body, amount_paise=int(ar.get("plan_price_paise") or 0))
                await _complete_assignment(ar, user, payment_id=pid)
            return {"ok": True, "kind": "assign", "id": ar["id"]}
    raise HTTPException(404, "Payment not found")


async def _complete_recharge(r: dict, payment_id: Optional[str]):
    """Finish a paid renewal exactly once (the app's verify call and the gateway
    webhook can both arrive): extend the plan, then record the money."""
    claimed = await db.recharges.find_one_and_update(
        {"id": r["id"], "paid": {"$ne": True}},
        {"$set": {"paid": True, "paid_at": now_utc(), "payment_id": payment_id}})
    if claimed is None:
        return None
    product = r.get("product_type", "vehicle")
    doc = await _coll(product).find_one({"id": r.get("target_id") or r.get("vehicle_id")})
    plan = (await db.tag_plans.find_one({"id": r["plan_id"]}) if product == "tag"
            else await db.plans.find_one({"id": r["plan_id"]}))
    if not doc or not plan:
        await db.recharges.update_one({"id": r["id"]}, {"$set": {"paid": False}})
        raise HTTPException(404, "Target/plan missing")
    exp = await _extend_plan(doc, plan, product=product)
    await _settle_customer_money(claimed, "recharge", doc, f'Renewal · {plan.get("name")}')
    try:
        base = int(r.get("base_amount_paise") or plan.get("price_cents") or 0)
        ref = {"recharge_id": r["id"], "product_type": product, "plan_name": plan.get("name"),
               "number_plate": doc.get("number_plate") or doc.get("name"), "vehicle_id": doc["id"]}
        if product == "vehicle" and doc.get("vendor_id"):
            # The customer was activated by a distributor: they earn on this payment too.
            old_plan = await db.plans.find_one({"id": doc.get("plan_id")}) if doc.get("plan_id") else None
            upgrade = bool(old_plan) and int(plan.get("price_cents") or 0) > int(old_plan.get("price_cents") or 0)
            await W.pay_commission(doc["vendor_id"], base, kind="upgrade" if upgrade else "renewal",
                                   ref=ref, idem=f"rech:{r['id']}")
    except Exception:
        pass        # the plan is already extended; never fail a paid renewal on bookkeeping
    return exp


# =========================================================================== USER ORDERS
def _ship_public(o: dict, admin: bool = False):
    from app.services.shipping import ship_public
    return ship_public(o, admin=admin)


def _order_out(o: dict, doc: Optional[dict] = None) -> dict:
    product, _tid = _order_target(o)
    return {
        "id": o["id"], "status": o["status"], "product_type": product,
        "number_plate": o.get("number_plate"), "tag_type": o.get("tag_type"),
        "plan_name": o.get("plan_name"), "validity_days": o.get("validity_days"),
        "sticker_count": int(o.get("sticker_count") or 1),
        "amount_paise": o.get("amount_paise"), "address": o.get("address"),
        "timeline": [{"status": t["status"], "at": _aware(t["at"]).isoformat()} for t in o.get("timeline", [])],
        "created_at": _aware(o.get("created_at")).isoformat() if o.get("created_at") else None,
        "vehicle_id": o.get("vehicle_id"), "tag_id": o.get("tag_id"),
        "plan": plan_state(doc) if doc else None,
        # courier details the admin saved when the parcel was sent
        "courier": o.get("courier"), "tracking_no": o.get("tracking_no"), "tracking_url": o.get("tracking_url"),
        # live tracking from the courier partner (None when the parcel was sent without one)
        "shipment": _ship_public(o),
    }


@router.get("/me/orders")
async def my_orders(user: dict = Depends(current_user)):
    items = []
    async for o in db.qr_orders.find({"user_id": user["id"]}).sort("created_at", -1).limit(100):
        items.append(_order_out(o))
    return {"items": items}


@router.get("/me/orders/{oid}")
async def my_order(oid: str, user: dict = Depends(current_user)):
    o = await db.qr_orders.find_one({"id": oid, "user_id": user["id"]})
    if not o:
        raise HTTPException(404, "Order not found")
    product, tid = _order_target(o)
    doc = await _coll(product).find_one({"id": tid}) if tid else None
    return _order_out(o, doc)


@router.get("/me/vehicles/plans")
async def my_vehicle_plans(user: dict = Depends(current_user)):
    out = []
    async for v in db.vehicles.find({"owner_id": user["id"]}, {"photo_base64": 0}).sort("created_at", -1):
        out.append({"vehicle_id": v["id"], "number_plate": v.get("number_plate"),
                    "qr_id": v.get("qr_id"), "qr_ordered": bool(v.get("qr_ordered")),
                    "plan": plan_state(v)})
    return {"items": out}


@router.get("/me/transactions")
async def my_transactions(user: dict = Depends(current_user)):
    u = await db.users.find_one({"id": user["id"]}, {"_id": 0, "name": 1, "phone": 1, "email": 1}) or {}
    txns = []
    async for o in db.qr_orders.find({"user_id": user["id"]}).sort("created_at", -1).limit(300):
        when = o.get("paid_at") or o.get("created_at")
        label = "Tag QR" if o.get("product_type") == "tag" else "QR sticker"
        txns.append({
            "id": o["id"], "kind": "qr_order", "title": f'{label} · {o.get("plan_name") or ""}'.strip(" ·"),
            "amount_paise": o.get("amount_paise"), "status": "successful" if o.get("paid") else "pending",
            "date": _aware(when).isoformat() if when else None,
            "plan_name": o.get("plan_name"), "validity_days": o.get("validity_days"),
            "number_plate": o.get("number_plate"), "payment_id": o.get("payment_id"),
            "provider": o.get("provider"), "order_ref": o.get("provider_order_id"), "customer": u,
        })
    async for r in db.recharges.find({"user_id": user["id"]}).sort("created_at", -1).limit(300):
        product = r.get("product_type", "vehicle")
        doc = await _coll(product).find_one({"id": r.get("target_id") or r.get("vehicle_id")},
                                            {"_id": 0, "number_plate": 1, "name": 1})
        plan = (await db.tag_plans.find_one({"id": r["plan_id"]}, {"_id": 0, "name": 1, "validity_days": 1})
                if product == "tag"
                else await db.plans.find_one({"id": r["plan_id"]}, {"_id": 0, "name": 1, "validity_days": 1}))
        when = r.get("paid_at") or r.get("created_at")
        label = (doc or {}).get("number_plate") or (doc or {}).get("name")
        txns.append({
            "id": r["id"], "kind": "recharge", "title": f'Recharge · {(plan or {}).get("name") or ""}'.strip(" ·"),
            "amount_paise": r.get("amount_paise"), "status": "successful" if r.get("paid") else "pending",
            "date": _aware(when).isoformat() if when else None,
            "plan_name": (plan or {}).get("name"), "validity_days": (plan or {}).get("validity_days"),
            "number_plate": label, "payment_id": r.get("payment_id"),
            "provider": r.get("provider"), "order_ref": r.get("provider_order_id"), "customer": u,
        })
    async for s in db.service_orders.find({"user_id": user["id"]}).sort("created_at", -1).limit(300):
        when = s.get("paid_at") or s.get("created_at")
        txns.append({
            "id": s["id"], "kind": "service", "title": f'Safety service · {s.get("plan_name") or ""}'.strip(" ·"),
            "amount_paise": s.get("amount_paise"),
            "status": "refunded" if s.get("refunded") else "successful" if s.get("paid") else "pending",
            "date": _aware(when).isoformat() if when else None,
            "plan_name": s.get("plan_name"), "validity_days": s.get("validity_days"),
            "number_plate": None, "payment_id": s.get("payment_id"),
            "provider": s.get("provider"), "order_ref": s.get("provider_order_id"), "customer": u,
        })
    txns.sort(key=lambda x: x["date"] or "", reverse=True)
    return {"items": txns}


# =========================================================================== REFERRAL / WALLET (rupees)
def _mask_name(name: Optional[str]) -> str:
    parts = (name or "Friend").split()
    return parts[0] + (f" {parts[-1][0]}." if len(parts) > 1 else "")


@router.get("/me/referral")
async def my_referral(request: Request, user: dict = Depends(current_user)):
    u = await _ensure_ref_code(user["id"])
    s = await W.money_settings()
    base = _public_base(request)
    code = u["referral_code"]
    friends, earned = [], 0
    async for f in db.users.find({"referred_by": user["id"]}).sort("referred_at", -1).limit(200):
        reward = int(f.get("referral_reward_paise") or 0)
        earned += reward
        if reward > 0:
            status = "reward_credited"
        elif f.get("referral_used") or f.get("referral_rewarded") or await _has_paid_plan(f["id"]):
            status = "plan_bought"
        else:
            status = "joined"
        friends.append({"name": _mask_name(f.get("name")), "status": status, "reward_paise": reward,
                        "joined_at": _aware(f["referred_at"]).isoformat() if f.get("referred_at") else None})
    referrer = None
    if u.get("referred_by"):
        r = await db.users.find_one({"id": u["referred_by"]}, {"_id": 0, "name": 1, "referral_code": 1})
        referrer = {"name": (r or {}).get("name"), "code": (r or {}).get("referral_code")} if r else None
    fd, rr = float(s["friend_discount_pct"]), float(s["referrer_reward_pct"])
    bal = await W.balance("customer", user["id"])
    return {
        "code": code, "link": f"{base}/register?ref={code}",
        "enabled": bool(s["referral_enabled"]),
        "friend_discount_pct": fd, "referrer_reward_pct": rr, "max_reward_paise": int(s["max_reward_paise"]),
        "offer": f"Your friend gets {fd:g}% off. You get {rr:g}% in your wallet.",
        "referred_count": len(friends), "earned_paise": earned, "friends": friends,
        "already_referred": bool(u.get("referred_by")), "referrer": referrer,
        "can_apply": not u.get("referred_by") and not await _has_paid_plan(user["id"]),
        "my_discount_pending": bool(s["referral_enabled"]) and await _referral_eligible(user, None),
        "wallet_balance_paise": bal,
        # Older app builds still read these names. Wallets hold rupees only now.
        "tokens": 0, "tokens_value_rupees": round(bal / 100, 2), "tokens_per_rupee": TOKENS_PER_RUPEE,
        "reward_referrer": 0, "reward_referred": 0,
    }


class RefApplyIn(BaseModel):
    code: str = Field(min_length=3, max_length=16)


@router.post("/me/referral/apply")
async def apply_referral(body: RefApplyIn, user: dict = Depends(current_user)):
    me = await db.users.find_one({"id": user["id"]})
    if me.get("referred_by"):
        raise HTTPException(400, "You've already applied a referral code — only one is allowed per account.")
    code = (body.code or "").strip().upper()
    ref = await db.users.find_one({"referral_code": code})
    if not ref:
        raise HTTPException(404, "Invalid referral code.")
    if ref["id"] == user["id"]:
        raise HTTPException(400, "You can't use your own referral code.")
    # The same person on a second account: same mobile number or same phone.
    same_phone = bool(me.get("phone_norm")) and me.get("phone_norm") == ref.get("phone_norm")
    same_device = bool(set(me.get("fcm_tokens") or []) & set(ref.get("fcm_tokens") or []))
    if same_phone or same_device:
        raise HTTPException(400, "This referral code cannot be used on this phone or mobile number.")
    if await _has_paid_plan(user["id"]):
        raise HTTPException(400, "A referral code can be added only before your first purchase.")
    await db.users.update_one({"id": user["id"]}, {"$set": {
        "referred_by": ref["id"], "referred_at": now_utc(), "source": "referral"}})
    s = await W.money_settings()
    note = (f"Applied! You get {float(s['friend_discount_pct']):g}% off your first plan."
            if s["referral_enabled"] else "Applied.")
    return {"ok": True, "referrer_name": ref.get("name") or "a friend", "note": note}


@router.get("/me/tokens")
async def my_tokens(user: dict = Depends(current_user)):
    """Kept so older app builds do not break. Tokens are gone: wallets hold rupees."""
    bal = await W.balance("customer", user["id"])
    return {"tokens": 0, "value_rupees": round(bal / 100, 2), "tokens_per_rupee": TOKENS_PER_RUPEE,
            "balance_paise": bal}


@router.get("/me/wallet")
async def my_wallet(user: dict = Depends(current_user), skip: int = 0, limit: int = 20):
    """The customer's rupee wallet: balance and every entry (referral rewards,
    payments, money used for a plan), newest first."""
    await _supersede_pending(user["id"], older_than_min=HOLD_MINUTES)   # return money held by abandoned checkouts
    bal = await W.balance("customer", user["id"])
    skip = max(0, skip)
    limit = max(1, min(limit, 50))
    res = await W.ledger("customer", user["id"], skip=skip, limit=limit)
    entries = [{"id": e["id"], "type": e["type"], "amount_paise": int(e["amount_paise"]),
                "balance_after_paise": int(e["balance_after_paise"]), "note": e.get("note"),
                "ref": e.get("ref") or {}, "created_at": e.get("created_at")} for e in res["items"]]
    return {
        "balance_paise": bal, "balance_rupees": round(bal / 100, 2),
        "total": res["total"], "count": len(entries), "entries": entries,
        # Older app builds still read these names.
        "tokens": 0, "value_rupees": round(bal / 100, 2), "tokens_per_rupee": TOKENS_PER_RUPEE,
        "history": [{"id": e["id"], "delta": int(e["amount_paise"]) // 100, "reason": e["type"],
                     "created_at": e["created_at"]} for e in entries],
    }


@router.get("/me/checkout/quote")
async def checkout_quote(product_type: str = "vehicle", plan_id: Optional[str] = None, plan_code: Optional[str] = None,
                         vehicle_id: Optional[str] = None, tag_id: Optional[str] = None,
                         coupon: Optional[str] = None, kind: str = "new",
                         price_paise: Optional[int] = None,
                         user: dict = Depends(current_user)):
    """What the customer will pay for a plan, before they pay: referral
    discount and how much wallet balance can be used."""
    if product_type == "service":
        plan = await db.service_plans.find_one({"id": plan_id}) if plan_id else None
        if not plan:
            raise HTTPException(404, "Service plan not found")
        doc = None
    elif product_type == "tag":
        plan = await _get_tag_plan(plan_id)
        doc = await db.tags.find_one({"id": tag_id, "owner_id": user["id"]}) if tag_id else None
    else:
        plan = await _get_plan(plan_id, plan_code)
        doc = await db.vehicles.find_one({"id": vehicle_id, "owner_id": user["id"]}) if vehicle_id else None
    price = int(plan["price_cents"])
    if price_paise is not None:          # the item is part of a pack: quote on what is left after the pack saving
        price = max(0, min(price, int(price_paise)))
    disc = await _referral_discount(user, price, doc)
    c_disc, c_code, c_err, c_pct = 0, None, None, None
    if (coupon or "").strip():
        try:
            from app.routers.admin.system import cart_wide_percent
            c_disc, c = await _coupon(user, coupon, price, doc, "renewal" if kind == "renewal" else "new")
            c_code = c["code"] if c else None
            c_pct = cart_wide_percent(c)
        except HTTPException as e:
            c_err = str(e.detail)
    bal = await W.balance("customer", user["id"])
    usable = min(bal, price - disc - c_disc)
    s = await W.money_settings()
    now = now_utc()
    has_coupons = await db.coupons.count_documents({"active": True, "$or": [{"ends_at": None}, {"ends_at": {"$gt": now}}]}) > 0
    return {"plan_price_paise": price, "referral_discount_paise": disc,
            "friend_discount_pct": float(s["friend_discount_pct"]) if disc else 0,
            "wallet_balance_paise": bal, "wallet_usable_paise": usable,
            # coupon_percent: this percent also comes off every other item of a cart (a percent coupon with no upper limit)
            "has_coupons": has_coupons, "coupon_code": c_code, "coupon_discount_paise": c_disc, "coupon_error": c_err,
            "coupon_percent": c_pct,
            "pay_paise": price - disc - c_disc, "pay_with_wallet_paise": price - disc - c_disc - usable}


# =========================================================================== RECHARGE
class RechargeCreateIn(BaseModel):
    product_type: str = "vehicle"
    vehicle_id: Optional[str] = None
    tag_id: Optional[str] = None
    plan_id: Optional[str] = None
    plan_code: Optional[str] = None
    use_tokens: int = 0            # older app builds: any value above 0 means "use my wallet"
    use_wallet: bool = False
    coupon_code: Optional[str] = None


async def _recharge_target(body: RechargeCreateIn, user: dict):
    """Return (product, doc, plan) for a recharge request, or raise.

    When the caller doesn't name a plan — the one-tap green "Pay" button on an
    expired/grace item sends only the item id — default to the item's own last
    plan so it renews the same plan, falling back to the cheapest available."""
    if body.product_type == "tag":
        doc = await db.tags.find_one({"id": body.tag_id, "owner_id": user["id"]})
        if not doc:
            raise HTTPException(404, "Tag not found")
        plan_id = body.plan_id or doc.get("plan_id")
        if plan_id:
            plan = await _get_tag_plan(plan_id)
        else:
            plan = await db.tag_plans.find_one({}, sort=[("price_cents", 1)])
            if not plan:
                raise HTTPException(400, "No tag plan available to recharge")
        return "tag", doc, plan
    doc = await db.vehicles.find_one({"id": body.vehicle_id, "owner_id": user["id"]})
    if not doc:
        raise HTTPException(404, "Vehicle not found")
    plan_id = body.plan_id or doc.get("plan_id")
    plan_code = body.plan_code or doc.get("plan_code")
    if plan_id or plan_code:
        plan = await _get_plan(plan_id, plan_code)
    else:
        plan = await db.plans.find_one({}, sort=[("price_cents", 1)])
        if not plan:
            raise HTTPException(400, "No plan available to recharge")
    return "vehicle", doc, plan


@router.post("/me/recharge/create")
async def recharge_create(body: RechargeCreateIn, user: dict = Depends(current_user)):
    product, doc, plan = await _recharge_target(body, user)
    base_amount = int(plan["price_cents"])
    rid = new_id()
    c_disc, coupon = await _coupon(user, body.coupon_code, base_amount, doc, "renewal")
    amount, ref_disc, wallet_used, hold_id, ref_ok = await _price_for(
        user, base_amount, use_wallet=bool(body.use_wallet or body.use_tokens), doc=doc, record_id=rid, coupon_disc=c_disc)
    tokens_used, discount = 0, ref_disc + wallet_used + c_disc
    prov = await _provider_for(amount, receipt=rid[:20], customer={
        "id": user["id"], "phone": user.get("phone"), "name": user.get("name")})
    await db.recharges.insert_one({
        "referral_discount_paise": ref_disc, "wallet_used_paise": wallet_used, "wallet_hold_entry_id": hold_id,
        "referral_eligible": ref_ok, **_coupon_fields(coupon, c_disc),
        "id": rid, "user_id": user["id"], "product_type": product, "target_id": doc["id"],
        "vehicle_id": doc["id"] if product == "vehicle" else None,
        "tag_id": doc["id"] if product == "tag" else None,
        "plan_id": plan["id"], "plan_code": plan.get("code"), "amount_paise": amount,
        "base_amount_paise": base_amount, "tokens_used": tokens_used, "discount_paise": discount,
        "provider": prov["provider"], "provider_order_id": prov["order_id"],
        "paid": False, "created_at": now_utc()})
    return {"recharge_id": rid, "provider_order_id": prov["order_id"], "amount_paise": amount,
            "base_amount_paise": base_amount, "tokens_used": tokens_used, "discount_paise": discount,
            "referral_discount_paise": ref_disc, "wallet_used_paise": wallet_used, "coupon_discount_paise": c_disc,
            "currency": "INR", "key_id": prov["key_id"], "dry_run": prov["dry_run"], **_checkout_fields(prov),
            "name": "Nek Sathi Recharge", "description": f'{plan["name"]} · {plan_validity(plan)} days'}


class RechargeVerifyIn(BaseModel):
    recharge_id: str
    razorpay_payment_id: Optional[str] = None
    razorpay_order_id: Optional[str] = None
    razorpay_signature: Optional[str] = None


@router.post("/me/recharge/verify")
async def recharge_verify(body: RechargeVerifyIn, user: dict = Depends(current_user)):
    r = await db.recharges.find_one({"id": body.recharge_id, "user_id": user["id"]})
    if not r:
        raise HTTPException(404, "Recharge not found")
    if r.get("paid"):
        return {"ok": True, "already": True}
    if r.get("superseded") and r.get("provider") in ("dry", "free"):
        raise HTTPException(409, "This checkout was replaced by a newer one. Please start again.")
    exp = await _complete_recharge(r, await _confirm_payment(r, body))
    if exp is None:
        return {"ok": True, "already": True}
    return {"ok": True, "expires_at": exp.isoformat()}


# =========================================================================== TAG PLANS (catalogue)
def _tag_plan_out(p: dict) -> dict:
    return {"id": p["id"], "tag_type": p.get("tag_type"), "name": p.get("name"),
            "description": p.get("description"), "price_cents": int(p.get("price_cents") or 0),
            "currency": p.get("currency", "INR"), "validity_days": plan_validity(p),
            "features": p.get("features") or [], "active": bool(p.get("active", True)),
            "popular": bool(p.get("popular", False)), "services": p.get("services")}


@router.get("/tag-plans")
async def list_tag_plans(tag_type: Optional[str] = None, user: dict = Depends(current_user)):
    filt: dict = {"active": True}
    if tag_type:
        filt["tag_type"] = tag_type
    out = []
    async for p in db.tag_plans.find(filt).sort("price_cents", 1):
        out.append(_tag_plan_out(p))
    return {"items": out}


class TagPlanIn(BaseModel):
    tag_type: str
    name: str = Field(min_length=1, max_length=80)
    description: Optional[str] = Field(default=None, max_length=280)
    price_cents: int = Field(ge=0)
    currency: str = "INR"
    validity_days: int = Field(default=30, ge=1, le=3650)
    features: list[str] = []
    active: bool = True
    popular: bool = False
    # Safety services this plan also unlocks (None = every service, as before).
    services: Optional[List[Literal["theft", "family", "zones", "sos_plus", "road"]]] = None


def _plan_dump(body) -> dict:
    """What to save from a plan form. A form that did not send "services"
    (an older admin page) leaves the plan's services as they are."""
    d = body.model_dump()
    if "services" not in body.model_fields_set:
        d.pop("services", None)
    return d


@router.get("/admin/tag-plans")
async def admin_tag_plans(_: dict = Depends(require_admin)):
    out = []
    async for p in db.tag_plans.find({}).sort([("tag_type", 1), ("price_cents", 1)]):
        out.append(_tag_plan_out(p))
    return {"items": out, "tag_types": TAG_TYPES}


@router.post("/admin/tag-plans")
async def admin_tag_plan_create(body: TagPlanIn, _: dict = Depends(require_admin)):
    if body.tag_type not in TAG_TYPES:
        raise HTTPException(400, "Unknown tag type")
    doc = {"id": new_id(), **_plan_dump(body), "created_at": now_utc()}
    await db.tag_plans.insert_one(dict(doc))
    return _tag_plan_out(doc)


@router.put("/admin/tag-plans/{plan_id}")
async def admin_tag_plan_update(plan_id: str, body: TagPlanIn, _: dict = Depends(require_admin)):
    if body.tag_type not in TAG_TYPES:
        raise HTTPException(400, "Unknown tag type")
    r = await db.tag_plans.update_one({"id": plan_id}, {"$set": _plan_dump(body)})
    if not r.matched_count:
        raise HTTPException(404, "Tag plan not found")
    p = await db.tag_plans.find_one({"id": plan_id})
    return _tag_plan_out(p)


@router.delete("/admin/tag-plans/{plan_id}")
async def admin_tag_plan_delete(plan_id: str, _: dict = Depends(require_admin)):
    r = await db.tag_plans.delete_one({"id": plan_id})
    if not r.deleted_count:
        raise HTTPException(404, "Tag plan not found")
    return {"deleted": True}


# =========================================================================== ADMIN · orders / delivery
@router.get("/admin/orders")
async def admin_orders(status: Optional[str] = None, q: Optional[str] = None,
                       product_type: Optional[str] = None,
                       skip: int = 0, limit: int = 50, _: dict = Depends(require_admin)):
    filt: dict = {}
    if status:
        filt["status"] = status
    if product_type:
        filt["product_type"] = product_type
    if q:
        rx = {"$regex": safe_regex(q), "$options": "i"}
        filt["$or"] = [{"number_plate": rx}, {"tracking_no": rx}, {"sticker_code": rx}, {"address.name": rx}, {"address.phone": rx}]
    if status == "attention":            # parcels the courier could not deliver, lost or coming back
        filt.pop("status", None)
        filt["shipment.attention"] = True
    elif status == "to_print":           # paid, sticker not printed yet
        filt["status"] = {"$in": ["paid", "generating"]}
        filt["paid"] = True
    total = await db.qr_orders.count_documents(filt)
    items = []
    async for o in db.qr_orders.find(filt).sort("created_at", -1).skip(int(skip)).limit(min(int(limit), 100)):
        u = await db.users.find_one({"id": o["user_id"]}, {"_id": 0, "name": 1, "email": 1, "phone": 1})
        veh = await db.vehicles.find_one({"id": o["vehicle_id"]}, {"vehicle_type": 1}) if o.get("vehicle_id") else None
        items.append({
            "id": o["id"], "status": o["status"],
            "product_type": o.get("product_type", "vehicle"), "tag_type": o.get("tag_type"),
            "vehicle_type": (veh or {}).get("vehicle_type"),      # a bike may take a third sticker (helmet)
            "number_plate": o.get("number_plate"),
            "plan_name": o.get("plan_name"), "amount_paise": o.get("amount_paise"),
            "paid": bool(o.get("paid")), "address": o.get("address"), "refunded": bool(o.get("refunded")),
            "provider": o.get("provider"), "referral_discount_paise": int(o.get("referral_discount_paise") or 0),
            "wallet_used_paise": int(o.get("wallet_used_paise") or 0),
            "sticker_ready": o.get("status") in STICKER_READY,
            "sticker_code": o.get("sticker_code"),
            "packet_serial": o.get("packet_serial"), "packet_box_no": o.get("packet_box_no"),
            "packet_serials": o.get("packet_serials") or ([o["packet_serial"]] if o.get("packet_serial") else []),
            "sticker_count": o.get("sticker_count"),
            "courier": o.get("courier"), "tracking_no": o.get("tracking_no"), "tracking_url": o.get("tracking_url"),
            "shipment": _ship_public(o, admin=True), "user_id": o.get("user_id"),
            "user": u or {"name": "?", "phone": "?"},
            "created_at": _aware(o.get("created_at")).isoformat() if o.get("created_at") else None,
        })
    from app.services.shipping import courier_cfg
    cc = await courier_cfg()
    return {"total": total, "items": items, "courier": {"provider": cc["provider"], "ready": cc["ready"], "auto_book": cc["auto_book"]}}


class AdvanceIn(BaseModel):
    status: str


async def advance_order(o: dict, status: str) -> dict:
    """Move an order to a stage. Used by the admin's button and by courier
    tracking updates. The plan starts at payment; an older order paid before
    that rule still starts its plan when it reaches "delivered" (only once)."""
    tl = o.get("timeline", []) + [{"status": status, "at": now_utc()}]
    updates = {"status": status, "timeline": tl}
    # assign a stable printed code the first time it reaches "printed"
    if status == "printed" and not o.get("sticker_code"):
        updates["sticker_code"] = await _unique_sticker_code()
    if status == "delivered" and not o.get("activated_at"):
        product, tid = _order_target(o)
        if product == "tag":
            plan = await db.tag_plans.find_one({"id": o["plan_id"]}) or {
                "code": o.get("plan_code"), "name": o.get("plan_name"),
                "validity_days": o.get("validity_days", 30)}
        else:
            plan = await db.plans.find_one({"id": o["plan_id"]}) or {
                "code": o.get("plan_code"), "name": o.get("plan_name"),
                "validity_days": o.get("validity_days", 30)}
        if tid:
            exp = await _activate_plan(tid, plan, product=product)
            updates["activated_at"] = now_utc()
            updates["expires_at"] = exp
    await db.qr_orders.update_one({"id": o["id"]}, {"$set": updates})
    return updates


@router.post("/admin/orders/{oid}/advance")
async def admin_order_advance(oid: str, body: AdvanceIn, admin: dict = Depends(require_admin)):
    if body.status not in ORDER_FLOW:
        raise HTTPException(400, "Invalid status")
    o = await db.qr_orders.find_one({"id": oid})
    if not o:
        raise HTTPException(404, "Order not found")
    await advance_order(o, body.status)
    booked = None
    if body.status == "printed":
        # With "book automatically" switched on, the courier is booked as soon as the sticker is printed.
        try:
            from app.routers import shipping as ship_router
            booked = await ship_router.auto_book(oid, admin)
        except Exception:
            booked = None
    return {"ok": True, "status": body.status, "courier_booked": bool(booked)}


async def _order_sticker_png(oid: str, request: Request):
    """Shared: render the order's sticker PNG + a base filename (no extension)."""
    o = await db.qr_orders.find_one({"id": oid})
    if not o:
        raise HTTPException(404, "Order not found")
    if o.get("status") not in STICKER_READY:
        raise HTTPException(409, "Sticker becomes available once the order is marked printed.")
    product, tid = _order_target(o)
    doc = await _coll(product).find_one({"id": tid}) if tid else None
    qr_id = (doc or {}).get("qr_id")
    if not qr_id:
        raise HTTPException(404, "QR id not found for this order")
    code = o.get("sticker_code")
    if not code:
        code = await _unique_sticker_code()
        await db.qr_orders.update_one({"id": oid}, {"$set": {"sticker_code": code}})
    title = _tag_sticker_title(o.get("tag_type") or (doc or {}).get("tag_type")) if product == "tag" else None
    url = _scan_url(product, qr_id, request)
    png = sticker.render_sticker(url, code, title=title)
    base = f"neksathi-{(o.get('number_plate') or qr_id)}-{code}".replace(" ", "_")
    return png, base


class TrackingIn(BaseModel):
    courier: str = Field(min_length=2, max_length=60)
    tracking_no: str = Field(min_length=3, max_length=60)
    tracking_url: Optional[str] = Field(default=None, max_length=300)


@router.patch("/admin/orders/{oid}/tracking")
async def admin_order_tracking(oid: str, body: TrackingIn, _: dict = Depends(require_admin)):
    """Save the courier name and tracking number of a parcel. The customer sees
    them on the order page and gets one message."""
    o = await db.qr_orders.find_one({"id": oid})
    if not o:
        raise HTTPException(404, "Order not found")
    if not o.get("paid"):
        raise HTTPException(400, "This order is not paid yet.")
    url = (body.tracking_url or "").strip()
    if url and not url.lower().startswith(("https://", "http://")):
        raise HTTPException(400, "The tracking link must start with https://")
    courier, number = " ".join(body.courier.split()), body.tracking_no.strip()
    await db.qr_orders.update_one({"id": oid}, {"$set": {
        "courier": courier, "tracking_no": number, "tracking_url": url or None, "tracking_at": now_utc()}})
    if number != o.get("tracking_no"):
        try:
            from app.services.fcm import send_push
            await send_push([o["user_id"]], {
                "type": "order_tracking", "title": "Your Nek Sathi QR is on the way",
                "message": f"{courier} · tracking number {number}", "action_url": f"/orders/{oid}"},
                idempotency_key=f"track-{oid}-{number}")
        except Exception:
            pass
    return {"ok": True, "courier": courier, "tracking_no": number, "tracking_url": url or None}


@router.get("/admin/orders/{oid}/sticker.png")
async def admin_order_sticker(oid: str, request: Request, _: dict = Depends(require_admin)):
    png, base = await _order_sticker_png(oid, request)
    return StreamingResponse(io.BytesIO(png), media_type="image/png",
                             headers={"Content-Disposition": f'attachment; filename="{base}.png"'})


@router.get("/admin/orders/{oid}/sticker.pdf")
async def admin_order_sticker_pdf(oid: str, request: Request, _: dict = Depends(require_admin)):
    png, base = await _order_sticker_png(oid, request)
    from PIL import Image  # local import; PIL is already a dependency (sticker renderer)
    img = Image.open(io.BytesIO(png)).convert("RGB")
    buf = io.BytesIO()
    # A plan can send several stickers for one vehicle (front, back, dashboard):
    # the same sticker, one page each.
    o = await db.qr_orders.find_one({"id": oid}, {"sticker_count": 1}) or {}
    copies = max(1, min(5, int(o.get("sticker_count") or 1)))
    img.save(buf, format="PDF", resolution=150.0, save_all=True, append_images=[img] * (copies - 1))
    return StreamingResponse(io.BytesIO(buf.getvalue()), media_type="application/pdf",
                             headers={"Content-Disposition": f'attachment; filename="{base}.pdf"'})


# =========================================================================== OWNER · my QR sticker (customer-facing)
async def _self_sticker_png(product: str, tid: str, user: dict, request: Request):
    """Render the branded QR sticker for a vehicle/tag the CURRENT USER owns.

    Mirrors the admin renderer but is gated on ownership (owner_id == user.id)
    instead of require_admin. Crucially it is ALSO gated on the order having
    been printed (status in STICKER_READY): the customer's QR must not appear —
    or be downloadable — until admin has actually printed the physical sticker,
    because the real sticker doesn't exist before that. Returns (png, base)."""
    coll = _coll(product)
    doc = await coll.find_one({"id": tid, "owner_id": user["id"]})
    if not doc:
        raise HTTPException(404, "Not found")
    qr_id = doc.get("qr_id")
    if not qr_id:
        raise HTTPException(409, "This item doesn't have a QR assigned yet.")
    # Visible only once a PHYSICAL sticker exists. That happens two ways:
    #   - online order: admin marked it printed (status in STICKER_READY), OR
    #   - dealer assign: it came from pre-printed inventory, so the sticker is
    #     already in the customer's hand (dealer_assign/verify sets vendor_id).
    key = "tag_id" if product == "tag" else "vehicle_id"
    # The newest printed order: that is the sticker in (or on its way to) the customer's hand.
    order = await db.qr_orders.find_one({key: tid, "status": {"$in": list(STICKER_READY)}},
                                        sort=[("created_at", -1)])
    dealer_assigned = doc.get("assigned_by") == "vendor" or bool(doc.get("vendor_id"))
    if not order and not dealer_assigned:
        raise HTTPException(409, "Your QR will be available once we've printed your sticker — "
                                 "you'll be notified as soon as it's ready.")
    # Match the code printed on the real sticker. The printed order's code comes
    # first (an older code saved on the item must not win over it, or the app
    # shows one number and the sticker another); then the code already saved on
    # the item; then the pre-printed inventory serial for a dealer-assigned QR;
    # else mint a stable one. It is saved on the item, and on the order when the
    # order has none, so the customer's copy and the admin's print stay the same.
    code = (order or {}).get("sticker_code") or doc.get("sticker_code")
    if not code and dealer_assigned:
        inv = await db.qr_inventory.find_one({"qr_id": qr_id})
        code = (inv or {}).get("serial_no")
    if not code:
        code = await _unique_sticker_code()
    if doc.get("sticker_code") != code:
        await coll.update_one({"id": tid}, {"$set": {"sticker_code": code}})
    if order and not order.get("sticker_code"):
        await db.qr_orders.update_one({"id": order["id"], "sticker_code": None}, {"$set": {"sticker_code": code}})
    title = _tag_sticker_title(doc.get("tag_type")) if product == "tag" else None
    url = _scan_url(product, qr_id, request)
    png = sticker.render_sticker(url, code, title=title)
    label = doc.get("number_plate") or doc.get("name") or qr_id
    base = f"neksathi-{label}-{code}".replace(" ", "_")
    return png, base


def _sticker_png_response(png: bytes, base: str):
    return StreamingResponse(io.BytesIO(png), media_type="image/png",
                             headers={"Content-Disposition": f'inline; filename="{base}.png"'})


def _sticker_pdf_response(png: bytes, base: str):
    from PIL import Image
    img = Image.open(io.BytesIO(png)).convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="PDF", resolution=150.0)
    return StreamingResponse(io.BytesIO(buf.getvalue()), media_type="application/pdf",
                             headers={"Content-Disposition": f'attachment; filename="{base}.pdf"'})


@router.get("/me/vehicles/{vehicle_id}/sticker.png")
async def my_vehicle_sticker_png(vehicle_id: str, request: Request, user: dict = Depends(current_user)):
    png, base = await _self_sticker_png("vehicle", vehicle_id, user, request)
    return _sticker_png_response(png, base)


@router.get("/me/vehicles/{vehicle_id}/sticker.pdf")
async def my_vehicle_sticker_pdf(vehicle_id: str, request: Request, user: dict = Depends(current_user)):
    png, base = await _self_sticker_png("vehicle", vehicle_id, user, request)
    return _sticker_pdf_response(png, base)


@router.get("/me/tags/{tag_id}/sticker.png")
async def my_tag_sticker_png(tag_id: str, request: Request, user: dict = Depends(current_user)):
    png, base = await _self_sticker_png("tag", tag_id, user, request)
    return _sticker_png_response(png, base)


@router.get("/me/tags/{tag_id}/sticker.pdf")
async def my_tag_sticker_pdf(tag_id: str, request: Request, user: dict = Depends(current_user)):
    png, base = await _self_sticker_png("tag", tag_id, user, request)
    return _sticker_pdf_response(png, base)


# =========================================================================== ADMIN · Razorpay settings
class RzpSettingsIn(BaseModel):
    key_id: Optional[str] = None
    key_secret: Optional[str] = None
    webhook_secret: Optional[str] = None
    enabled: bool = True


@router.get("/admin/integrations/razorpay")
async def admin_rzp_get(_: dict = Depends(require_admin)):
    cfg = await rzp_cfg()
    return {"key_id": cfg["key_id"] or None, "has_secret": bool(cfg["key_secret"]),
            "webhook_set": bool(cfg["webhook_secret"]), "enabled": cfg["enabled"],
            "dry_run": cfg["dry_run"]}


@router.post("/admin/integrations/razorpay")
async def admin_rzp_set(body: RzpSettingsIn, _: dict = Depends(require_admin)):
    upd = {"_id": "razorpay", "enabled": bool(body.enabled)}
    if body.key_id is not None:
        upd["key_id"] = body.key_id.strip()
    if body.key_secret:
        upd["key_secret"] = body.key_secret.strip()
    if body.webhook_secret:
        upd["webhook_secret"] = body.webhook_secret.strip()
    await db.app_settings.update_one({"_id": "razorpay"}, {"$set": upd}, upsert=True)
    return {"ok": True}


class CashfreeSettingsIn(BaseModel):
    app_id: Optional[str] = None
    secret_key: Optional[str] = None          # leave empty to keep the saved one
    env: Optional[str] = None                 # "sandbox" | "production"
    enabled: bool = True


class ActiveGatewayIn(BaseModel):
    provider: str


def _rzp_status(cfg: dict) -> str:
    if not (cfg["key_id"] and cfg["key_secret"]):
        return "Not configured"
    if not cfg["enabled"]:
        return "TEST / dry-run"
    return "TEST / sandbox" if cfg["key_id"].startswith("rzp_test") else "LIVE"


@router.get("/admin/integrations/payments")
async def admin_payments_get(_: dict = Depends(require_admin)):
    """Both gateways and which one is active. A secret is never sent back:
    only a masked form such as ••••1234."""
    rz, cf = await rzp_cfg(), await PAY.cashfree_cfg()
    return {
        "active": await PAY.active_provider(),
        "razorpay": {"key_id": rz["key_id"] or None, "has_secret": bool(rz["key_secret"]),
                     "secret_masked": PAY.mask_secret(rz["key_secret"]), "webhook_set": bool(rz["webhook_secret"]),
                     "enabled": rz["enabled"], "status": _rzp_status(rz)},
        "cashfree": {"app_id": cf["app_id"] or None, "has_secret": bool(cf["secret_key"]),
                     "secret_masked": PAY.mask_secret(cf["secret_key"]), "env": cf["env"],
                     "enabled": cf["enabled"], "status": cf["status"], "from_server": cf["from_server"]},
    }


@router.post("/admin/integrations/cashfree")
async def admin_cashfree_set(body: CashfreeSettingsIn, _: dict = Depends(require_admin)):
    upd: dict = {"enabled": bool(body.enabled)}
    if body.app_id is not None:
        upd["app_id"] = body.app_id.strip()
    if body.secret_key:
        upd["secret_key"] = body.secret_key.strip()
    if body.env:
        upd["env"] = "production" if body.env.strip().lower() == "production" else "sandbox"
    await db.app_settings.update_one({"_id": "cashfree"}, {"$set": upd}, upsert=True)
    return {"ok": True}


@router.post("/admin/integrations/payments/active")
async def admin_payments_set_active(body: ActiveGatewayIn, _: dict = Depends(require_admin)):
    """Choose the gateway for NEW payments. Orders already created or paid stay
    with the gateway they were created on."""
    if body.provider not in ("razorpay", "cashfree"):
        raise HTTPException(400, "Choose Razorpay or Cashfree.")
    return {"ok": True, "active": await PAY.set_active_provider(body.provider)}


# =========================================================================== VENDOR · scan & assign (OTP)
DEFAULT_CUSTOMER_NAME = "Nek Sathi User"


class AssignStartIn(BaseModel):
    # What the distributor is selling: a vehicle sticker (as always), a tag
    # sticker (phone, bag, child, pet, keys, doorbell…) or a safety service
    # (no sticker). Older app builds send nothing and mean "vehicle".
    kind: Literal["vehicle", "tag", "service"] = "vehicle"
    serial_no: Optional[str] = None            # not needed for a safety service
    # The other stickers of the same vehicle or tag: every sticker has its own QR,
    # a vehicle takes two (front, back; a bike may add the helmet) and a tag one or two.
    extra_serials: List[str] = Field(default_factory=list, max_length=4)
    # Optional so older app builds (which don't send it) keep working.
    customer_name: Optional[str] = Field(default=None, max_length=80)
    customer_mobile: str = Field(min_length=6, max_length=20)
    number_plate: Optional[str] = Field(default=None, max_length=20)      # vehicles
    vehicle_type: str = "car"
    make_model: Optional[str] = None
    tag_type: Optional[str] = Field(default=None, max_length=20)           # tags
    item_name: Optional[str] = Field(default=None, max_length=60)          # tags: "School bag", "Bruno"…
    plan_id: Optional[str] = None
    plan_code: Optional[str] = None
    # "cash": the customer paid the distributor, so the plan price comes out of
    # the distributor's wallet. "online": the customer pays the company through
    # the gateway. Older app builds send nothing and are treated as cash.
    payment_mode: Optional[str] = None


LOW_BALANCE_MSG = "Low wallet balance. Recharge your wallet to activate this plan."
SAME_STICKER_MSG = "The same sticker was scanned twice. Scan a different sticker for each place."


def _clean_plate(p: str) -> str:
    """HR 98 d-7949 -> HR98D7949 (capitals, no spaces or symbols)."""
    return "".join(ch for ch in (p or "").upper() if ch.isalnum())


TAG_SALE_TYPES = ("person", "kid", "patient", "staff", "pet", "bag", "luggage", "keys", "phone", "laptop", "door", "other")


def _sale_label(ar: dict) -> str:
    """What was sold, in a few words (wallet note, payment description)."""
    kind = ar.get("kind") or "vehicle"
    if kind == "service":
        return "Safety service"
    return (ar.get("item_name") if kind == "tag" else ar.get("number_plate")) or ("Tag" if kind == "tag" else "Vehicle")


@router.post("/dealer/assign/start")
async def dealer_assign_start(body: AssignStartIn, user: dict = Depends(require_dealer)):
    kind = body.kind
    inv = None
    if kind != "service":
        # The serial, the web address in the sticker's QR, or the 6-digit code printed on it.
        inv, problem = await find_stock_qr(db, body.serial_no or "", user["vendor_id"])
        if problem:
            raise HTTPException(problem[0], problem[1])
    extra: dict = {}
    if kind == "vehicle":
        plate = _clean_plate(body.number_plate or "")
        if not plate:
            raise HTTPException(422, "Enter the vehicle number.")
        plan = await _get_plan(body.plan_id, body.plan_code)
        allowed = [t for t in (plan.get("applies_to") or []) if t]
        if allowed and (body.vehicle_type or "car") not in allowed:
            raise HTTPException(422, f'The plan "{plan.get("name")}" is not for a {body.vehicle_type or "vehicle"}. Pick a plan for this vehicle.')
        extra = {"number_plate": plate, "vehicle_type": body.vehicle_type, "make_model": body.make_model}
    elif kind == "tag":
        tag_type = (body.tag_type or "").strip().lower()
        if tag_type not in TAG_SALE_TYPES:
            raise HTTPException(422, "Choose what the tag is for.")
        plan = await _get_tag_plan(body.plan_id)
        if plan.get("active") is False or (plan.get("tag_type") and plan.get("tag_type") != tag_type):
            raise HTTPException(422, "Pick a plan for this kind of tag.")
        extra = {"tag_type": tag_type, "item_name": " ".join((body.item_name or "").split()) or None}
    else:
        plan = await db.service_plans.find_one({"id": body.plan_id or "", "active": True})
        if not plan:
            raise HTTPException(404, "This safety service plan is not on sale.")
        extra = {"services": [k for k in (plan.get("services") or [])]}
    extras: list = []
    if kind != "service":
        seen = {inv["id"]}
        for raw in body.extra_serials or []:
            if not (raw or "").strip():
                continue
            x, problem = await find_stock_qr(db, raw, user["vendor_id"])
            if problem:
                raise HTTPException(problem[0], problem[1])
            if x["id"] in seen:
                raise HTTPException(409, SAME_STICKER_MSG)
            seen.add(x["id"])
            extras.append(x)
        wrong = check_sticker_count(kind, body.vehicle_type if kind == "vehicle" else None, 1 + len(extras), sticker_total([inv, *extras]))
        if wrong:
            raise HTTPException(422, wrong)
        extra["extra_inv_ids"] = [x["id"] for x in extras]
        extra["extra_serials"] = [x["serial_no"] for x in extras]
    price = int(plan.get("price_cents") or 0)
    mode = "online" if (body.payment_mode or "").strip().lower() == "online" else "cash"
    s = await W.money_settings()
    wallet_after = None
    if s["wallet_enforced"]:
        if mode == "cash":
            bal = await W.balance("dealer", user["vendor_id"])
            if bal < price:
                raise HTTPException(402, LOW_BALANCE_MSG)
            wallet_after = bal - price
        elif (await pay_cfg())["dry_run"]:
            raise HTTPException(400, "Online payment is not available right now. Choose Cash (from my wallet).")
    phone = _norm_phone(body.customer_mobile)
    aid = new_id()
    await db.assign_requests.insert_one({
        "id": aid, "kind": kind, "vendor_id": user["vendor_id"],
        "serial_no": inv["serial_no"] if inv else None,
        "qr_id": inv["qr_id"] if inv else None, "inv_id": inv["id"] if inv else None, "mobile": phone,
        "customer_name": " ".join((body.customer_name or "").split()) or None,
        **extra, "plan_id": plan["id"], "plan_name": plan["name"],
        "plan_price_paise": price, "payment_mode": mode,
        "created_at": now_utc(), "expires_at": now_utc() + timedelta(minutes=OTP_TTL_MIN), "used": False})
    sent = await _otp_send(phone)
    return {"assign_id": aid, "kind": kind, "mobile": phone, "plan_name": plan["name"], "stickers": (1 + len(extras)) if inv else 0,
            "channel": sent["channel"], "dev_code": sent["dev_code"],
            "payment_mode": mode, "plan_price_paise": price,
            "wallet_enforced": bool(s["wallet_enforced"]), "wallet_after_paise": wallet_after}


class AssignVerifyIn(BaseModel):
    assign_id: str
    code: str = Field(min_length=4, max_length=8)


class AssignPayVerifyIn(BaseModel):
    assign_id: str
    razorpay_payment_id: Optional[str] = None
    razorpay_order_id: Optional[str] = None
    razorpay_signature: Optional[str] = None


async def _complete_assignment(ar: dict, actor: Optional[dict], payment_id: Optional[str] = None) -> dict:
    """Activate what a verified assignment sold: a vehicle sticker, a tag
    sticker, or a safety service (no sticker).

    Cash: the plan price leaves the distributor's wallet and the plan activates
    together. If any step fails the money is put back and nothing stays
    half-saved. Online: the customer already paid the company, so the
    distributor's wallet is not touched.
    """
    vendor_id = ar["vendor_id"]
    mode = ar.get("payment_mode") or "cash"
    kind = ar.get("kind") or "vehicle"
    # Only one caller may finish a request (double tap, or app and webhook together).
    claimed = await db.assign_requests.find_one_and_update(
        {"id": ar["id"], "used": {"$ne": True}}, {"$set": {"used": True, "used_at": now_utc()}})
    if claimed is None:
        raise HTTPException(409, "This assignment is already completed")
    plans = db.tag_plans if kind == "tag" else db.service_plans if kind == "service" else db.plans
    plan = await plans.find_one({"id": ar["plan_id"]}) or {
        "code": None, "name": ar.get("plan_name"), "validity_days": 365 if kind != "vehicle" else 30,
        "services": ar.get("services") or []}
    price = int(ar["plan_price_paise"] if ar.get("plan_price_paise") is not None else (plan.get("price_cents") or 0))
    s = await W.money_settings()
    label = _sale_label(ar)
    ref = {"assign_id": ar["id"], "kind": kind, "serial_no": ar.get("serial_no"), "number_plate": ar.get("number_plate"),
           "plan_name": plan.get("name"), "payment_mode": mode}
    hold, prev_status, vid, tid, svc_before, svc_done = None, None, None, None, None, False
    extra_done: list = []     # the other stickers of this vehicle or tag that were taken
    slot_keys = [k for k, _, _ in slots_for(kind, ar.get("vehicle_type"))] if kind != "service" else []
    # A sticker a customer asked for is kept for that request; any other sale needs a free one.
    free = {"status": "sold", "hold_request_id": ar.get("request_id")}
    try:
        if s["wallet_enforced"] and mode == "cash":
            try:
                hold = await W.debit("dealer", vendor_id, price, "plan_activation",
                                     note=f'{plan.get("name")} · {label}', ref=ref,
                                     actor=actor, role="dealer")
            except W.InsufficientBalance:
                raise HTTPException(402, LOW_BALANCE_MSG)
        if kind != "service":
            inv = await db.qr_inventory.find_one_and_update(
                {"id": ar["inv_id"], **free},
                {"$set": {"status": "assigned", "assigned_at": now_utc(), "product_type": kind}})
            if inv is None:
                raise HTTPException(409, "This QR is already activated")
            prev_status = inv["status"]
            for n, xid in enumerate(ar.get("extra_inv_ids") or []):
                x = await db.qr_inventory.find_one_and_update(
                    {"id": xid, **free},
                    {"$set": {"status": "assigned", "assigned_at": now_utc(), "product_type": kind,
                              "linked_qr_id": ar["qr_id"], "slot": slot_keys[n + 1] if n + 1 < len(slot_keys) else "extra"}})
                if x is None:
                    raise HTTPException(409, "One of the stickers is already activated. Scan another one.")
                extra_done.append(xid)
        # the customer's own account: the one that asked (a request from the app), else by mobile number
        cust = (await db.users.find_one({"id": ar["customer_user_id"]})) if ar.get("customer_user_id") else None
        cust = cust or await find_user_by_phone(ar["mobile"], db)
        given_name = ar.get("customer_name")
        if not cust:
            digits = "".join(ch for ch in ar["mobile"] if ch.isdigit()) or new_id()[:10]
            cust = {"id": new_id(), "email": f"{digits}@phone.neksaathi.app",
                    "name": given_name or DEFAULT_CUSTOMER_NAME, "phone": ar["mobile"], "password_hash": "",
                    # the customer gave the OTP sent to this number, so it is theirs;
                    # phone_norm is what the OTP login looks the account up by
                    "phone_norm": canon_phone(ar["mobile"]), "phone_verified": True,
                    "is_admin": False, "suspended": False, "auth": "otp", "created_at": now_utc(),
                    "source": "dealer", "source_vendor_id": vendor_id}
            await db.users.insert_one(dict(cust))
            from app.services import notify_rules
            await notify_rules.user_registered(cust, by="dealer")
        elif given_name and (cust.get("name") or DEFAULT_CUSTOMER_NAME) == DEFAULT_CUSTOMER_NAME:
            # Existing account that never had a real name: fill it in. A name the
            # customer set themselves is never overwritten by a dealer.
            await db.users.update_one({"id": cust["id"]}, {"$set": {"name": given_name}})
        if kind == "vehicle":
            vid = new_id()
            await db.vehicles.insert_one({
                "id": vid, "owner_id": cust["id"], "qr_id": ar["qr_id"],
                "number_plate": ar["number_plate"], "vehicle_type": ar.get("vehicle_type", "car"),
                "make_model": ar.get("make_model"), "speed_limit_kmh": 80, "lost_mode": False,
                "qr_ordered": True, "vendor_id": vendor_id, "assigned_by": "vendor",
                "first_scan_left": FIRST_SCAN_TIMES,
                "paid_mode": mode, "created_at": now_utc()})
            exp = await _activate_plan(vid, plan)
        elif kind == "tag":
            tid = new_id()
            await db.tags.insert_one({
                "id": tid, "owner_id": cust["id"], "qr_id": ar["qr_id"],
                "name": ar.get("item_name") or "My tag", "tag_type": ar.get("tag_type") or "bag",
                "lost_mode": False, "qr_ordered": True, "vendor_id": vendor_id, "assigned_by": "vendor",
                "first_scan_left": FIRST_SCAN_TIMES,
                "paid_mode": mode, "created_at": now_utc()})
            exp = await _activate_plan(tid, plan, product="tag")
        else:
            from app.routers.services import start_service
            svc_before = await db.user_services.find_one({"user_id": cust["id"], "plan_id": plan.get("id")})
            exp = await start_service(cust["id"], plan, vendor_id=vendor_id)
            svc_done = True
        if kind != "service":
            # every sticker of this item: whose it is now, which item, and who activated it
            await db.qr_inventory.update_many(
                {"id": {"$in": [ar["inv_id"], *extra_done]}},
                {"$set": {"assigned_to_user_id": cust["id"], "item_id": vid or tid, "used_by_vendor_id": vendor_id},
                 "$unset": {"hold_request_id": ""}})
            await db.qr_inventory.update_one({"id": ar["inv_id"]}, {"$set": {"slot": slot_keys[0] if slot_keys else "main"}})
        await db.assign_requests.update_one({"id": ar["id"]}, {"$set": {
            "vehicle_id": vid, "tag_id": tid, "customer_id": cust["id"], "payment_id": payment_id,
            "service_expires_at": exp if kind == "service" else None,
            "paid": mode == "online"}})
    except Exception:
        # Nothing may stay half-saved: money back, QR and request free again.
        if hold:
            await W.reverse(hold, note="Activation did not complete")
        if vid:
            await db.vehicles.delete_one({"id": vid})
        if tid:
            await db.tags.delete_one({"id": tid})
        if svc_done:
            if svc_before:
                await db.user_services.update_one({"id": svc_before["id"]}, {"$set": {"expires_at": svc_before.get("expires_at")}})
            else:
                await db.user_services.delete_one({"user_id": cust["id"], "plan_id": plan.get("id")})
        back = {"assigned_at": "", "assigned_to_user_id": "", "item_id": "", "used_by_vendor_id": "", "slot": "", "linked_qr_id": ""}
        keep = {"hold_request_id": ar["request_id"]} if ar.get("request_id") else {}
        if prev_status:
            await db.qr_inventory.update_one({"id": ar["inv_id"]}, {"$set": {"status": prev_status, **keep}, "$unset": back})
        if extra_done:
            await db.qr_inventory.update_many({"id": {"$in": extra_done}}, {"$set": {"status": "sold", **keep}, "$unset": back})
        await db.assign_requests.update_one({"id": ar["id"]}, {"$set": {"used": False}})
        raise
    await db.otp_codes.delete_many({"phone": ar["mobile"]})
    earned = {}
    try:
        ref["vehicle_id"] = vid
        ref["tag_id"] = tid
        if s["wallet_enforced"] or mode == "online":
            await W.record_customer_payment(cust["id"], price, cash=(mode == "cash"), ref=ref,
                                            idem=f"assign:{ar['id']}", note=f'{plan.get("name")} · {label}')
        earned = await W.pay_commission(vendor_id, price, kind="first_sale", ref=ref, idem=f"assign:{ar['id']}")
        await W.low_balance_alert(vendor_id)        # one message a day when the wallet runs low
    except Exception:
        pass        # the plan is active; bookkeeping must never undo it
    done = {"customer_id": cust["id"], "wallet_balance_paise": (await W.balance("dealer", vendor_id)) if s["wallet_enforced"] else None}
    from app.services import notify_rules
    await notify_rules.dealer_sale_done(ar, done, plan.get("name"), price)
    return {"ok": True, "kind": kind, "vehicle_id": vid, "tag_id": tid, "qr_id": ar.get("qr_id"), "customer_id": cust["id"],
            "stickers": (1 + len(extra_done)) if kind != "service" else 0,
            "plan_name": plan.get("name"), "expires_at": exp.isoformat(), "payment_mode": mode,
            "commission_paise": int(earned.get("own_paise") or 0),
            "wallet_balance_paise": (await W.balance("dealer", vendor_id)) if s["wallet_enforced"] else None}


@router.post("/dealer/assign/verify")
async def dealer_assign_verify(body: AssignVerifyIn, user: dict = Depends(require_dealer)):
    ar = await db.assign_requests.find_one({"id": body.assign_id, "vendor_id": user["vendor_id"]})
    if not ar:
        raise HTTPException(404, "Assign request not found")
    if ar.get("used"):
        raise HTTPException(409, "This assignment is already completed")
    if _aware(ar["expires_at"]) < now_utc():
        raise HTTPException(400, "Request expired — start again")
    if not ar.get("otp_ok") and not await _otp_check(ar["mobile"], body.code):
        raise HTTPException(400, "Invalid or expired OTP")
    if (ar.get("kind") or "vehicle") != "service":
        inv = await db.qr_inventory.find_one({"id": ar["inv_id"]})
        if not inv or inv["status"] == "assigned":
            raise HTTPException(409, "This QR is already activated")
    price = int(ar.get("plan_price_paise") or 0)
    if (ar.get("payment_mode") or "cash") == "online" and price > 0:
        # The OTP is right. Take the customer's payment before activating.
        prov = await _create_provider_order(price, receipt=ar["id"][:20], customer={
            "id": "c" + "".join(ch for ch in ar["mobile"] if ch.isdigit()), "phone": ar["mobile"],
            "name": ar.get("customer_name")})
        await db.assign_requests.update_one({"id": ar["id"]}, {"$set": {
            "otp_ok": True, "provider": prov["provider"], "provider_order_id": prov["order_id"],
            "expires_at": now_utc() + timedelta(minutes=30)}})
        await db.otp_codes.delete_many({"phone": ar["mobile"]})
        return {"ok": True, "payment_required": True, "assign_id": ar["id"],
                "provider_order_id": prov["order_id"], "amount_paise": price, "currency": "INR",
                "key_id": prov["key_id"], "dry_run": prov["dry_run"], **_checkout_fields(prov), "name": "Nek Sathi",
                "description": f'{ar.get("plan_name")} · {_sale_label(ar)}',
                "prefill": {"name": ar.get("customer_name") or "", "contact": ar["mobile"]}}
    return await _complete_assignment(ar, user)


@router.post("/dealer/assign/pay/verify")
async def dealer_assign_pay_verify(body: AssignPayVerifyIn, user: dict = Depends(require_dealer)):
    """Customer paid online on the distributor's phone: confirm it with the
    gateway, then activate. The distributor's wallet is not touched."""
    ar = await db.assign_requests.find_one({"id": body.assign_id, "vendor_id": user["vendor_id"]})
    if not ar:
        raise HTTPException(404, "Assign request not found")
    if ar.get("used"):
        return {"ok": True, "already": True, "vehicle_id": ar.get("vehicle_id"), "plan_name": ar.get("plan_name")}
    if not ar.get("otp_ok") or not ar.get("provider_order_id"):
        raise HTTPException(400, "Verify the customer's OTP first.")
    pid = await _confirm_payment(ar, body, amount_paise=int(ar.get("plan_price_paise") or 0))
    return await _complete_assignment(ar, user, payment_id=pid)


# =========================================================================== ADMIN · per-vendor dashboard
@router.get("/admin/vendors/{vendor_id}/dashboard")
async def admin_vendor_dashboard(vendor_id: str, skip: int = 0, limit: int = 50,
                                 _: dict = Depends(require_admin)):
    vendor = await db.vendors.find_one({"id": vendor_id})
    if not vendor:
        raise HTTPException(404, "Vendor not found")
    name = vendor["name"]
    inv = db.qr_inventory
    counts = {
        "assigned_total": await inv.count_documents({"sold_to_vendor": name}),
        "available": await inv.count_documents({"sold_to_vendor": name, "status": "sold"}),
        "activated": await inv.count_documents({"sold_to_vendor": name, "status": "assigned"}),
        "blocked": await inv.count_documents({"sold_to_vendor": name, "status": "blocked"}),
        "pending": await db.assign_requests.count_documents(
            {"vendor_id": vendor_id, "used": False, "expires_at": {"$gt": now_utc()}}),
    }
    customers = []
    active = grace = expired = 0
    cursor = db.vehicles.find({"vendor_id": vendor_id}, {"photo_base64": 0}).sort("created_at", -1).skip(int(skip)).limit(min(int(limit), 100))
    async for v in cursor:
        st = plan_state(v)
        if st["status"] == "active":
            active += 1
        elif st["status"] == "grace":
            grace += 1
        elif st["status"] == "expired":
            expired += 1
        owner = await db.users.find_one({"id": v["owner_id"]}, {"_id": 0, "phone": 1, "name": 1})
        qrdoc = await db.qr_inventory.find_one({"qr_id": v.get("qr_id")}, {"_id": 0, "serial_no": 1})
        customers.append({
            "vehicle_id": v["id"], "number_plate": v.get("number_plate"),
            "vehicle_type": v.get("vehicle_type"), "make_model": v.get("make_model"), "color": v.get("color"),
            "serial_no": (qrdoc or {}).get("serial_no"),
            "customer_name": (owner or {}).get("name"),
            "mobile": (owner or {}).get("phone"), "plan_name": v.get("plan_name"),
            "plan_status": st["status"], "days_left": st["days_left"], "expires_at": st["expires_at"],
            "assigned_at": _aware(v.get("created_at")).isoformat() if v.get("created_at") else None})
    total_cust = await db.vehicles.count_documents({"vendor_id": vendor_id})
    counts.update({"customers": total_cust, "active": active, "grace": grace, "expired": expired})
    return {"vendor": {"id": vendor["id"], "name": name, "city": vendor.get("city"),
                       "phone": vendor.get("phone")},
            "counts": counts, "customers": customers, "customers_total": total_cust}


@router.get("/admin/vendors/{vendor_id}/qr-stock")
async def admin_vendor_qr_stock(vendor_id: str, skip: int = 0, limit: int = 50,
                                status: Optional[str] = None, _: dict = Depends(require_admin)):
    """Every QR serial assigned to this dealer, with its status — so the admin
    sees exactly which serials the dealer holds, not just the counts."""
    vendor = await db.vendors.find_one({"id": vendor_id})
    if not vendor:
        raise HTTPException(404, "Vendor not found")
    name = vendor["name"]
    filt: dict = {"sold_to_vendor": name}
    if status:
        filt["status"] = status
    skip = max(0, int(skip)); limit = max(1, min(200, int(limit)))
    total = await db.qr_inventory.count_documents(filt)
    items = []
    cursor = db.qr_inventory.find(
        filt, {"_id": 0, "serial_no": 1, "status": 1, "product_type": 1, "sold_at": 1},
    ).sort("serial_no", 1).skip(skip).limit(limit)
    async for d in cursor:
        items.append({
            "serial_no": d.get("serial_no"), "status": d.get("status"),
            "product_type": d.get("product_type"),
            "sold_at": _aware(d["sold_at"]).isoformat() if d.get("sold_at") else None,
        })
    return {"items": items, "total": total}


@router.get("/dealer/assignments")
async def dealer_assignments(skip: int = 0, limit: int = 50, user: dict = Depends(require_dealer)):
    """What a dealer has handed out: each QR/vehicle they activated for a
    customer, with the customer, vehicle, plan, validity and date."""
    vendor_id = user.get("vendor_id")
    vendor = await db.vendors.find_one({"id": vendor_id})
    if not vendor:
        raise HTTPException(404, "Dealer profile not found")
    skip = max(0, int(skip)); limit = max(1, min(100, int(limit)))
    total = await db.vehicles.count_documents({"vendor_id": vendor_id})
    customers = []
    cursor = db.vehicles.find({"vendor_id": vendor_id}, {"photo_base64": 0}).sort("created_at", -1).skip(skip).limit(limit)
    async for v in cursor:
        st = plan_state(v)
        owner = await db.users.find_one({"id": v["owner_id"]}, {"_id": 0, "phone": 1, "name": 1})
        qrdoc = await db.qr_inventory.find_one({"qr_id": v.get("qr_id")}, {"_id": 0, "serial_no": 1})
        customers.append({
            "vehicle_id": v["id"], "number_plate": v.get("number_plate"),
            "vehicle_type": v.get("vehicle_type"), "make_model": v.get("make_model"), "color": v.get("color"),
            "serial_no": (qrdoc or {}).get("serial_no"),
            "customer_name": (owner or {}).get("name"), "mobile": (owner or {}).get("phone"),
            "plan_name": v.get("plan_name"), "plan_status": st["status"],
            "plan_validity_days": v.get("plan_validity_days"),
            "plan_activated_at": _aware(v.get("plan_activated_at")).isoformat() if v.get("plan_activated_at") else None,
            "days_left": st["days_left"], "expires_at": st["expires_at"],
            "assigned_at": _aware(v.get("created_at")).isoformat() if v.get("created_at") else None})
    # Tag stickers and safety services this distributor sold (newest first).
    others = []
    async for g in db.tags.find({"vendor_id": vendor_id}).sort("created_at", -1).limit(100):
        st = plan_state(g)
        owner = await db.users.find_one({"id": g["owner_id"]}, {"_id": 0, "phone": 1, "name": 1})
        others.append({
            "kind": "tag", "tag_id": g["id"], "title": g.get("name"), "tag_type": g.get("tag_type"),
            "customer_name": (owner or {}).get("name"), "mobile": (owner or {}).get("phone"),
            "plan_name": g.get("plan_name"), "plan_status": st["status"], "days_left": st["days_left"],
            "expires_at": st["expires_at"],
            "assigned_at": _aware(g.get("created_at")).isoformat() if g.get("created_at") else None})
    async for a in db.assign_requests.find({"vendor_id": vendor_id, "kind": "service", "used": True}).sort("used_at", -1).limit(100):
        owner = await db.users.find_one({"id": a.get("customer_id")}, {"_id": 0, "phone": 1, "name": 1})
        exp = _aware(a.get("service_expires_at"))
        left = max(0, math.ceil((exp - now_utc()).total_seconds() / 86400)) if exp else 0
        others.append({
            "kind": "service", "title": a.get("plan_name"), "services": a.get("services") or [],
            "customer_name": (owner or {}).get("name") or a.get("customer_name"), "mobile": (owner or {}).get("phone") or a.get("mobile"),
            "plan_name": a.get("plan_name"), "plan_status": "active" if left > 0 else "expired", "days_left": left,
            "expires_at": exp.isoformat() if exp else None,
            "assigned_at": _aware(a.get("used_at")).isoformat() if a.get("used_at") else None})
    return {"customers": customers, "customers_total": total, "others": others}
