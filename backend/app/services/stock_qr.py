"""Find a QR sticker from a distributor's stock by what the distributor has in hand.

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


async def find_stock_qr(db, raw: Optional[str], vendor_id: Optional[str]) -> tuple[Optional[dict], Optional[tuple[int, str]]]:
    """Returns (inventory item, None) when the sticker may be given out by this
    distributor, else (item or None, (http_status, message)). The rules are the
    same as before for a serial number: not activated, not blocked, and not in
    another distributor's stock."""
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
        mine = [d async for d in db.qr_inventory.find({"code": value, "sold_vendor_id": vendor_id, "status": "sold"}).limit(2)]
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
    if inv.get("sold_vendor_id") and inv.get("sold_vendor_id") != vendor_id:
        return inv, (403, NOT_YOURS_MSG)
    return inv, None
