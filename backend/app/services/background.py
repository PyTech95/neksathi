from __future__ import annotations

from datetime import timedelta, timezone
import asyncio
import os
from typing import Optional
from app.services import comms
from app.services.email import send_email
from app.config import log
from app.db import db
from app.security import is_placeholder_email
from app.services.fcm import send_push
from app.services.geo import _ist_now
from app.services.notify import notify_whatsapp, send_sms
from app.utils import _aware, new_id, now_utc


SOS_ESCALATION_MIN = 3


async def _guardian_of(user_id: str) -> Optional[dict]:
    fm = await db.family_members.find_one({"user_id": user_id})
    if not fm:
        return None
    fam = await db.families.find_one({"id": fm["family_id"]})
    if not fam or not fam.get("guardian_id") or fam["guardian_id"] == user_id:
        return None
    return await db.users.find_one({"id": fam["guardian_id"]})


async def _family_of(user_id: str) -> Optional[dict]:
    fm = await db.family_members.find_one({"user_id": user_id})
    if not fm:
        return None
    return await db.families.find_one({"id": fm["family_id"]})


async def _escalate_sos(sos: dict):
    owner = await db.users.find_one({"id": sos["user_id"]})
    who = (owner or {}).get("name") or "A Nek Sathi user"
    loc = ""
    if sos.get("latitude") is not None:
        loc = f" Location: https://maps.google.com/?q={sos['latitude']},{sos['longitude']}."
    body = (f"🆘 UNANSWERED SOS from {who}! They raised an SOS {SOS_ESCALATION_MIN} minutes ago "
            f"and it's still not handled.{loc} Please respond now.")
    guardian = await _guardian_of(sos["user_id"])
    targets = []
    if guardian and guardian.get("phone"):
        targets.append(guardian["phone"])
    else:
        async for c in db.emergency_contacts.find({"user_id": sos["user_id"]}).sort([("is_primary", -1)]).limit(1):
            if c.get("phone"):
                targets.append(c["phone"])
    for phone in targets:
        try:
            await notify_whatsapp(phone, body, meta={"kind": "sos_escalation", "user_id": sos["user_id"]})
        except Exception:
            pass
        try:
            await send_sms(phone, body, meta={"kind": "sos_escalation", "user_id": sos["user_id"]})
        except Exception:
            pass
    # Ring the guardian/primary contact with a spoken SOS message (Vobiz).
    if targets and comms.vobiz_live():
        token = new_id()
        await db.sos_call_sessions.insert_one({"token": token, "sos_id": sos["id"],
                                               "message": f"Urgent. {who} raised an S O S on Nek Sathi and has not responded. Please check on them immediately.",
                                               "created_at": now_utc()})
        base = (os.environ.get("PUBLIC_APP_URL") or "").rstrip("/")
        try:
            await comms.vobiz_place_call(comms.e164(targets[0]), f"{base}/api/vobiz/sos-answer?token={token}")
        except Exception as _e:
            log.warning("sos escalation call failed: %s", _e)
    if guardian:
        try:
            await send_push(recipients=[guardian["id"]], data={"title": "🆘 Unanswered SOS", "message": body, "action_url": "/safety"}, idempotency_key=new_id())
        except Exception:
            pass


async def _sos_escalation_scanner():
    """Every 30s, escalate SOS events still unacknowledged after the owner's
    family-chosen delay (default 3 min). Each SOS escalates once. A 60-min floor
    prevents ancient/historical events from escalating on restart."""
    while True:
        try:
            now = now_utc()
            floor = now - timedelta(minutes=60)
            # Don't escalate to an outside contact once a family member has
            # responded ("help_coming") or the SOS is resolved/safe/false-alarm.
            async for sos in db.sos_events.find({"acknowledged": {"$ne": True}, "escalated": {"$ne": True},
                                                 "created_at": {"$gt": floor},
                                                 "status": {"$nin": ["help_coming", "safe", "resolved", "false_alarm"]}}):
                fam = await _family_of(sos["user_id"])
                mins = int((fam or {}).get("sos_escalation_min", SOS_ESCALATION_MIN))
                created = sos["created_at"]
                if created.tzinfo is None:
                    created = created.replace(tzinfo=timezone.utc)
                if (now - created) < timedelta(minutes=mins):
                    continue
                await db.sos_events.update_one({"id": sos["id"]}, {"$set": {"escalated": True, "escalated_at": now_utc()}})
                await _escalate_sos(sos)
        except Exception as e:
            log.warning("sos escalation scanner: %s", e)
        await asyncio.sleep(30)


