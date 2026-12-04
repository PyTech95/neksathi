"""Find a QR sticker from a distributor's stock by what the distributor has in hand.

Every sticker has its own QR. A vehicle gets two of them (front and back; a bike
may add a third on the helmet) and a tag one or two: see `slots_for`.

The distributor may give any of these, typed or scanned with the camera:
  - the serial number, e.g. NS-2612-000447 (printed under the sticker on the sheet);
  - the whole web address in the sticker's QR, e.g. https://neksathi.in/claim/NS-2612-000447;
  - the 6-digit code printed on the sticker itself, e.g. 482913.

A QR of an online order or of an item that is already set up points to /scan/,
/t/ or /c/ instead of /claim/; that is not a stock sticker.
"""
from __future__ import annotations

import re
from typing import Optional

_CLAIM = re.compile(r"/claim/([A-Za-z0-9][A-Za-z0-9-]{1,40})", re.I)
_ITEM_QR = re.compile(r"(^|/)(scan|t|c)/[A-Za-z0-9-]{6,}", re.I)
_CODE = re.compile(r"^\d{6}$")

NOT_STOCK_MSG = ("This QR is not a sticker from distributor stock. It belongs to a vehicle or tag "
                 "that is already set up. Use a sticker from your stock.")
NOT_FOUND_MSG = "QR serial not found"
ACTIVE_MSG = "This QR is already activated"
BLOCKED_MSG = "This QR is blocked"
NOT_YOURS_MSG = "This QR is not in your stock"
NOT_GIVEN_MSG = ("This sticker is not in your stock. Only stickers from a box given to you can be activated. "
                 "Ask Nek Sathi for a box.")
HELD_MSG = ("A customer has already asked to activate this sticker. "
            "Open \"Waiting for your approval\" to accept or reject it.")
NOT_READY_MSG = ("This sticker is not ready to use yet. Its box has not been received from the press. "
                 "Please contact Nek Sathi support.")
SAME_CODE_MSG = ("More than one sticker in your stock has this 6-digit code. "
                 "Type the serial number (NS-...) or scan the QR instead.")


def read_value(raw: Optional[str]) -> tuple[str, str]:
    """('serial', 'NS-...') | ('code', '482913') | ('item', '') | ('empty', '')."""
    s = (raw or "").strip()
    if not s:
        return "empty", ""
    m = _CLAIM.search(s)
    if m:
        return "serial", m.group(1)
    if _ITEM_QR.search(s) and ("/" in s):
        return "item", ""
    compact = re.sub(r"\s+", "", s)
    if _CODE.match(compact):
        return "code", compact
    return "serial", compact


async def stock_owners(db, vendor_id: Optional[str]) -> list:
    """Whose stock a distributor may activate from: their own and, for a
    sub-distributor, the stock of the distributor above them."""
    if not vendor_id:
        return []
    v = await db.vendors.find_one({"id": vendor_id}, {"parent_vendor_id": 1})
    return [i for i in (vendor_id, (v or {}).get("parent_vendor_id")) if i]


async def sticker_owner(db, inv: Optional[dict]) -> Optional[str]:
    """The distributor whose stock this sticker is in; None for Nek Sathi's own
    stock. The oldest rows kept only the distributor's name."""
    inv = inv or {}
    if inv.get("sold_vendor_id"):
        return inv["sold_vendor_id"]
    name = inv.get("sold_to_vendor")
    if name and inv.get("status") == "sold":
        v = await db.vendors.find_one({"name": name}, {"id": 1})
        return (v or {}).get("id")
    return None


def approval_source(inv: Optional[dict], vendor_id: Optional[str]) -> Optional[str]:
    """Who says yes before a customer's scan of this sticker becomes an active
    vehicle or tag:
      "distributor"  it is in a distributor's stock: that distributor accepts;
      "direct"       it is Nek Sathi's own stock: the admin accepts;
      None           no approval: a digital card, or a sticker made for the
                     members of an organisation (their organisation gave it)."""
    inv = inv or {}
    if vendor_id:
        return "distributor"
    if (inv.get("intended_type") or "") == "card" or inv.get("org_id"):
        return None
    return "direct"


