"""One mobile number, one account.

A customer's number reaches the database in several spellings: the OTP login
stores "+919812345678" with phone_norm "919812345678"; a distributor sale used
to store the bare "9812345678" with no phone_norm. Looked up by the exact
text, the two never matched, so a customer who bought from a distributor and
then logged in got a second, empty account (and an app user who bought from a
distributor did not see the new sticker).

`find_user_by_phone` finds the account whatever the spelling.
`merge_phone_duplicates` repairs the pairs that already exist: at login, the
things of a second phone-only account of the same number move to the account
being used.
"""
from __future__ import annotations

from typing import Optional

from app.config import log
from app.db import db
from app.security import canon_phone, is_placeholder_email
from app.utils import now_utc

DEFAULT_NAMES = ("", "Nek Sathi User", "Customer")
# (collection, the field that says whose it is)
MOVES = (("vehicles", "owner_id"), ("tags", "owner_id"), ("user_services", "user_id"), ("documents", "user_id"),
         ("qr_orders", "user_id"), ("service_orders", "user_id"), ("recharges", "user_id"), ("alerts", "user_id"),
         ("assign_requests", "customer_id"), ("qr_inventory", "assigned_to_user_id"))


def phone_forms(raw) -> tuple:
    """(canonical number, every spelling it may be stored in)."""
    norm = canon_phone(raw)
    if not norm:
        return "", []
    last10 = norm[-10:]
    forms = {str(raw or "").strip(), norm, "+" + norm, last10, "0" + last10, "+91" + last10} - {""}
    return norm, sorted(forms)


async def find_user_by_phone(raw, dbh=None) -> Optional[dict]:
    """The account of this mobile number: a verified one first. (`dbh`: the
    caller's database handle, so a caller and this module always use the same one.)"""
    db = dbh if dbh is not None else globals()["db"]
    norm, forms = phone_forms(raw)
    if not norm:
        return None
    live = {"merged_into": {"$exists": False}}
    return (await db.users.find_one({"phone_norm": norm, "phone_verified": True, **live})
            or await db.users.find_one({"phone_norm": norm, **live})
            or await db.users.find_one({"phone": {"$in": forms}, **live}))


def _phone_only(u: dict) -> bool:
    """An account that is nothing but a mobile number (no password, no real
    email, not staff): the kind a distributor sale or an OTP login makes."""
    if u.get("is_admin") or u.get("is_dealer") or u.get("is_org") or u.get("password_hash"):
        return False
    return not u.get("email") or is_placeholder_email(u.get("email"))


async def merge_phone_duplicates(user: dict, dbh=None) -> int:
    """Move the stickers, plans, papers and orders of any other phone-only
    account of the same number to `user`. Returns how many records moved.
    An account that is in a family circle, has a password or a real email is
    left alone (a person may have set it up on purpose)."""
    db = dbh if dbh is not None else globals()["db"]
    norm, forms = phone_forms(user.get("phone_norm") or user.get("phone"))
    if not norm:
        return 0
    moved = 0
    q = {"id": {"$ne": user["id"]}, "merged_into": {"$exists": False},
         "$or": [{"phone_norm": norm}, {"phone": {"$in": forms}}]}
    async for other in db.users.find(q):
        if not _phone_only(other) or await db.family_members.find_one({"user_id": other["id"]}):
            continue
        for coll, key in MOVES:
            r = await db[coll].update_many({key: other["id"]}, {"$set": {key: user["id"]}})
            moved += r.modified_count
        if (user.get("name") or "") in DEFAULT_NAMES and (other.get("name") or "") not in DEFAULT_NAMES:
            await db.users.update_one({"id": user["id"]}, {"$set": {"name": other["name"]}})
            user["name"] = other["name"]
        await db.users.update_one({"id": other["id"]}, {
            "$set": {"merged_into": user["id"], "merged_at": now_utc(), "phone_verified": False},
            "$unset": {"phone_norm": ""}})
        log.info("merged the phone-only account %s into %s (%s records)", other["id"], user["id"], moved)
    return moved
