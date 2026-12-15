"""Admin -> Notification settings: which messages go out, to whom and where
(the app, WhatsApp), the WhatsApp gateway they go through, a test message and
the last messages sent. Super Admin only (the path is in no other right)."""
from __future__ import annotations

import os
from typing import Dict, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db import db
from app.security import require_admin
from app.services import comms, notify_rules
from app.utils import now_utc

router = APIRouter()

# field on the saved gateway record -> the setting the sender reads
_WA_FIELDS = {"msg91_authkey": "MSG91_AUTHKEY", "msg91_whatsapp_number": "MSG91_WHATSAPP_NUMBER",
              "msg91_whatsapp_template": "MSG91_WHATSAPP_TEMPLATE", "msg91_whatsapp_namespace": "MSG91_WHATSAPP_NAMESPACE",
              "msg91_whatsapp_lang": "MSG91_WHATSAPP_LANG"}


class RuleIn(BaseModel):
    app: Optional[bool] = None
    whatsapp: Optional[bool] = None
    email: Optional[bool] = None


class RulesIn(BaseModel):
    rules: Dict[str, RuleIn] = Field(default_factory=dict)


class WhatsAppIn(BaseModel):
    authkey: Optional[str] = Field(default=None, max_length=120)        # empty = keep the saved key
    number: Optional[str] = Field(default=None, max_length=20)          # the WhatsApp Business number, digits with country code
    template: Optional[str] = Field(default=None, max_length=120)       # approved template whose body is one variable: {{1}}
    namespace: Optional[str] = Field(default=None, max_length=120)
    lang: Optional[str] = Field(default=None, max_length=10)


class TestIn(BaseModel):
    phone: str = Field(min_length=10, max_length=20)


def _mask(v: Optional[str]) -> Optional[str]:
    if not v:
        return None
    return v[:4] + "•" * max(0, len(v) - 8) + v[-4:] if len(v) > 8 else "•" * len(v)


async def _gateway() -> dict:
    doc = await db.system_config.find_one({"id": "telco"}) or {}
    get = lambda f: doc.get(f) or os.environ.get(_WA_FIELDS[f]) or None      # noqa: E731
    return {"authkey_set": bool(get("msg91_authkey")), "authkey": _mask(get("msg91_authkey")),
            "number": get("msg91_whatsapp_number"), "template": get("msg91_whatsapp_template"),
            "namespace": get("msg91_whatsapp_namespace"), "lang": get("msg91_whatsapp_lang") or "en",
            "live": comms.whatsapp_live()}


@router.get("/admin/notify-rules")
async def notify_rules_get(_: dict = Depends(require_admin)):
    return {**(await notify_rules.admin_view()), "gateway": await _gateway()}


@router.put("/admin/notify-rules")
async def notify_rules_put(body: RulesIn, admin: dict = Depends(require_admin)):
    new = {k: {f: v for f, v in r.model_dump().items() if v is not None} for k, r in body.rules.items()}
    unknown = [k for k in new if k not in notify_rules.BY_KEY]
    if unknown:
        raise HTTPException(422, f"Unknown message: {unknown[0]}")
    return {**(await notify_rules.save(new, admin)), "gateway": await _gateway()}


@router.put("/admin/notify-rules/whatsapp")
async def notify_rules_whatsapp(body: WhatsAppIn, admin: dict = Depends(require_admin)):
    """Save the WhatsApp gateway (MSG91). An empty box keeps what is saved. The
    other gateway settings (OTP, SMS) are not touched."""
    given = {"msg91_authkey": body.authkey, "msg91_whatsapp_number": "".join(ch for ch in (body.number or "") if ch.isdigit()),
             "msg91_whatsapp_template": body.template, "msg91_whatsapp_namespace": body.namespace, "msg91_whatsapp_lang": body.lang}
    upd = {f: v.strip() for f, v in given.items() if isinstance(v, str) and v.strip()}
    if upd.get("msg91_whatsapp_number") and len(upd["msg91_whatsapp_number"]) < 10:
        raise HTTPException(422, "Write the WhatsApp number with the country code, for example 919876543210.")
    if upd:
        await db.system_config.update_one({"id": "telco"}, {"$set": {**upd, "updated_at": now_utc(), "updated_by": admin["id"]},
                                                           "$setOnInsert": {"id": "telco", "provider": "msg91", "sms_enabled": False}}, upsert=True)
        for f, v in upd.items():
            os.environ[_WA_FIELDS[f]] = v          # the sender uses it at once, without a restart
    return await _gateway()


@router.post("/admin/notify-rules/test")
async def notify_rules_test(body: TestIn, admin: dict = Depends(require_admin)):
    """One WhatsApp message to a number the admin types, to see that the gateway works."""
    digits = "".join(ch for ch in body.phone if ch.isdigit())
    if len(digits) < 10:
        raise HTTPException(422, "Write a 10-digit mobile number.")
    from app.services.notify import notify_whatsapp
    res = await notify_whatsapp(digits, f'Nek Sathi: this is a test message sent by {admin.get("name") or "the admin"}.',
                                meta={"by": "rules", "event": "test"})
    return {"status": res.get("status"), "live": comms.whatsapp_live()}


@router.get("/admin/notify-rules/log")
async def notify_rules_log(limit: int = 30, _: dict = Depends(require_admin)):
    """The last WhatsApp messages handed to the gateway (or kept back in demo mode)."""
    out = []
    async for n in db.notifications.find({"channel": "whatsapp"}).sort("created_at", -1).limit(max(1, min(100, limit))):
        to = "".join(ch for ch in str(n.get("to") or "") if ch.isdigit())
        e = notify_rules.BY_KEY.get((n.get("meta") or {}).get("event")) or notify_rules.event_of_whatsapp(n.get("meta"))
        out.append({"id": n.get("id"), "to": ("•" * max(0, len(to) - 4)) + to[-4:], "text": (n.get("text") or "")[:160],
                    "status": n.get("status"), "event": (e or {}).get("name") or ((n.get("meta") or {}).get("event") or ""),
                    "at": n.get("created_at")})
    return {"items": out, "live": comms.whatsapp_live()}
