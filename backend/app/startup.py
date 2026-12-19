"""Startup / shutdown lifecycle: index creation, migrations and seeds.

The bodies are the pre-refactor @app.on_event("startup"/"shutdown") handlers,
moved here verbatim and registered against the app in app/__init__.py.
"""
from __future__ import annotations

import asyncio
import os

from app.config import log
from app.db import client, db
from app.security import canon_phone, hash_password
from app.utils import new_id, now_utc
from app.services.background import (
    _digest_scheduler, _sos_escalation_scanner, _checkin_nudge_scanner, _safe_timer_scanner,
    _subscription_reminder_scanner, _offline_watch_scanner,
)


async def _shipment_sync_scanner() -> None:
    """Every 30 minutes, ask the courier partner about parcels still on the way.
    Tracking normally arrives by webhook; this catches an update that was missed."""
    await asyncio.sleep(90)
    while True:
        try:
            from app.routers.shipping import sync_active_shipments
            await sync_active_shipments()
        except Exception as e:      # never let the loop die
            log.warning("shipment sync failed: %s", e)
        await asyncio.sleep(1800)


async def _seed_blackspots() -> None:
    """Seed a handful of demo blackspots so the family map is not empty out of the box."""
    # Only on a brand-new database, and only once: after the admin removes the
    # sample zones they must not come back at the next restart.
    done = await db.app_settings.find_one({"_id": "seed"}) or {}
    if done.get("blackspots"):
        return
    await db.app_settings.update_one({"_id": "seed"}, {"$set": {"blackspots": True}}, upsert=True)
    if await db.blackspots.count_documents({}) > 0:
        return
    seed = [
        {"name": "NH-48 Sector 44 curve", "kind": "accident", "severity": "high",  "lat": 28.4595, "lng": 77.0266, "radius_m": 400, "notes": "Sharp turn, 12 fatal accidents last year."},
        {"name": "IIT flyover ramp",      "kind": "accident", "severity": "medium","lat": 28.5433, "lng": 77.1930, "radius_m": 300, "notes": "Poor lighting at night."},
        {"name": "Yamuna riverfront",     "kind": "flood",    "severity": "medium","lat": 28.6060, "lng": 77.2340, "radius_m": 800, "notes": "Waterlogging during monsoons."},
        {"name": "Old Delhi market lane", "kind": "crime",    "severity": "high",  "lat": 28.6562, "lng": 77.2410, "radius_m": 250, "notes": "Repeated phone-snatching reports."},
    ]
    for row in seed:
        row["id"] = new_id()
        row["created_at"] = now_utc()
        await db.blackspots.insert_one(dict(row))


async def _migrate_legacy_safe_zones() -> int:
    """Backfill legacy personal safe zones into the new membership model.

    Old docs have only ``user_id`` (no owner_id / zone_type / join_code) and no
    zone_members row, so without this they'd disappear from the owner's list and
    never evaluate. Idempotent: keyed on a missing ``owner_id``. Returns how many
    zones were migrated."""
    import secrets as _secrets
    migrated = 0
    async for z in db.safe_zones.find({"owner_id": {"$exists": False}}):
        oid = z.get("user_id")
        if not oid:
            continue
        patch = {"owner_id": oid}
        if not z.get("zone_type"):
            patch["zone_type"] = "home"
        if not z.get("join_code"):
            patch["join_code"] = _secrets.token_hex(3).upper()
        await db.safe_zones.update_one({"id": z["id"]}, {"$set": patch})
        # Ensure the owner is a member (carry forward their old inside-state).
        if not await db.zone_members.find_one({"zone_id": z["id"], "user_id": oid}):
            owner = await db.users.find_one({"id": oid}, {"name": 1})
            await db.zone_members.insert_one({
                "id": new_id(), "zone_id": z["id"], "user_id": oid,
                "name": (owner or {}).get("name", "You"),
                "last_inside": z.get("last_inside"), "joined_at": z.get("created_at") or now_utc()})
        migrated += 1
    return migrated


