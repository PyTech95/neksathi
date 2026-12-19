"""Common Alert Engine — the ONE place every safety event fans out from.

Before this, theft (devices.py), SOS (safety.py) and overspeed (family.py) each
had their own copy of "find the family circle, push to the owner, push to the
family, SMS the phones". They drifted apart and bugs crept into one but not the
others (e.g. "family gets the siren but no notification"). This module holds that
logic once, so every event behaves the same:

  owner push  →  family push (siren / primary)  →  family visible push
             →  phone fallback (WhatsApp + SMS)  →  email (caller's own channel)

and every event is recorded uniformly in `alert_events` (one row per event) and
`alert_deliveries` (one row per recipient per channel) for the admin timeline and
for retry. The actual push/SMS senders are module-level names so tests can patch
`alert_engine.send_push` / `alert_engine.send_sms` in one place.

The engine does NOT decide the wording or the push `type` — each caller passes the
exact payloads its native app expects (so the Android side's contract is
unchanged). The engine only decides WHO is notified and records WHAT happened.
"""
from datetime import timedelta
from typing import Optional

from app.db import db
from app.utils import _aware, new_id, now_utc
from app.services.fcm import send_push
from app.services.notify import notify_whatsapp, send_sms

# A recipient counts as "online" if we have heard from their phone within this
# many minutes (heartbeat, a location ping, or a push-token refresh). Offline
# recipients get the SMS fallback + an in-app replay queued for when they return.
PRESENCE_ONLINE_MIN = 4


# --------------------------------------------------------------- recipients
async def family_user_ids(user_id: str) -> list[str]:
    """Every OTHER user in this user's family circle (the app accounts that
    should be alerted). Empty if they are not in a family."""
    fam = await db.family_members.find_one({"user_id": user_id})
    if not fam:
        return []
    ids: list[str] = []
    async for m in db.family_members.find({"family_id": fam["family_id"]}):
        uid = m.get("user_id")
        if uid and uid != user_id:
            ids.append(uid)
    return ids


async def family_contacts(user_id: str) -> list[dict]:
    """{name, phone, user_id} for every OTHER circle member — the phone comes
    from the circle entry, else from the member's account (members who joined by
    invite code have no phone on the circle entry)."""
    fam = await db.family_members.find_one({"user_id": user_id})
    if not fam:
        return []
    out: list[dict] = []
    need: dict[str, dict] = {}
    async for m in db.family_members.find({"family_id": fam["family_id"]}):
        uid = m.get("user_id")
        if uid == user_id:
            continue
        entry = {"name": m.get("name") or "Family", "phone": m.get("phone"), "user_id": uid}
        out.append(entry)
        if uid and not entry["phone"]:
            need[uid] = entry
    if need:
        async for u in db.users.find({"id": {"$in": list(need)}}, {"phone": 1, "id": 1}):
            if u.get("phone") and u.get("id") in need:
                need[u["id"]]["phone"] = u["phone"]
    return out


# ------------------------------------------------------------------ records
async def record_event(event_id: Optional[str], user_id: str, kind: str,
                       extra: Optional[dict] = None) -> None:
    """Write ONE unified `alert_events` row. Idempotent on event_id so a retried
    intake never creates a duplicate."""
    if not event_id:
        return
    if await db.alert_events.find_one({"id": event_id}, {"_id": 1}):
        return
    doc = {"id": event_id, "user_id": user_id, "kind": kind,
           "status": "pending", "created_at": now_utc()}
    doc.update(extra or {})
    try:
        await db.alert_events.insert_one(doc)
    except Exception:
        pass


# ------------------------------------------------------------------ presence
async def touch_presence(user_id: str, src: str = "app") -> None:
    """Mark a user's phone as alive right now. Called from the heartbeat, a
    location ping and push-token refresh — anything that proves the app is up."""
    if not user_id:
        return
    try:
        await db.users.update_one(
            {"id": user_id},
            {"$set": {"last_seen_at": now_utc(), "last_seen_src": src, "offline_alerted": False}})
    except Exception:
        pass


async def is_online(user_id: str, minutes: int = PRESENCE_ONLINE_MIN) -> bool:
    """True if we heard from this user's phone within `minutes`. Unknown/never
    seen → treated as OFFLINE (so they still get the SMS fallback)."""
    u = await db.users.find_one({"id": user_id}, {"last_seen_at": 1})
    ts = (u or {}).get("last_seen_at")
    if not ts:
        return False
    try:
        return _aware(ts) >= _aware(now_utc()) - timedelta(minutes=minutes)
    except Exception:
        return False


async def enqueue_offline(user_id: str, event_id: Optional[str], payload: dict) -> None:
    """Keep an alert so the recipient still sees it IN-APP when they next come
    online (push may have been dropped while the phone was off/offline)."""
    if not user_id:
        return
    try:
        await db.offline_queue.insert_one({
            "id": new_id(), "recipient_id": user_id, "event_id": event_id,
            "payload": payload, "created_at": now_utc()})
    except Exception:
        pass


async def drain_offline(user_id: str, limit: int = 50) -> list[dict]:
    """Return and remove the alerts queued for this user while they were offline.
    Called by the heartbeat when the phone comes back, so the app can show them."""
    out: list[dict] = []
    try:
        async for row in db.offline_queue.find({"recipient_id": user_id}).sort("created_at", 1).limit(limit):
            out.append({k: v for k, v in row.items() if k != "_id"})
        if out:
            await db.offline_queue.delete_many({"id": {"$in": [r["id"] for r in out]}})
    except Exception:
        pass
    return out