async def _build_family_digest(fam: dict) -> dict:
    since = now_utc() - timedelta(days=7)
    member_ids = [m["user_id"] async for m in db.family_members.find({"family_id": fam["id"]})]
    q = {"user_id": {"$in": member_ids}, "created_at": {"$gte": since}}
    visits = await db.geofence_events.count_documents({**q, "type": "enter"})
    sos = await db.sos_events.count_documents(q)
    low_batt = await db.activity_reports.count_documents({**q, "type": "battery", "battery": {"$lte": 20}})
    top = {}
    async for e in db.geofence_events.find({**q, "type": "enter"}):
        k = e.get("zone_name", "a place")
        top[k] = top.get(k, 0) + 1
    top_places = [{"name": k, "count": v} for k, v in sorted(top.items(), key=lambda x: -x[1])[:3]]
    speeding = {"count": 0, "top_kmh": 0, "top_name": ""}
    try:
        from app.routers.extras import speed_week
        rows = await speed_week(member_ids)
        speeding["count"] = sum(r["count"] for r in rows)
        fastest = max(rows, key=lambda r: r["top_kmh"], default=None)
        if fastest and fastest["top_kmh"]:
            speeding.update({"top_kmh": fastest["top_kmh"], "top_name": fastest["name"]})
    except Exception:
        pass
    return {"family_name": fam["name"], "period_days": 7, "members": len(member_ids),
            "place_visits": visits, "sos_events": sos, "low_battery": low_batt, "top_places": top_places,
            "speeding": speeding}


def _digest_text(d: dict) -> str:
    lines = [f"📅 Nek Sathi weekly safety recap — {d['family_name']} (last 7 days):",
             f"• Place visits: {d['place_visits']}",
             f"• SOS alerts: {d['sos_events']}",
             f"• Low-battery moments: {d['low_battery']}"]
    sp = d.get("speeding") or {}
    lines.append(f"• Over-speed alerts: {sp.get('count', 0)}"
                 + (f" (fastest {sp['top_kmh']} km/h, {sp['top_name']})" if sp.get("top_kmh") else ""))
    if d["top_places"]:
        lines.append("Most visited: " + ", ".join(f"{p['name']} ({p['count']})" for p in d["top_places"]))
    lines.append("Stay safe with Nek Sathi 💜")
    return "\n".join(lines)


def _digest_html(d: dict) -> str:
    rows = "".join(f"<tr><td style='padding:6px 14px 6px 0'>{lbl}</td><td style='font-weight:700'>{val}</td></tr>"
                   for lbl, val in [("📍 Place visits", d["place_visits"]), ("🚨 SOS alerts", d["sos_events"]),
                                    ("🔋 Low-battery moments", d["low_battery"]),
                                    ("⚡ Over-speed alerts", (d.get("speeding") or {}).get("count", 0))])
    top = ""
    if d["top_places"]:
        top = "<p style='color:#555'>Most visited: " + ", ".join(f"{p['name']} ({p['count']})" for p in d["top_places"]) + "</p>"
    return (f"<div style='font-family:sans-serif;max-width:480px'>"
            f"<h2>📅 Weekly safety recap</h2>"
            f"<p><b>{d['family_name']}</b> · last 7 days</p>"
            f"<table style='font-size:15px'>{rows}</table>{top}"
            f"<p style='color:#7c3aed'>Stay safe with Nek Sathi 💜</p></div>")


async def _send_family_digest(fam: dict) -> dict:
    d = await _build_family_digest(fam)
    body = _digest_text(d)
    html = _digest_html(d)
    sent, emailed = 0, 0
    async for m in db.family_members.find({"family_id": fam["id"]}):
        u = await db.users.find_one({"id": m["user_id"]})
        if not u:
            continue
        if u.get("phone"):
            try:
                await notify_whatsapp(u["phone"], body, meta={"kind": "digest", "family_id": fam["id"]})
                sent += 1
            except Exception:
                pass
        # Also email real inboxes (skip phone-placeholder addresses) so families
        # without WhatsApp still get the recap.
        email = u.get("email")
        if email and not is_placeholder_email(email):
            try:
                await send_email(email, "📅 Nek Sathi — your weekly safety recap", html)
                emailed += 1
            except Exception:
                pass
    return {"sent": sent, "emailed": emailed, "digest": d}


async def _digest_scheduler():
    """Every 30 min, send each circle its weekly recap on the guardian's chosen
    day + hour (IST), once per ISO week (deduped via db.digest_log)."""
    while True:
        try:
            ist = _ist_now()
            week = ist.strftime("%G-W%V")
            async for fam in db.families.find({}):
                day = int(fam.get("digest_day", 6))
                hour = int(fam.get("digest_hour", 9))
                if ist.weekday() == day and ist.hour >= hour:
                    if not await db.digest_log.find_one({"family_id": fam["id"], "week": week}):
                        await _send_family_digest(fam)
                        await db.digest_log.update_one({"family_id": fam["id"], "week": week},
                                                       {"$set": {"sent_at": now_utc(), "auto": True}}, upsert=True)
        except Exception as e:
            log.warning("digest scheduler: %s", e)
        await asyncio.sleep(1800)