async def on_startup():
    # Restore admin-saved telco (MSG91) credentials into the process env so live
    # OTP/SMS/WhatsApp keep working after a restart without re-entering them.
    try:
        from app.routers.admin.telco import _MSG91_ENV
        tc = await db.system_config.find_one({"id": "telco"})
        if tc:
            for field, env_key in _MSG91_ENV.items():
                val = tc.get(field)
                if isinstance(val, str) and val.strip() and not os.environ.get(env_key):
                    os.environ[env_key] = val.strip()
    except Exception:
        pass
    # Email is unique only when present: OTP users may have no email, and many
    # such docs must coexist (a plain unique index would reject the 2nd one).
    # A pre-existing non-partial "email_1" index has DIFFERENT options, so a
    # bare create_index() raises IndexOptionsConflict — which must NEVER abort
    # startup (that would take the whole API, and the website, down). Try the
    # partial index; on conflict, replace the old one; on any failure, log and
    # carry on so the server still starts.
    try:
        await db.users.create_index("email", unique=True,
                                    partialFilterExpression={"email": {"$type": "string"}})
    except Exception as _e:
        log.warning("email index (partial) create failed, trying to replace old one: %s", _e)
        try:
            await db.users.drop_index("email_1")
            await db.users.create_index("email", unique=True,
                                        partialFilterExpression={"email": {"$type": "string"}})
            log.info("replaced email_1 with a partial-unique email index")
        except Exception as _e2:
            log.warning("could not replace email index; leaving existing one in place: %s", _e2)
    await db.vehicles.create_index("owner_id")
    await db.vehicles.create_index("qr_id", unique=True)
    await db.contacts.create_index("vehicle_id")
    await db.locations.create_index([("vehicle_id", 1), ("recorded_at", -1)])
    await db.alerts.create_index([("vehicle_id", 1), ("created_at", -1)])
    await db.sos_videos.create_index([("vehicle_id", 1), ("created_at", -1)])
    await db.sos_videos.create_index([("user_id", 1), ("created_at", -1)])
    # Share Tap / Digital Card
    await db.cards.create_index("owner_id")
    await db.cards.create_index("qr_id", unique=True)
    await db.card_inquiries.create_index([("card_id", 1), ("created_at", -1)])
    await db.card_inquiries.create_index([("owner_id", 1), ("is_read", 1)])
    # Family location trail: fast per-member day queries + auto-delete after 7 days
    # (keep a rolling week — on day 8 the oldest day drops off the server by itself).
    # Guarded: an index failure here must NEVER abort startup (that would take the
    # whole API — and OTP/login — down), so log and carry on like the email index.
    _TRAIL_TTL_S = 7 * 24 * 3600
    try:
        await db.location_history.create_index([("user_id", 1), ("recorded_at", 1)])
        await db.location_history.create_index("recorded_at", expireAfterSeconds=_TRAIL_TTL_S)
    except Exception as _e:
        # Index already exists with a different TTL (e.g. the old 8-day value):
        # create_index raises IndexOptionsConflict, so update it in place via collMod.
        log.warning("location_history TTL create conflicted, updating in place: %s", _e)
        try:
            await db.command({
                "collMod": "location_history",
                "index": {"keyPattern": {"recorded_at": 1}, "expireAfterSeconds": _TRAIL_TTL_S},
            })
        except Exception as _e2:
            log.warning("location_history TTL collMod failed (continuing): %s", _e2)
    await db.sos_chunks.create_index([("upload_id", 1), ("index", 1)], unique=True)
    await db.sos_uploads.create_index("user_id")
    await db.password_resets.create_index("token", unique=True)
    await db.password_resets.create_index("expires_at", expireAfterSeconds=0)
    await db.plans.create_index("code", unique=True)
    await db.subscriptions.create_index([("user_id", 1), ("status", 1)])
    await db.subscriptions.create_index("stripe_session_id", unique=True, sparse=True)
    await db.support_tickets.create_index([("user_id", 1), ("created_at", -1)])
    await db.contact_enquiries.create_index([("created_at", -1)])
    await db.faqs.create_index("question", unique=True)
    # Super-admin dashboard: presence heartbeat + fast counts (best-effort, so an
    # index options conflict never aborts startup).
    try:
        await db.qr_orders.create_index("shipment.awb", sparse=True)
        await db.users.create_index("last_seen")
        await db.users.create_index("created_at")
        await db.user_activity.create_index([("user_id", 1), ("day", 1)], unique=True)
        await db.user_activity.create_index("day")
        await db.user_activity.create_index("first_at")
        await db.sos_events.create_index([("created_at", -1)])
        await db.sos_events.create_index([("user_id", 1), ("created_at", -1)])
        await db.qr_orders.create_index("status")
        await db.qr_orders.create_index("paid_at")
        await db.qr_inventory.create_index("status")
        await db.alerts.create_index([("type", 1), ("created_at", -1)])
        await db.incidents.create_index("resolved")
        await db.intruder_events.create_index([("created_at", -1)])
        await db.intruder_events.create_index([("user_id", 1), ("created_at", -1)])
        await db.notifications.create_index([("status", 1), ("created_at", -1)])
        await db.webrtc_calls.create_index([("status", 1), ("created_at", -1)])
        # Family hot path. These collections were UNINDEXED and full-scanned on
        # every Family page load — and _my_family() runs family_members.find_one(
        # {user_id}) on all 7 of the page's endpoint calls — so the page got slow
        # (10–20 s) as the data grew. Also used by the SOS/theft fan-out and every
        # location ping, so these help far beyond the Family screen.
        await db.family_members.create_index("family_id")
        await db.family_members.create_index("user_id")
        await db.user_locations.create_index("user_id")
        await db.check_ins.create_index([("member_user_id", 1), ("created_at", -1)])
        await db.check_ins.create_index([("guardian_id", 1), ("created_at", -1)])
        await db.geofence_events.create_index([("user_id", 1), ("created_at", -1)])
        # Common Alert Engine (P1): unified event + per-channel delivery records.
        await db.alert_events.create_index([("user_id", 1), ("created_at", -1)])
        await db.alert_events.create_index([("kind", 1), ("created_at", -1)])
        await db.alert_events.create_index("status")
        await db.alert_deliveries.create_index([("event_id", 1)])
    except Exception:
        pass
    await db.invites.create_index("token", unique=True)
    await db.invites.create_index("expires_at", expireAfterSeconds=0)
    await db.vehicle_shares.create_index([("shared_with_user_id", 1), ("status", 1)])
    await db.vehicle_shares.create_index([("vehicle_id", 1)])
    await db.qr_inventory.create_index("serial_no", unique=True)
    await db.qr_inventory.create_index("box_no")
    await db.qr_inventory.create_index("code")
    await db.qr_boxes.create_index("box_no", unique=True)
    await db.qr_boxes.create_index([("status", 1), ("seq", -1)])
    await db.qr_print_jobs.create_index("job_no", unique=True)
    # requests of customers who scanned a distributor's stickers and wait for a yes or a no
    await db.activation_requests.create_index("id", unique=True)
    await db.activation_requests.create_index([("vendor_id", 1), ("status", 1), ("created_at", -1)])
    await db.activation_requests.create_index([("user_id", 1), ("created_at", -1)])
    # kept answers of "nearby police stations", looked up by place
    await db.police_cache.create_index([("lat", 1), ("lng", 1)])
    await db.hospital_cache.create_index([("lat", 1), ("lng", 1)])
    await db.police_cache.create_index("key")
    await db.hospital_cache.create_index("key")
    await db.qr_inventory.create_index("item_id", sparse=True)
    await db.qr_inventory.create_index("hold_request_id", sparse=True)
    await db.qr_inventory.create_index("seq", unique=True)
    await db.qr_inventory.create_index([("status", 1), ("batch_id", 1)])
    # commerce (QR orders, tags, recharges, tag-plan catalogue)
    await db.qr_orders.create_index([("user_id", 1), ("created_at", -1)])
    await db.qr_orders.create_index("provider_order_id")
    await db.qr_orders.create_index([("status", 1), ("created_at", -1)])
    await db.qr_orders.create_index("sticker_code", sparse=True)
    await db.recharges.create_index("provider_order_id")
    await db.tags.create_index("qr_id", unique=True)
    await db.tags.create_index("owner_id")
    await db.tag_plans.create_index([("tag_type", 1), ("price_cents", 1)])
    # Fast lookup for mobile-OTP login / account matching by canonical number.
    await db.users.create_index("phone_norm", sparse=True)
    await db.phone_verify_otps.create_index("phone", unique=True)
    await db.phone_verify_otps.create_index("expires_at", expireAfterSeconds=0)
    await db.email_verify_otps.create_index("email", unique=True)
    await db.email_verify_otps.create_index("expires_at", expireAfterSeconds=0)
    # Short-lived proof that a phone was verified during sign-up (consumed by
    # /auth/register). Auto-expires so stale proofs never linger.
    try:
        await db.signup_verified_phones.create_index("phone", unique=True)
        await db.signup_verified_phones.create_index("expires_at", expireAfterSeconds=0)
    except Exception as _e:
        log.warning("signup_verified_phones index create failed (continuing): %s", _e)

    # Backfill: give every legacy user a canonical phone_norm so mobile-OTP login
    # reconnects them to this same account regardless of how the number was typed.
    # phone_verified defaults to False (they can verify in profile); users who
    # later log in via OTP get auto-verified in /auth/otp/verify.
    async for u in db.users.find({"phone_norm": {"$exists": False}}, {"id": 1, "phone": 1}):
        await db.users.update_one(
            {"id": u["id"]},
            {"$set": {"phone_norm": canon_phone(u.get("phone")), "phone_verified": False}},
        )

    # Backfill: older tag/card alerts were inserted without ``user_id``, which
    # makes them invisible in /api/alerts. Populate user_id from the tag/card
    # owner in a one-shot pass at startup (idempotent).
    orphan_tags = db.alerts.find({"user_id": None, "tag_id": {"$ne": None}}, {"id": 1, "tag_id": 1})
    async for a in orphan_tags:
        t = await db.tags.find_one({"id": a["tag_id"]}, {"owner_id": 1})
        if t and t.get("owner_id"):
            await db.alerts.update_one({"id": a["id"]}, {"$set": {"user_id": t["owner_id"]}})
    orphan_cards = db.alerts.find({"user_id": None, "card_id": {"$ne": None}}, {"id": 1, "card_id": 1})
    async for a in orphan_cards:
        c = await db.cards.find_one({"id": a["card_id"]}, {"owner_id": 1})
        if c and c.get("owner_id"):
            await db.alerts.update_one({"id": a["id"]}, {"$set": {"user_id": c["owner_id"]}})

    # Safe Zones overhaul: migrate legacy personal zones into the new membership
    # model (idempotent — see _migrate_legacy_safe_zones).
    try:
        await db.safe_zones.create_index("owner_id")
        await db.zone_members.create_index([("user_id", 1)])
        await db.zone_members.create_index([("zone_id", 1)])
        await db.zone_members.create_index([("zone_id", 1), ("user_id", 1)], unique=True)
    except Exception as _e:
        log.warning("safe-zone index create failed (continuing): %s", _e)
    try:
        await _migrate_legacy_safe_zones()
    except Exception as _e:
        log.warning("legacy safe-zone migration failed (continuing): %s", _e)

    # Seed default FAQs (idempotent)
    default_faqs = [
        {"question": "Nek Sathi sticker kya hai?", "answer": "Har vehicle par ek unique QR sticker lagta hai. Koi bhi is QR ko scan karke Emergency ya Wrong Parking alert bhej sakta hai — bina aapke phone number reveal kiye.", "category": "basics", "order": 1},
        {"question": "Kaise kaam karta hai emergency alert?", "answer": "Kisi ne QR scan kiya → 'EMERGENCY' button dabaya → aapke aur family ke phone par WhatsApp/SMS deep-link chala jayega jisme vehicle number aur location details hongi.", "category": "basics", "order": 2},
        {"question": "Kya mera phone number scanner ko dikhega?", "answer": "Nahi. Public scan page par sirf vehicle info aur pehla naam hi dikhta hai. Number kabhi expose nahi hota.", "category": "privacy", "order": 3},
        {"question": "Kitne family contacts add kar sakta hoon?", "answer": "Har vehicle ke liye maximum 4 emergency contacts add kar sakte hain. Har contact ke liye alag toggles hote hain (emergency, wrong parking, speed alert).", "category": "features", "order": 4},
        {"question": "Family Pro me kya extra milta hai?", "answer": "Family Pro me 5 vehicles, live family tracking, speed alerts, SOS video recording, priority nearby help — sab kuch ₹499/year me.", "category": "plans", "order": 5},
        {"question": "Payment safe hai?", "answer": "Sabhi payments Stripe ke through hote hain (PCI-DSS compliant). Aapke card details hamare server par kabhi store nahi hote.", "category": "plans", "order": 6},
        {"question": "Refund policy kya hai?", "answer": "First 7 days ke andar full refund. Uske baad pro-rated basis par unused months ka refund. Details Refund Policy page par.", "category": "plans", "order": 7},
        {"question": "Sticker kaise milega?", "answer": "Registration ke baad app se aap khud printable QR download kar sakte hain, ya premium plan me hum ready-made weatherproof sticker ghar bhej dete hain.", "category": "basics", "order": 8},
    ]
    for f in default_faqs:
        await db.faqs.update_one(
            {"question": f["question"]},
            {"$setOnInsert": {"id": new_id(), "active": True, "created_at": now_utc(), **f}},
            upsert=True,
        )

    # Seed default plans (idempotent)
    default_plans = [
        {
            "code": "basic",
            "name": "Basic",
            "description": "1 vehicle · Emergency + Wrong Parking alerts · WhatsApp/SMS deep-links",
            "price_cents": 9900,
            "currency": "INR",
            "interval": "year",
            "validity_days": 365,
            "vehicle_limit": 1,
            "features": [
                "1 vehicle",
                "Emergency & Wrong Parking scans",
                "WhatsApp / SMS alerts",
                "Basic activity log",
            ],
            "active": True,
        },
        {
            "code": "family_pro",
            "name": "Family Pro",
            "description": "Up to 5 vehicles · All Basic + Family tracking + Speed alerts + SOS video",
            "price_cents": 49900,
            "currency": "INR",
            "interval": "year",
            "vehicle_limit": 5,
            "features": [
                "Up to 5 vehicles",
                "Everything in Basic",
                "Family live tracking",
                "Speed limit alerts",
                "SOS video recording",
                "Priority nearby help",
            ],
            "active": True,
        },
    ]
    for p in default_plans:
        await db.plans.update_one(
            {"code": p["code"]},
            {"$setOnInsert": {"id": new_id(), "created_at": now_utc(), **p}},
            upsert=True,
        )
    # Nek Sathi uses YEARLY plans only — migrate any legacy monthly plans.
    await db.plans.update_many({"interval": {"$ne": "year"}}, {"$set": {"interval": "year"}})
    await db.users.create_index("referral_code", unique=True, sparse=True)
    await db.users.create_index("referred_by")
    await db.token_ledger.create_index([("user_id", 1), ("created_at", -1)])
    # Wallets and the money ledger. `idem_key` is unique so a payment that is
    # confirmed twice (app + webhook) can only be credited once.
    try:
        await db.admin_audit.create_index([("created_at", -1)])
        await db.admin_logins.create_index([("created_at", -1)])
        await db.print_tickets.create_index("expires_at", expireAfterSeconds=3600)
        await db.login_tickets.create_index("expires_at", expireAfterSeconds=3600)
        await db.dealer_sales.create_index("idem", unique=True)
        await db.dealer_sales.create_index("vendor_id")
        await db.blog_posts.create_index("slug", unique=True)
        await db.blog_posts.create_index([("status", 1), ("published_at", -1)])
        await db.intruder_shares.create_index("token", unique=True)
        await db.intruder_shares.create_index([("event_id", 1), ("created_at", -1)])
        await db.wallet_ledger.create_index([("wallet_id", 1), ("created_at", -1)])
        await db.wallet_ledger.create_index("idem_key", unique=True, sparse=True)
        await db.wallet_ledger.create_index("reverses", sparse=True)
        await db.withdrawals.create_index([("status", 1), ("created_at", -1)])
        await db.withdrawals.create_index("vendor_id")
        await db.wallet_recharges.create_index("provider_order_id")
        await db.assign_requests.create_index("provider_order_id", sparse=True)
        await db.vendors.create_index("parent_vendor_id", sparse=True)
        await db.qr_inventory.create_index([("sold_vendor_id", 1), ("status", 1)])
    except Exception as e:  # never block startup on an index
        log.warning("wallet indexes: %s", e)

    await _migrate_money()

    # Seed default per-type TAG plans (idempotent) so the Tag buy-flow and the
    # admin Tag-plan screen have sensible starting prices. Admin can edit/add.
    default_tag_plans = [
        {"tag_type": "person",  "name": "Person Safety",   "price_cents": 14900, "validity_days": 365,
         "features": ["Masked emergency call", "Blood group & medical notes", "Live location on scan"]},
        {"tag_type": "kid",     "name": "School Kid",       "price_cents": 14900, "validity_days": 365,
         "features": ["Guardian masked call", "Kid-needs-help SOS", "School & class info", "Live location"]},
        {"tag_type": "patient", "name": "Patient Care",     "price_cents": 14900, "validity_days": 365,
         "features": ["Caretaker masked call", "Medical notes & allergies", "Emergency SOS"]},
        {"tag_type": "staff",   "name": "Staff ID",         "price_cents": 9900,  "validity_days": 365,
         "features": ["Company masked call", "Verify identity on scan"]},
        {"tag_type": "pet",     "name": "Pet Tag",          "price_cents": 9900,  "validity_days": 365,
         "features": ["Owner masked call", "Found-pet alert", "Live location"]},
        {"tag_type": "bag",     "name": "Bag Tag",          "price_cents": 7900,  "validity_days": 365,
         "features": ["Found-bag alert", "Reward note", "Owner masked call"]},
        {"tag_type": "luggage", "name": "Luggage Tag",      "price_cents": 7900,  "validity_days": 365,
         "features": ["Found-luggage alert", "Reward note", "Owner masked call"]},
        {"tag_type": "keys",    "name": "Keys Tag",         "price_cents": 4900,  "validity_days": 365,
         "features": ["Found-keys alert", "Owner masked call"]},
        {"tag_type": "phone",   "name": "Phone Tag",        "price_cents": 4900,  "validity_days": 365,
         "features": ["Found-device alert", "Owner masked call"]},
        {"tag_type": "laptop",  "name": "Laptop Tag",       "price_cents": 4900,  "validity_days": 365,
         "features": ["Found-device alert", "Owner masked call"]},
        {"tag_type": "door",    "name": "Smart Doorbell",   "price_cents": 9900,  "validity_days": 365,
         "features": ["Doorbell alert to phone", "Voice note from visitor"]},
        {"tag_type": "other",   "name": "General Tag",      "price_cents": 4900,  "validity_days": 365,
         "features": ["Found alert", "Owner masked call"]},
    ]
    for tp in default_tag_plans:
        await db.tag_plans.update_one(
            {"tag_type": tp["tag_type"], "name": tp["name"]},
            {"$setOnInsert": {"id": new_id(), "currency": "INR", "active": True,
                              "popular": False, "created_at": now_utc(), **tp}},
            upsert=True,
        )

    # Seed default admin (idempotent)
    admin_email = os.environ.get("ADMIN_EMAIL", "admin@safeqr.com")
    admin_password = os.environ.get("ADMIN_PASSWORD", "admin1234")
    existing = await db.users.find_one({"email": admin_email})
    if not existing:
        await db.users.insert_one({
            "id": new_id(),
            "email": admin_email,
            "name": "Nek Sathi Admin",
            "phone": "+910000000000",
            "password_hash": hash_password(admin_password),
            "is_admin": True,
            "suspended": False,
            "created_at": now_utc(),
        })
        log.info("Seeded admin user %s", admin_email)
    else:
        # Ensure existing admin has flag set (idempotent lift)
        if not existing.get("is_admin"):
            await db.users.update_one({"email": admin_email}, {"$set": {"is_admin": True}})
            log.info("Promoted existing user %s to admin", admin_email)

    # The built-in default password is public knowledge: whoever still uses it
    # must set their own at the next login.
    try:
        from app.security import verify_password as _vp
        adm = await db.users.find_one({"email": admin_email})
        if adm and _vp("admin1234", adm.get("password_hash") or "") and not adm.get("must_change_password"):
            await db.users.update_one({"id": adm["id"]}, {"$set": {"must_change_password": True}})
            log.warning("Admin %s still uses the default password: a change is required at next login", admin_email)
        # "Change it at next login" does not help when the next person to log in is
        # a stranger who knows the built-in password. If other admins exist, this
        # account is a leftover: switch it off (an admin can switch it on again in
        # Admin > Team, or set ADMIN_PASSWORD). The only admin of a new install is
        # left alone, so the first login still works.
        if adm and _vp("admin1234", adm.get("password_hash") or "") and not adm.get("suspended"):
            others = await db.users.count_documents({"is_admin": True, "id": {"$ne": adm["id"]}, "suspended": {"$ne": True}})
            if others:
                await db.users.update_one({"id": adm["id"]}, {"$set": {"suspended": True, "suspended_reason": "built-in default password"}})
                log.warning("Admin %s still had the built-in default password while other admins exist: the account is switched off", admin_email)
    except Exception as e:
        log.warning("default password check: %s", e)

    # Seed a non-admin demo user (idempotent) for easy login without OTP
    demo_email = os.environ.get("DEMO_EMAIL", "demo@neksathi.app")
    demo_password = os.environ.get("DEMO_PASSWORD", "demo1234")
    if not await db.users.find_one({"email": demo_email}):
        await db.users.insert_one({
            "id": new_id(),
            "email": demo_email,
            "name": "Demo User",
            "phone": "+910000000001",
            "password_hash": hash_password(demo_password),
            "is_admin": False,
            "suspended": False,
            "created_at": now_utc(),
        })
        log.info("Seeded demo user %s", demo_email)
    await _seed_blackspots()
    asyncio.create_task(_digest_scheduler())
    asyncio.create_task(_sos_escalation_scanner())
    asyncio.create_task(_checkin_nudge_scanner())
    asyncio.create_task(_safe_timer_scanner())
    asyncio.create_task(_subscription_reminder_scanner())
    asyncio.create_task(_shipment_sync_scanner())
    asyncio.create_task(_offline_watch_scanner())
    log.info("Nek Sathi indexes ensured")


