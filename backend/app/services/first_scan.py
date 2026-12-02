"""The first scans of a new sticker.

A sticker that reaches a customer by courier, or is sold by a distributor, is
most likely scanned first by its owner. For its first few scans the scan page
asks "Is this your sticker?" and offers the Nek Sathi app to the owner; anyone
else taps "I want to contact the owner" and goes on as usual. The owner's
answer ends the question; it also ends by itself after a few showings.
"""
from __future__ import annotations

from fastapi import HTTPException
from pydantic import BaseModel

FIRST_SCAN_TIMES = 3


class FirstScanIn(BaseModel):
    mine: bool = False       # True: "This is my sticker"; False: someone who wants to reach the owner


def first_scan_open(doc: dict) -> bool:
    return int((doc or {}).get("first_scan_left") or 0) > 0


async def first_scan_answer(coll, qr_id: str, mine: bool) -> dict:
    doc = await coll.find_one({"qr_id": qr_id}, {"id": 1, "first_scan_left": 1})
    if not doc:
        raise HTTPException(status_code=404, detail="QR not found")
    left = 0 if mine else max(0, int(doc.get("first_scan_left") or 0) - 1)
    await coll.update_one({"id": doc["id"]}, {"$set": {"first_scan_left": left}})
    return {"ok": True}
