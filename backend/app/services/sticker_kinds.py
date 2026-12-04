"""What a sticker is for.

Two things live here:

1. The kinds an admin can choose for a print job (Car, Keys, Wallet ...). The
   built-in ones are below; an admin can add more with the "+" button, and those
   are kept in ``app_settings`` (``_id: "sticker_kinds"``).

2. The words printed on the red band of a TAG sticker. Every tag sticker used to
   carry the same words ("IF FOUND, PLEASE RETURN", or no tag words at all on a
   stock sticker), so a key sticker and a bag sticker looked the same. Now the
   band carries the tag's own name: "Key Safety QR", "Bag Safety QR",
   "Wallet Safety QR". A vehicle sticker keeps the words of the artwork,
   "Vehicle Safety QR".
"""
from __future__ import annotations

import re
from typing import Optional

BUILTIN = {
    "vehicle": ["Car", "Two-wheeler / Bike", "Tractor", "Commercial / Truck", "Auto / Rickshaw", "Other"],
    "tag": ["Pet", "Mobile / Gadget", "Child / Kid", "Elderly / Senior", "Luggage / Bag", "Keys", "Wallet / Documents", "Cycle", "Doorbell", "Other"],
    "card": ["Personal", "Business"],
}
MAX_CUSTOM = 40                 # kinds an admin can add for one product
VEHICLE_TITLE = "Vehicle Safety QR"
GENERIC_TAG_TITLE = "Safety QR Tag"

# The short name that goes in front of "Safety QR". Keys are lower case: the tag
# types of the app (keys, bag ...) and the kinds of the print job form.
_TAG_NAME = {
    "person": "Personal", "kid": "Child", "patient": "Patient", "staff": "Staff", "pet": "Pet",
    "bag": "Bag", "luggage": "Luggage", "keys": "Key", "key": "Key", "phone": "Phone",
    "laptop": "Laptop", "door": "Doorbell", "doorbell": "Doorbell", "wallet": "Wallet", "mobile": "Mobile", "cycle": "Cycle",
    "mobile / gadget": "Mobile", "child / kid": "Child", "elderly / senior": "Senior",
    "luggage / bag": "Bag", "wallet / documents": "Wallet",
}
_KIND_OK = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 &/.'+-]{0,23}$")


def _squash(text) -> str:
    return " ".join(str(text or "").split())


def tag_sticker_title(kind: Optional[str]) -> str:
    """The words on the red band of a tag sticker, from the tag type ("keys") or
    the print job kind ("Wallet / Documents", or one the admin added)."""
    raw = _squash(kind)
    low = raw.lower()
    if not low or low == "other":
        return GENERIC_TAG_TITLE
    name = _TAG_NAME.get(low)
    if name is None:
        name = raw.split("/")[0].strip()[:22]
        if name.islower():
            name = name.title()
    if not name:
        return GENERIC_TAG_TITLE
    return name if name.lower().endswith("safety qr") else f"{name} Safety QR"


def sticker_title(product_type: Optional[str], kind: Optional[str]) -> Optional[str]:
    """Title to paint on a sticker, or None to keep the words of the artwork."""
    return tag_sticker_title(kind) if product_type == "tag" else None


def clean_kind(name) -> str:
    """A kind typed by the admin, tidied. Raises ValueError with a line the admin can read."""
    kind = _squash(name)
    if len(kind) < 2:
        raise ValueError("Type a name for the kind, for example Helmet.")
    if not _KIND_OK.match(kind):
        raise ValueError("Use up to 24 letters, numbers and spaces for the kind.")
    return kind


async def custom_kinds(db) -> dict:
    doc = await db.app_settings.find_one({"_id": "sticker_kinds"}) or {}
    # a kind the admin added that has since become a built-in one (Doorbell) is listed once
    return {p: [k for k in (doc.get(p) or []) if isinstance(k, str) and k.lower() not in {b.lower() for b in BUILTIN[p]}] for p in BUILTIN}


def _rows(product: str, builtin: list, custom: list) -> list:
    def row(name, is_custom):
        title = tag_sticker_title(name) if product == "tag" else (VEHICLE_TITLE if product == "vehicle" else None)
        return {"name": name, "custom": is_custom, "title": title}
    # "Other" stays last, after what the admin added
    head = [k for k in builtin if k != "Other"]
    tail = [k for k in builtin if k == "Other"]
    return [row(k, False) for k in head] + [row(k, True) for k in custom] + [row(k, False) for k in tail]


async def all_kinds(db) -> dict:
    """{"vehicle": [{name, custom, title}], "tag": [...], "card": [...]}"""
    custom = await custom_kinds(db)
    return {p: _rows(p, BUILTIN[p], custom[p]) for p in BUILTIN}


async def add_kind(db, product: str, name) -> str:
    kind = clean_kind(name)
    custom = await custom_kinds(db)
    have = {k.lower() for k in BUILTIN[product]} | {k.lower() for k in custom[product]}
    if kind.lower() in have:
        raise ValueError(f'"{kind}" is already in the list.')
    if len(custom[product]) >= MAX_CUSTOM:
        raise ValueError(f"There can be up to {MAX_CUSTOM} added kinds. Remove one you do not use first.")
    await db.app_settings.update_one({"_id": "sticker_kinds"}, {"$push": {product: kind}}, upsert=True)
    return kind


async def remove_kind(db, product: str, name) -> bool:
    kind = _squash(name)
    custom = await custom_kinds(db)
    match = next((k for k in custom[product] if k.lower() == kind.lower()), None)
    if match is None:
        return False
    await db.app_settings.update_one({"_id": "sticker_kinds"}, {"$pull": {product: match}})
    return True
