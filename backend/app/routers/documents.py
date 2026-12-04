"""Vehicle papers kept in the app, with a reminder before each one ends:
insurance, pollution certificate (PUC), registration (RC), driving licence,
permit, fitness, or anything else with a date.

A paper can belong to one of the customer's vehicles or to the customer
(a driving licence), and the customer can add any other paper with a name of
their own. The photo is optional; the app reads the end date from the photo on
the phone and the customer checks it. Reminders start 10 days before the end
date: 10, 7, 5, 4, 3, 2 and 1 day before, on the day, and once after it. One
switch in Settings ("Paper reminders") stops them for all papers; each paper
also has its own switch.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.db import db
from app.security import current_user
from app.utils import new_id, now_utc

router = APIRouter()
_IST = timedelta(hours=5, minutes=30)

DOC_TYPES = {
    "insurance": "Insurance", "puc": "Pollution certificate (PUC)", "rc": "Registration (RC)",
    "licence": "Driving licence", "permit": "Permit", "fitness": "Fitness certificate", "other": "Other paper",
}
DOC_TYPES_HI = {
    "insurance": "बीमा", "puc": "प्रदूषण प्रमाणपत्र (PUC)", "rc": "रजिस्ट्रेशन (RC)",
    "licence": "ड्राइविंग लाइसेंस", "permit": "परमिट", "fitness": "फ़िटनेस प्रमाणपत्र", "other": "काग़ज़",
}
MAX_PHOTO = 1_600_000          # characters of base64 (about 1.1 MB picture)
MAX_DOCS = 60
SOON_DAYS = 30                 # the paper's badge turns to "ends in N days"
REMIND_DAYS = (10, 7, 5, 4, 3, 2, 1)      # days before the end date on which a reminder goes out


class DocIn(BaseModel):
    doc_type: Literal["insurance", "puc", "rc", "licence", "permit", "fitness", "other"]
    title: Optional[str] = Field(default=None, max_length=60)          # for "other": what it is
    vehicle_id: Optional[str] = Field(default=None, max_length=64)
    number: Optional[str] = Field(default=None, max_length=40)         # policy / certificate number
    expires_on: Optional[date] = None                                   # the last valid day
    photo_base64: Optional[str] = Field(default=None, max_length=MAX_PHOTO)
    remind: bool = True


def _days_left(expires_on: Optional[str], today: date) -> Optional[int]:
    if not expires_on:
        return None
    try:
        return (date.fromisoformat(expires_on) - today).days
    except ValueError:
        return None


def _today() -> date:
    # India time: a paper valid "till the 5th" is still valid all of the 5th there.
    return (now_utc() + _IST).date()


def doc_out(d: dict, plates: Optional[dict] = None, with_photo: bool = False) -> dict:
    left = _days_left(d.get("expires_on"), _today())
    status = "none" if left is None else "expired" if left < 0 else "soon" if left <= SOON_DAYS else "ok"
    out = {"id": d["id"], "doc_type": d.get("doc_type"), "name": d.get("title") or DOC_TYPES.get(d.get("doc_type"), "Paper"),
           "title": d.get("title"), "vehicle_id": d.get("vehicle_id"),
           "number_plate": (plates or {}).get(d.get("vehicle_id")) if d.get("vehicle_id") else None,
           "number": d.get("number"), "expires_on": d.get("expires_on"), "days_left": left, "status": status,
           "remind": bool(d.get("remind", True)), "has_photo": bool(d.get("photo_base64"))}
    if with_photo:
        out["photo_base64"] = d.get("photo_base64")
    return out


async def _clean(body: DocIn, user: dict) -> dict:
    vid = (body.vehicle_id or "").strip() or None
    if vid and not await db.vehicles.find_one({"id": vid, "owner_id": user["id"]}, {"id": 1}):
        raise HTTPException(404, "Vehicle not found")
    title = " ".join((body.title or "").split()) or None
    if body.doc_type == "other" and not title:
        raise HTTPException(422, "Write what this paper is.")
    return {"doc_type": body.doc_type, "title": title, "vehicle_id": vid,
            "number": " ".join((body.number or "").split()) or None,
            "expires_on": body.expires_on.isoformat() if body.expires_on else None,
            "remind": body.remind}


async def _plates(user_id: str) -> dict:
    return {v["id"]: v.get("number_plate") async for v in db.vehicles.find({"owner_id": user_id}, {"id": 1, "number_plate": 1})}


@router.get("/me/documents")
async def my_documents(vehicle_id: Optional[str] = None, user: dict = Depends(current_user)):
    q: dict = {"owner_id": user["id"]}
    if vehicle_id:
        q["vehicle_id"] = vehicle_id
    plates = await _plates(user["id"])
    docs = [doc_out(d, plates) async for d in db.vehicle_docs.find(q, {"photo_base64": 0}).limit(MAX_DOCS * 2)]
    # has_photo needs the field: ask for it cheaply
    with_photo = {d["id"] async for d in db.vehicle_docs.find({**q, "photo_base64": {"$nin": [None, ""]}}, {"id": 1})}
    for d in docs:
        d["has_photo"] = d["id"] in with_photo
    # what needs attention first: ended, ending soon, fine, no date
    order = {"expired": 0, "soon": 1, "ok": 2, "none": 3}
    docs.sort(key=lambda d: (order[d["status"]], d["days_left"] if d["days_left"] is not None else 10 ** 6))
    return {"items": docs, "types": DOC_TYPES, "soon_days": SOON_DAYS, "remind_days": list(REMIND_DAYS)}


@router.get("/me/documents/{doc_id}")
async def my_document(doc_id: str, user: dict = Depends(current_user)):
    d = await db.vehicle_docs.find_one({"id": doc_id, "owner_id": user["id"]})
    if not d:
        raise HTTPException(404, "Paper not found")
    return doc_out(d, await _plates(user["id"]), with_photo=True)


@router.post("/me/documents")
async def add_document(body: DocIn, user: dict = Depends(current_user)):
    if await db.vehicle_docs.count_documents({"owner_id": user["id"]}) >= MAX_DOCS:
        raise HTTPException(409, f"You can keep up to {MAX_DOCS} papers. Delete one you no longer need.")
    doc = {"id": new_id(), "owner_id": user["id"], **(await _clean(body, user)),
           "photo_base64": body.photo_base64 or None, "reminded": None, "created_at": now_utc()}
    await db.vehicle_docs.insert_one(dict(doc))
    return doc_out(doc, await _plates(user["id"]))


@router.put("/me/documents/{doc_id}")
async def update_document(doc_id: str, body: DocIn, user: dict = Depends(current_user)):
    cur = await db.vehicle_docs.find_one({"id": doc_id, "owner_id": user["id"]}, {"photo_base64": 0})
    if not cur:
        raise HTTPException(404, "Paper not found")
    fields = {**(await _clean(body, user)), "updated_at": now_utc()}
    if "photo_base64" in body.model_fields_set:          # not sent = keep the photo
        fields["photo_base64"] = body.photo_base64 or None
    if fields["expires_on"] != cur.get("expires_on"):
        fields["reminded"] = None                          # a new date: remind again
    await db.vehicle_docs.update_one({"id": doc_id}, {"$set": fields})
    return doc_out(await db.vehicle_docs.find_one({"id": doc_id}), await _plates(user["id"]))


@router.delete("/me/documents/{doc_id}")
async def delete_document(doc_id: str, user: dict = Depends(current_user)):
    r = await db.vehicle_docs.delete_one({"id": doc_id, "owner_id": user["id"]})
    if not r.deleted_count:
        raise HTTPException(404, "Paper not found")
    return {"ok": True}


# ------------------------------------------------------------------ reminders
def reminder_bucket(days_left: int) -> Optional[str]:
    """10, 7, 5, 4, 3, 2 and 1 day before the end, on the day, and once after it.
    A day between two of them belongs to the one before (9 and 8 days: "d10"),
    so a reminder that was missed is still sent once."""
    if days_left < 0:
        return "expired"
    if days_left == 0:
        return "d0"
    for n in reversed(REMIND_DAYS):
        if days_left <= n:
            return f"d{n}"
    return None


_MONTHS_HI = ("जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर")


def _nice_date(iso: Optional[str], hi: bool) -> str:
    try:
        d = date.fromisoformat(iso or "")
    except ValueError:
        return iso or ""
    return f"{d.day} {_MONTHS_HI[d.month - 1]} {d.year}" if hi else f"{d.day} {d.strftime('%b')} {d.year}"


def reminder_text(doc: dict, plate: Optional[str], days_left: int, lang: str) -> tuple:
    hi = lang == "hi"
    name = doc.get("title") or (DOC_TYPES_HI if hi else DOC_TYPES).get(doc.get("doc_type"), "Paper")
    what = f"{name} ({plate})" if plate else name
    on = _nice_date(doc.get("expires_on"), hi)
    if hi:
        if days_left < 0:
            return "⚠️ काग़ज़ की तारीख़ निकल गई", f"{what} की तारीख़ {on} को निकल चुकी है। नया बनवाकर ऐप में तारीख़ बदल दें।"
        if days_left == 0:
            return "⏳ काग़ज़ आज ख़त्म", f"{what} आज ({on}) ख़त्म हो रहा है। आज ही नया करवा लें।"
        return "⏳ काग़ज़ जल्द ख़त्म", f"{what} {on} को ख़त्म हो रहा है, {days_left} दिन बचे हैं। समय पर नया करवा लें।"
    if days_left < 0:
        return "⚠️ A paper has ended", f"{what} ended on {on}. Renew it and change the date in the app."
    if days_left == 0:
        return "⏳ A paper ends today", f"{what} ends today ({on}). Renew it today."
    return "⏳ A paper ends soon", f"{what} ends on {on}, in {days_left} day{'s' if days_left != 1 else ''}. Renew it in time."


async def send_document_reminders(push=None) -> int:
    """One pass over every paper with a date and reminders on. Each milestone is
    sent once (kept in `reminded`). Returns how many reminders went out."""
    if push is None:
        from app.services.fcm import send_push as push
    today = _today()
    sent = 0
    async for d in db.vehicle_docs.find({"expires_on": {"$ne": None}, "remind": {"$ne": False}}, {"photo_base64": 0}):
        left = _days_left(d.get("expires_on"), today)
        if left is None:
            continue
        bucket = reminder_bucket(left)
        if not bucket or d.get("reminded") == bucket:
            continue
        await db.vehicle_docs.update_one({"id": d["id"]}, {"$set": {"reminded": bucket}})
        owner = await db.users.find_one({"id": d.get("owner_id")}, {"lang": 1, "notify_prefs": 1}) or {}
        if (owner.get("notify_prefs") or {}).get("doc_reminders") is False:
            continue                                       # Settings -> "Paper reminders" is off
        plate = None
        if d.get("vehicle_id"):
            v = await db.vehicles.find_one({"id": d["vehicle_id"]}, {"number_plate": 1}) or {}
            plate = v.get("number_plate")
        title, msg = reminder_text(d, plate, left, owner.get("lang") or "en")
        try:
            await push(recipients=[d["owner_id"]], data={"type": "doc_reminder", "title": title, "message": msg, "action_url": "/documents"},
                       idempotency_key=f"doc-{d['id']}-{bucket}-{d.get('expires_on')}")
            sent += 1
        except Exception:
            pass
    return sent