async def on_shutdown():
    client.close()


async def _migrate_money() -> None:
    """One-time, safe to run on every start.

    1. Old "Nek Coins" balances become rupees in the wallet (10 coins = Rs 1),
       one ledger entry per user, so nobody loses value. Tokens are then zero.
    2. Every customer gets a `source`: referral, dealer or direct.
    """
    from app.services import wallet as W
    try:
        async for u in db.users.find({"tokens": {"$gt": 0}}):
            tokens = int(u.get("tokens") or 0)
            paise = tokens * 10                      # 10 tokens = Rs 1 = 100 paise
            await W.credit("customer", u["id"], paise, "token_conversion",
                           note=f"{tokens} earlier reward points converted to rupees", ref={"tokens": tokens},
                           idem_key=f"tok:{u['id']}")
            await db.users.update_one({"id": u["id"]}, {"$set": {
                "tokens": 0, "tokens_converted": tokens, "tokens_converted_at": now_utc()}})
        async for u in db.users.find({"source": {"$exists": False}, "is_admin": {"$ne": True},
                                      "is_dealer": {"$ne": True}}, {"id": 1, "referred_by": 1}):
            src: dict = {"source": "direct"}
            if u.get("referred_by"):
                src = {"source": "referral"}
            else:
                v = await db.vehicles.find_one({"owner_id": u["id"], "assigned_by": "vendor"}, sort=[("created_at", 1)])
                if v and not await db.qr_orders.find_one({"user_id": u["id"], "paid": True}):
                    src = {"source": "dealer", "source_vendor_id": v.get("vendor_id")}
            await db.users.update_one({"id": u["id"]}, {"$set": src})
    except Exception as e:  # never block startup
        log.warning("money migration: %s", e)