def _renew_bucket(days_left: int) -> Optional[str]:
    """Which renewal-reminder milestone a plan is in, or None (too early).

    Reminders start a week before expiry (7, 3, 1 days left and the expiry day
    itself), then keep nudging every ~3 days after expiry until the owner
    renews — renewal clears `renew_reminded`, which ends the nudges."""
    if days_left >= 0:
        if days_left <= 0:
            return "d0"        # expires today
        if days_left <= 1:
            return "d1"
        if days_left <= 3:
            return "d3"
        if days_left <= 7:
            return "d7"
        return None
    overdue = -days_left        # whole days since expiry (>= 1)
    return f"expired-{(overdue - 1) // 3}"   # a fresh nudge every ~3 days


async def _subscription_reminder_scanner():
    """Remind owners to renew before/at expiry — at ~15, 7 and 1 days left, and on
    expiry. One reminder per milestone (deduped via `renew_reminded` on the item,
    which is cleared when the plan is renewed)."""
    while True:
        try:
            now = now_utc()
            for coll_name, label_key in (("vehicles", "number_plate"), ("tags", "name")):
                coll = db[coll_name]
                async for doc in coll.find({"plan_expires_at": {"$ne": None}}):
                    exp = _aware(doc.get("plan_expires_at"))
                    if not exp:
                        continue
                    days_left = int((exp - now).total_seconds() // 86400)
                    bucket = _renew_bucket(days_left)
                    if not bucket or doc.get("renew_reminded") == bucket:
                        continue
                    await coll.update_one({"id": doc["id"]}, {"$set": {"renew_reminded": bucket}})
                    owner_id = doc.get("owner_id")
                    if not owner_id:
                        continue
                    label = doc.get(label_key) or "your Nek Sathi QR"
                    # Reminder text follows the owner's chosen app language.
                    ow = await db.users.find_one({"id": owner_id})
                    lang = (ow or {}).get("lang") or "en"
                    expired = bucket.startswith("expired")
                    if lang == "hi":
                        if expired:
                            title = "⚠️ Nek Sathi प्लान समाप्त"
                            msg = f"{label} की सुरक्षा समाप्त हो गई है। अलर्ट और कॉल फिर चालू करने के लिए अभी रिचार्ज करें।"
                        elif bucket == "d0":
                            title = "⏳ Nek Sathi प्लान आज समाप्त"
                            msg = f"{label} की सुरक्षा आज समाप्त हो रही है। सुरक्षित रहने के लिए अभी रिचार्ज करें।"
                        else:
                            title = "⏳ Nek Sathi प्लान जल्द समाप्त"
                            msg = f"{label} की सुरक्षा {days_left} दिन में समाप्त होगी। सुरक्षित रहने के लिए रिचार्ज करें।"
                    else:
                        if expired:
                            title = "⚠️ Nek Sathi plan expired"
                            msg = f"Protection for {label} has expired. Renew now to reactivate alerts & calls."
                        elif bucket == "d0":
                            title = "⏳ Nek Sathi plan expiring today"
                            msg = f"Protection for {label} expires today. Renew now to stay protected."
                        else:
                            plural = "s" if days_left != 1 else ""
                            title = "⏳ Nek Sathi plan expiring soon"
                            msg = f"Protection for {label} expires in {days_left} day{plural}. Renew to stay protected."
                    try:
                        await send_push(recipients=[owner_id], data={
                            "type": "plan_reminder", "title": title, "message": msg, "action_url": "/my-plans"},
                            idempotency_key=f"renew-{doc['id']}-{bucket}")
                    except Exception:
                        pass
                    if ow and ow.get("phone"):
                        try:
                            await notify_whatsapp(ow["phone"], f"Nek Sathi: {msg}",
                                                  meta={"kind": "renew_reminder", "item_id": doc["id"]})
                        except Exception:
                            pass
        except Exception as e:
            log.warning("subscription reminder scanner: %s", e)
        # Vehicle papers (insurance, PUC…) that end soon: same six-hourly pass.
        try:
            from app.routers.documents import send_document_reminders
            await send_document_reminders()
        except Exception as e:
            log.warning("document reminder scanner: %s", e)
        await asyncio.sleep(21600)  # every 6 hours


async def _safe_timer_scanner():
    """Every 30 s: safe-trip timers that ended (remind the person, then alert the family)."""
    while True:
        try:
            from app.routers.extras import safe_timer_scan
            await safe_timer_scan()
        except Exception as e:
            log.warning("safe timer scanner: %s", e)
        await asyncio.sleep(30)


async def _checkin_nudge_scanner():
    """Auto-nudge a member who hasn't answered a guardian's check-in within 2
    minutes (once per check-in)."""
    while True:
        try:
            now = now_utc()
            cutoff = now - timedelta(minutes=2)
            floor = now - timedelta(minutes=60)
            async for ci in db.check_ins.find({"status": "pending", "auto_nudged": {"$ne": True},
                                               "created_at": {"$lt": cutoff, "$gt": floor}}):
                await db.check_ins.update_one({"id": ci["id"]}, {"$set": {"auto_nudged": True}})
                await db.nudges.update_many({"member_user_id": ci["member_user_id"], "active": True}, {"$set": {"active": False}})
                nd = {"id": new_id(), "family_id": ci["family_id"], "guardian_id": ci["guardian_id"],
                      "guardian_name": ci.get("guardian_name"), "member_user_id": ci["member_user_id"],
                      "active": True, "auto": True, "created_at": now_utc()}
                await db.nudges.insert_one(dict(nd))
                mu = await db.users.find_one({"id": ci["member_user_id"]})
                msg = f"{ci.get('guardian_name','Your guardian')} is still waiting — please reply to the check-in."
                try:
                    await send_push(recipients=[ci["member_user_id"]], data={"title": "🔔 Please respond", "message": msg, "action_url": "/family"}, idempotency_key=nd["id"])
                except Exception:
                    pass
                if mu and mu.get("phone"):
                    try:
                        await notify_whatsapp(mu["phone"], f"🔔 Nek Sathi: {msg}", meta={"kind": "nudge", "user_id": ci["member_user_id"]})
                    except Exception:
                        pass
        except Exception as e:
            log.warning("checkin nudge scanner: %s", e)
        await asyncio.sleep(30)


OFFLINE_WATCH_MIN = 7  # no heartbeat for this long = phone offline


async def offline_watch_scan():
    """One pass of the A6 offline watch (see _offline_watch_scanner). Separated out
    so it can be unit-tested without the infinite loop."""
    from app.services.alert_engine import dispatch_alert
    now = now_utc()
    cutoff = _aware(now) - timedelta(minutes=OFFLINE_WATCH_MIN)
    floor = _aware(now) - timedelta(hours=6)
    active = set()
    async for ev in db.alert_events.find(
            {"status": {"$in": ["pending", "help_coming"]}, "created_at": {"$gt": floor}},
            {"user_id": 1}):
        if ev.get("user_id"):
            active.add(ev["user_id"])
    fired = 0
    for uid in active:
        u = await db.users.find_one({"id": uid},
                                    {"last_seen_at": 1, "offline_alerted": 1, "name": 1})
        ls = (u or {}).get("last_seen_at")
        if not u or not ls or u.get("offline_alerted"):
            continue
        if _aware(ls) >= cutoff:
            continue  # still beating
        loc = await db.user_locations.find_one({"user_id": uid})
        locq = (f"{loc['latitude']},{loc['longitude']}"
                if loc and loc.get("latitude") is not None else "")
        who = u.get("name") or "A family member"
        eid = new_id()
        try:
            await dispatch_alert(
                user_id=uid, kind="offline", event_id=eid,
                family_push={
                    "type": "theft", "title": f"📴 {who}'s phone is offline",
                    "message": f"{who}'s phone went offline during an alert. Tap for the last location.",
                    "location": locq, "action_url": "/family"},
                data_only_family=False,
                sms_text=(f"📴 Nek Sathi: {who}'s phone went offline during an alert."
                          + (f" Last location: https://maps.google.com/?q={locq}" if locq else "")),
                record_extra={"status": "info",
                              "latitude": (loc or {}).get("latitude"),
                              "longitude": (loc or {}).get("longitude")},
            )
            await db.users.update_one({"id": uid}, {"$set": {"offline_alerted": True}})
            fired += 1
        except Exception as _e:
            log.warning("offline alert for %s: %s", uid, _e)
    return fired


async def _offline_watch_scanner():
    """A6 — when a user who has an ACTIVE safety event (a pending/help_coming SOS,
    crash or theft) stops sending heartbeats, their phone has likely gone offline
    (switched off, dead battery, no signal). Alert the family once with the last
    known location. Gated on an active event so a normal app-close never fires it;
    re-armed when the phone comes back (touch_presence clears offline_alerted)."""
    while True:
        try:
            await offline_watch_scan()
        except Exception as e:
            log.warning("offline watch scanner: %s", e)
        await asyncio.sleep(60)
