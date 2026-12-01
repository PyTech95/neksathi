"""Payment gateways behind one small interface.

Two gateways are supported: Razorpay (existing) and Cashfree. Exactly one is
ACTIVE for new payments; an order always stays with the gateway it was created
on, so switching the active gateway never affects orders already in progress
or paid.

Cashfree follows the official Payment Gateway API (version header below):
  * the server creates the order and receives a `payment_session_id`;
  * the browser opens checkout with that session id (the secret never leaves
    the server);
  * the server then asks Cashfree for the order status and only `PAID` counts;
  * webhooks are verified with HMAC-SHA256 of timestamp + raw body.
Docs: https://www.cashfree.com/docs/api-reference/payments/latest/orders/create-order
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
from typing import Optional, Tuple

from app.db import db
from app.utils import new_id

CASHFREE_API_VERSION = "2026-01-01"
CASHFREE_BASE = {"sandbox": "https://sandbox.cashfree.com/pg", "production": "https://api.cashfree.com/pg"}


def mask_secret(v: Optional[str]) -> Optional[str]:
    """What the admin sees after saving a secret: never the secret itself."""
    v = (v or "").strip()
    return ("••••" + v[-4:]) if len(v) >= 8 else ("••••" if v else None)


async def _settings(key: str) -> dict:
    return (await db.app_settings.find_one({"_id": key})) or {}


async def cashfree_cfg() -> dict:
    """Cashfree keys. Values set on the server (environment) take priority over
    the ones saved from the admin panel."""
    s = await _settings("cashfree")
    env_app, env_secret = os.environ.get("CASHFREE_APP_ID", "").strip(), os.environ.get("CASHFREE_SECRET_KEY", "").strip()
    app_id = env_app or (s.get("app_id") or "").strip()
    secret = env_secret or (s.get("secret_key") or "").strip()
    env = (os.environ.get("CASHFREE_ENV") or s.get("env") or "sandbox").strip().lower()
    env = "production" if env in ("production", "prod", "live") else "sandbox"
    enabled = bool(s.get("enabled", True))
    ready = bool(app_id and secret and enabled)
    return {"app_id": app_id, "secret_key": secret, "env": env, "enabled": enabled, "ready": ready,
            "from_server": bool(env_app and env_secret),
            "status": ("LIVE" if env == "production" else "TEST / sandbox") if ready else "Not configured"}


async def active_provider() -> str:
    """The gateway used for NEW payments: "razorpay" (default) or "cashfree"."""
    s = await _settings("payments")
    return "cashfree" if s.get("active") == "cashfree" else "razorpay"


async def set_active_provider(provider: str) -> str:
    provider = "cashfree" if provider == "cashfree" else "razorpay"
    await db.app_settings.update_one({"_id": "payments"}, {"$set": {"active": provider}}, upsert=True)
    return provider


# ---------------------------------------------------------------- Cashfree HTTP
async def _cf_request(method: str, path: str, json: Optional[dict] = None, idem: Optional[str] = None) -> Tuple[int, dict]:
    """One call to the Cashfree API. Tests replace this function."""
    import httpx
    cfg = await cashfree_cfg()
    headers = {"x-api-version": CASHFREE_API_VERSION, "x-client-id": cfg["app_id"],
               "x-client-secret": cfg["secret_key"], "Content-Type": "application/json", "Accept": "application/json"}
    if idem:
        headers["x-idempotency-key"] = idem
    async with httpx.AsyncClient(timeout=20) as client:
        r = await client.request(method, CASHFREE_BASE[cfg["env"]] + path, json=json, headers=headers)
    try:
        body = r.json()
    except Exception:
        body = {}
    return r.status_code, body if isinstance(body, dict) else {"items": body}


def _phone10(p: Optional[str]) -> str:
    d = "".join(ch for ch in (p or "") if ch.isdigit())
    return d[-10:] if len(d) >= 10 else ""


async def cashfree_create_order(amount_paise: int, customer: dict, return_url: Optional[str] = None,
                                notify_url: Optional[str] = None) -> dict:
    """Create a Cashfree order. Returns our gateway order id and the
    `payment_session_id` the browser needs to open checkout."""
    cfg = await cashfree_cfg()
    order_id = "ns_" + new_id().replace("-", "")[:28]          # 3-45 chars: letters, digits, _ and -
    phone = _phone10(customer.get("phone"))
    if not phone:
        raise ValueError("A 10-digit mobile number is needed to pay online.")
    cust_id = "".join(ch for ch in str(customer.get("id") or "") if ch.isalnum())[:50] or ("c" + phone)
    body: dict = {
        "order_id": order_id,
        "order_amount": round(int(amount_paise) / 100, 2),
        "order_currency": "INR",
        "customer_details": {"customer_id": cust_id, "customer_phone": phone},
    }
    name = (customer.get("name") or "").strip()
    if len(name) >= 3:
        body["customer_details"]["customer_name"] = name[:100]
    meta = {}
    if return_url:
        meta["return_url"] = (return_url + ("&" if "?" in return_url else "?") + f"order_id={order_id}")[:250]
    if notify_url and notify_url.startswith("https://"):
        meta["notify_url"] = notify_url[:250]
    if meta:
        body["order_meta"] = meta
    status, data = await _cf_request("POST", "/orders", json=body, idem=order_id)
    if status >= 300 or not data.get("payment_session_id"):
        raise RuntimeError(data.get("message") or f"Cashfree order failed (HTTP {status})")
    return {"provider": "cashfree", "order_id": order_id, "dry_run": False, "key_id": None,
            "payment_session_id": data["payment_session_id"], "cf_mode": cfg["env"],
            "cf_order_id": data.get("cf_order_id")}


async def cashfree_order_state(order_id: str, expect_paise: Optional[int] = None) -> Tuple[str, Optional[str]]:
    """Ask Cashfree whether an order is paid.
    Returns ("paid" | "pending" | "failed", payment_id). Only `PAID` with the
    expected amount counts as paid; a "success" from the browser is never used."""
    status, data = await _cf_request("GET", f"/orders/{order_id}")
    if status >= 300:
        return "failed", None
    st = (data.get("order_status") or "").upper()
    if st == "PAID":
        if expect_paise is not None and round(float(data.get("order_amount") or 0) * 100) != int(expect_paise):
            return "failed", None
        pid = None
        try:        # best effort: the id of the successful payment, for our records
            ps, pdata = await _cf_request("GET", f"/orders/{order_id}/payments")
            for p in (pdata.get("items") or []) if ps < 300 else []:
                if (p.get("payment_status") or "").upper() == "SUCCESS":
                    pid = str(p.get("cf_payment_id"))
                    break
        except Exception:
            pid = None
        return "paid", pid or str(data.get("cf_order_id") or order_id)
    if st == "ACTIVE":
        return "pending", None          # not paid yet (still open, or the customer closed checkout)
    return "failed", None               # EXPIRED / TERMINATED / anything else


def cashfree_webhook_ok(raw_body: bytes, timestamp: str, signature: str, secret: str) -> bool:
    """Verify a Cashfree webhook: Base64(HMAC-SHA256(timestamp + raw body, secret)).
    The body must be the exact bytes received (never re-serialised)."""
    if not (secret and timestamp and signature):
        return False
    for sep in (b"", b"."):             # the docs show both forms; accept either
        mac = hmac.new(secret.encode(), timestamp.encode() + sep + raw_body, hashlib.sha256).digest()
        if hmac.compare_digest(base64.b64encode(mac).decode(), signature.strip()):
            return True
    return False
