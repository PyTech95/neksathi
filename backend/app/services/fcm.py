from __future__ import annotations

import asyncio
import logging
import os
from datetime import timedelta
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from app.db import db
from app.security import current_user, one_login_only

router = APIRouter()

# Android notification channel for visible (non-call) alerts. Must match the id
# the app creates in frontend/src/lib/push.js — a channel the app has not
# created falls back to Android's silent default channel.
ALERT_CHANNEL_ID = "nek_alerts_v2"


_fcm_ready = False


_fcm_app = None


_fcm_log = logging.getLogger("safeqr.fcm")


def _fcm_init():
    global _fcm_ready, _fcm_app
    if _fcm_ready:
        return _fcm_app
    _fcm_ready = True
    try:
        import firebase_admin
        from firebase_admin import credentials as _creds
        path = os.environ.get("FCM_CREDENTIALS_FILE", "").strip()
        if not path or not os.path.exists(path):
            _fcm_log.warning("FCM_CREDENTIALS_FILE missing; FCM push disabled")
            return None
        _fcm_app = firebase_admin.get_app() if firebase_admin._apps else firebase_admin.initialize_app(_creds.Certificate(path))
    except Exception as e:
        _fcm_log.warning("FCM init failed: %s", e)
        _fcm_app = None
    return _fcm_app


async def fcm_send_to_user(owner_id, title, body, data=None, data_only=False, collapse_key=None, ttl_seconds=None):
    if _fcm_init() is None:
        return
    try:
        u = await db.users.find_one({"id": owner_id}, {"fcm_tokens": 1})
    except Exception:
        return
    tokens = list((u or {}).get("fcm_tokens") or [])
    if not tokens:
        return
    # collapse_key: FCM keeps only the LATEST queued message per key for an offline
    # phone, so duplicate pings of one event don't stack up. ttl: a message older
    # than this is DROPPED by FCM instead of delivered late — this is what stops a
    # reconnecting phone from getting an hour-old backlog of alerts all at once.
    _ttl = timedelta(seconds=ttl_seconds) if ttl_seconds else None
    def _send():
        from firebase_admin import messaging
        payload = {k: str(v) for k, v in (data or {}).items()}
        if data_only:
            # DATA-ONLY, high priority: wakes our FirebaseMessagingService
            # (onMessageReceived) even when the app is backgrounded / the phone is
            # locked — required so the native full-screen incoming-call UI fires.
            # A `notification` block would instead be shown by the system tray and
            # our service would never run.
            msg = messaging.MulticastMessage(
                tokens=tokens,
                data=payload,
                android=messaging.AndroidConfig(priority="high", collapse_key=collapse_key, ttl=_ttl),
            )
        else:
            # Heads-up, lock-screen-visible alert with sound (WhatsApp-style). The
            # app creates the "nek_alerts_v2" channel (high importance, public,
            # system default sound) on start; tapping opens the app at
            # data.action_url. ("nek_alerts" v1 was accidentally created silent on
            # the phones — see frontend/src/lib/push.js — hence the new id.)
            # Per-zone / per-tag ringtone: route to a channel whose sound is that
            # preset (channels are created natively on start). Falls back to the
            # default alert channel + the system sound.
            # A sound the owner picked from their phone: its own channel, on the owner's phone only.
            from app.services.alert_sound import channel_for
            _chan, _sound = channel_for(data or {}, owner_id, ALERT_CHANNEL_ID)
            msg = messaging.MulticastMessage(
                tokens=tokens,
                notification=messaging.Notification(title=title, body=body),
                data=payload,
                android=messaging.AndroidConfig(
                    priority="high", collapse_key=collapse_key, ttl=_ttl,
                    notification=messaging.AndroidNotification(
                        sound=_sound, channel_id=_chan, visibility="public",
                        priority="max", default_vibrate_timings=True),
                ),
            )
        resp = messaging.send_each_for_multicast(msg)
        dead = []
        for i, r in enumerate(resp.responses):
            if not r.success:
                es = str(getattr(r, "exception", "")).lower()
                if "not-registered" in es or "not registered" in es or "invalid-registration" in es or "invalid-argument" in es:
                    dead.append(tokens[i])
        return dead
    try:
        dead = await asyncio.to_thread(_send)
        if dead:
            await db.users.update_one({"id": owner_id}, {"$pull": {"fcm_tokens": {"$in": dead}}})
    except Exception as e:
        _fcm_log.warning("FCM send failed: %s", e)


async def send_push(recipients, data, idempotency_key=None, data_only=False, collapse_key=None, ttl_seconds=3600):
    # FCM-backed push (shadows Emergent relay) for incidents, SOS, family, calls.
    # Pass data_only=True for incoming calls so the native service shows the
    # full-screen call UI over the lock screen (see fcm_send_to_user).
    #
    # ttl_seconds default 3600 (1h): safety alerts older than this are dropped by
    # FCM rather than delivered late — no hour-old backlog ringing on reconnect.
    # Short-lived pushes (calls) pass a smaller ttl_seconds at the call site.
    # collapse_key is auto-derived from the event id so an offline phone gets one
    # message per event, not a stack of duplicates.
    if not recipients:
        return
    # Admin -> Notification settings: the event this message belongs to may have "App"
    # unticked, and may have "WhatsApp" ticked (then its WhatsApp copy goes out here).
    try:
        from app.services import notify_rules
        if not data_only:
            await notify_rules.whatsapp_for_push(recipients, data)
            # Email copy for events whose "Email" is ticked (to verified emails only).
            await notify_rules.email_for_push(recipients, data)
        if not await notify_rules.allow_push(data):
            return
    except Exception:
        pass
    title = str(data.get("title") or "Nek Sathi")
    body = str(data.get("message") or "")
    if collapse_key is None:
        collapse_key = (data.get("sos_id") or data.get("incident_id") or data.get("call_id")
                        or data.get("event_id") or data.get("type") or None)
        if collapse_key is not None:
            collapse_key = str(collapse_key)
    if data_only:
        payload = {k: str(v) for k, v in (data or {}).items() if v is not None}
    else:
        payload = {k: str(v) for k, v in (data or {}).items() if k not in ("title", "message") and v is not None}
    for rid in recipients:
        try:
            await fcm_send_to_user(rid, title, body, payload, data_only=data_only,
                                   collapse_key=collapse_key, ttl_seconds=ttl_seconds)
        except Exception as e:
            _fcm_log.warning("send_push->fcm failed: %s", e)


class PushTokenIn(BaseModel):
    token: str
    platform: str = "android"


@router.post("/me/push-token")
async def register_fcm_token(payload: PushTokenIn, user: dict = Depends(current_user)):
    tok = (payload.token or "").strip()
    if not tok:
        raise HTTPException(status_code=400, detail="token required")
    # A phone's messages go to the account that is signed in on it now: the token
    # leaves any other account it was kept on (someone else used this phone before).
    await db.users.update_many({"id": {"$ne": user["id"]}, "fcm_tokens": tok}, {"$pull": {"fcm_tokens": tok}})
    if one_login_only(user) and user.get("session_id"):
        # One sign-in at a time: the phone that is signed in now is the only one
        # that gets this account's calls and alerts. The phone signed out by this
        # sign-in stops getting them.
        await db.users.update_one({"id": user["id"]}, {"$set": {"fcm_tokens": [tok]}})
    else:
        await db.users.update_one({"id": user["id"]}, {"$addToSet": {"fcm_tokens": tok}})
    try:  # registering a token means the phone is alive now (presence)
        from app.services.alert_engine import touch_presence
        await touch_presence(user["id"], "push_token")
    except Exception:
        pass
    return {"status": "ok"}