async def _delivery(event_id: Optional[str], recipient: str, channel: str,
                    status: str, error=None) -> None:
    if not event_id:
        return
    row = {"id": new_id(), "event_id": event_id, "recipient_id": recipient,
           "channel": channel, "status": status or "mock", "ts": now_utc()}
    if error:
        row["error"] = str(error)[:300]
    try:
        await db.alert_deliveries.insert_one(row)
    except Exception:
        pass


# ------------------------------------------------------------------ dispatch
async def dispatch_alert(
    *,
    user_id: str,
    kind: str,
    event_id: Optional[str] = None,
    owner_push: Optional[dict] = None,
    owner_idem: Optional[str] = None,
    family_push: Optional[dict] = None,
    family_idem: Optional[str] = None,
    data_only_family: bool = True,
    family_visible_push: Optional[dict] = None,
    family_visible_idem: Optional[str] = None,
    family_user_ids_override: Optional[list[str]] = None,
    sms_text: Optional[str] = None,
    contacts_override: Optional[list[dict]] = None,
    include_owner_phone: bool = False,
    sms_only_offline: bool = True,
    record_extra: Optional[dict] = None,
) -> dict:
    """Fan one safety event out to the owner and the family circle.

    Every argument except user_id/kind is optional, so each caller sends only the
    channels that event uses while the recipient resolution, phone fallback and
    audit records stay identical across events.
    """
    fam_ids = (family_user_ids_override
               if family_user_ids_override is not None
               else await family_user_ids(user_id))
    await record_event(event_id, user_id, kind, record_extra)

    # Which family phones are offline right now → they get the SMS fallback and an
    # in-app replay queued; online phones get just the push (saves SMS cost).
    offline_ids = set()
    for uid in fam_ids:
        if not await is_online(uid):
            offline_ids.add(uid)

    result = {"owner_push": 0, "family_push": 0, "family_visible": 0,
              "whatsapp": 0, "sms": 0, "offline": len(offline_ids),
              "family_ids": list(fam_ids)}

    # 1) Owner, on their own phone (safety events are not gated on prefs).
    if owner_push:
        try:
            await send_push(recipients=[user_id], data=owner_push,
                            idempotency_key=owner_idem or event_id)
            await _delivery(event_id, user_id, "push", "sent")
            result["owner_push"] = 1
        except Exception as e:
            await _delivery(event_id, user_id, "push", "failed", e)

    # 2) Family — primary push (a silent siren data-push, or the SOS screen).
    if family_push and fam_ids:
        try:
            await send_push(recipients=fam_ids, data=family_push,
                            idempotency_key=(family_idem or (("fam-" + event_id) if event_id else None)),
                            data_only=data_only_family)
            result["family_push"] = len(fam_ids)
        except Exception:
            pass

    # 3) Family — a VISIBLE notification too (so it shows even when the siren
    #    pushes the app to the foreground, where FCM won't auto-display one).
    if family_visible_push and fam_ids:
        try:
            await send_push(recipients=fam_ids, data=family_visible_push,
                            idempotency_key=(family_visible_idem or (("famn-" + event_id) if event_id else None)))
            for uid in fam_ids:
                await _delivery(event_id, uid, "push", "sent")
            result["family_visible"] = len(fam_ids)
        except Exception:
            pass

    # In-app replay for offline family members: when their phone comes back and
    # pings /me/heartbeat, drain_offline() hands these back so the app can show
    # the alert even if the push was dropped while the phone was off.
    replay = family_visible_push or family_push
    if replay and offline_ids:
        for uid in offline_ids:
            await enqueue_offline(uid, event_id, replay)

    # 4) Phone fallback — WhatsApp + SMS to the circle's numbers (and the owner's
    #    own number if asked). SMS only really goes out once an MSG91 alert flow
    #    id is set; until then it is logged as "mock"/"off" and nothing is lost.
    if sms_text:
        contacts = contacts_override if contacts_override is not None else await family_contacts(user_id)
        # By default SMS only the members who are OFFLINE (online ones already got
        # the push). An explicit contacts_override (e.g. SOS chosen recipients) is
        # always messaged. A contact with no app account is always messaged.
        if sms_only_offline and contacts_override is None:
            contacts = [c for c in contacts
                        if (not c.get("user_id")) or c.get("user_id") in offline_ids]
        phones = {c.get("phone") for c in contacts if c.get("phone")}
        if include_owner_phone:
            ou = await db.users.find_one({"id": user_id}, {"phone": 1})
            if ou and ou.get("phone"):
                phones.add(ou["phone"])
        for p in phones:
            try:
                wa = await notify_whatsapp(p, sms_text, meta={"kind": kind, "user_id": user_id})
                if (wa or {}).get("status") == "sent":
                    result["whatsapp"] += 1
            except Exception:
                pass
            try:
                sm = await send_sms(p, sms_text, meta={"kind": kind, "user_id": user_id})
                st = (sm or {}).get("status")
                await _delivery(event_id, p, "sms", st or "mock")
                if st == "sent":
                    result["sms"] += 1
            except Exception as e:
                await _delivery(event_id, p, "sms", "failed", e)

    return result