async def find_stock_qr(db, raw: Optional[str], vendor_id: Optional[str]) -> tuple[Optional[dict], Optional[tuple[int, str]]]:
    """Returns (inventory item, None) when the sticker may be given out by this
    distributor, else (item or None, (http_status, message)). A sticker can be
    activated only by the distributor whose box it came in (or a
    sub-distributor of theirs): not one from company stock, not one from
    another distributor, not one already activated, blocked or asked for by a
    customer."""
    kind, value = read_value(raw)
    if kind == "empty":
        return None, (404, NOT_FOUND_MSG)
    if kind == "item":
        return None, (409, NOT_STOCK_MSG)

    inv = None
    if kind == "serial":
        inv = await db.qr_inventory.find_one({"serial_no": value})
        if not inv and value.upper() != value:
            inv = await db.qr_inventory.find_one({"serial_no": value.upper()})
    else:
        # The 6-digit code is not unique across all stock, so prefer this
        # distributor's own unused stickers, then anything else with that code.
        mine = [d async for d in db.qr_inventory.find({"code": value, "sold_vendor_id": {"$in": await stock_owners(db, vendor_id)}, "status": "sold"}).limit(2)]
        if len(mine) > 1:
            return None, (409, SAME_CODE_MSG)
        if mine:
            inv = mine[0]
        else:
            inv = await db.qr_inventory.find_one({"code": value})
            if not inv:
                # A code is never a serial, but an old serial could be all digits.
                inv = await db.qr_inventory.find_one({"serial_no": value})
    if not inv:
        return None, (404, NOT_FOUND_MSG)
    if inv.get("status") == "assigned":
        return inv, (409, ACTIVE_MSG)
    if inv.get("status") == "blocked":
        return inv, (409, BLOCKED_MSG)
    if inv.get("status") == "printing":
        return inv, (409, NOT_READY_MSG)
    owners = await stock_owners(db, vendor_id)
    if inv.get("sold_vendor_id") and inv.get("sold_vendor_id") not in owners:
        return inv, (403, NOT_YOURS_MSG)
    if not inv.get("sold_vendor_id"):
        return inv, (403, NOT_GIVEN_MSG)
    if inv.get("void"):
        return inv, (409, BLOCKED_MSG)
    if inv.get("hold_request_id"):
        return inv, (409, HELD_MSG)
    return inv, None


# ---------------------------------------------------------------- how many stickers one item takes
def slots_for(kind: str, vehicle_type: Optional[str] = None) -> list:
    """The stickers one vehicle or tag takes, in the order they are scanned:
    [(key, label, required)]. Car and other vehicles: front and back. Bike: front,
    back and, if wanted, the helmet. Tag: one, and a second if wanted."""
    if kind == "tag":
        return [("main", "Sticker 1", True), ("second", "Sticker 2", False)]
    if kind == "card":
        return [("main", "Sticker", True)]
    slots = [("front", "Front", True), ("back", "Back", True)]
    if (vehicle_type or "").lower() in ("bike", "two-wheeler", "two_wheeler", "scooter", "scooty"):
        slots.append(("helmet", "Helmet", False))
    return slots


def sticker_total(items) -> int:
    """Stickers in hand for these stock items. An item is one sticker; an older
    "packet" item is the same QR printed on several stickers."""
    return sum(max(1, int((i or {}).get("sticker_count") or 1)) for i in items)


def check_sticker_count(kind: str, vehicle_type: Optional[str], scanned: int, total: Optional[int] = None) -> Optional[str]:
    """None when the scanned stickers are right for this item, else what to tell
    the person. `scanned` is how many different QRs were scanned, `total` how
    many stickers they stand for (see sticker_total)."""
    slots = slots_for(kind, vehicle_type)
    need = sum(1 for s in slots if s[2])
    if (scanned if total is None else total) < need:
        if kind == "vehicle":
            return "Scan both stickers: one for the front and one for the back."
        return "Scan the sticker."
    if scanned > len(slots):
        return f"Only {len(slots)} stickers can be used here."
    return None
