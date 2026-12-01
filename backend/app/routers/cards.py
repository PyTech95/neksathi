from __future__ import annotations

from typing import List
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from app.services.vcard import build_vcard4, vcard_filename
from app.config import log
from app.db import db
from app.ratelimit import rate_limit
from app.schemas import CardIn, CardMessageIn, CardOut, CardSummaryOut, CardInquiryOut
from app.security import current_user
from app.services.fcm import send_push
from app.utils import clean, new_id, now_utc

router = APIRouter()


# ---------------------------------------------------------------------------
# Owner — card CRUD
# ---------------------------------------------------------------------------
@router.get("/cards", response_model=List[CardSummaryOut])
async def list_cards(user: dict = Depends(current_user)):
    """Light list for the My Cards screen — no heavy image blobs, plus a
    per-card count of unread inquiries for the badge."""
    # unread-inquiry counts in one aggregation
    unread: dict = {}
    try:
        async for row in db.card_inquiries.aggregate([
            {"$match": {"owner_id": user["id"], "is_read": {"$ne": True}}},
            {"$group": {"_id": "$card_id", "n": {"$sum": 1}}},
        ]):
            unread[row["_id"]] = row["n"]
    except Exception as _e:  # aggregation is best-effort — never block the list
        log.warning("card unread count failed: %s", _e)

    proj = {
        "id": 1, "owner_id": 1, "qr_id": 1, "display_name": 1, "business_name": 1,
        "company": 1, "role": 1, "title": 1, "status": 1, "created_at": 1,
        "logo_base64": 1, "photo_base64": 1,
    }
    out: List[CardSummaryOut] = []
    async for c in db.cards.find({"owner_id": user["id"]}, proj).sort("created_at", -1).limit(100):
        c = clean(c)
        out.append(CardSummaryOut(
            id=c["id"], owner_id=c["owner_id"], qr_id=c["qr_id"],
            display_name=c.get("display_name", ""),
            business_name=c.get("business_name"), company=c.get("company"),
            role=c.get("role"), title=c.get("title"),
            status=c.get("status", "active"),
            has_logo=bool(c.get("logo_base64") or c.get("photo_base64")),
            new_inquiries=int(unread.get(c["id"], 0)),
            created_at=c["created_at"],
        ))
    return out


@router.post("/cards", response_model=CardOut)
async def create_card(payload: CardIn, user: dict = Depends(current_user)):
    card = {
        "id": new_id(),
        "owner_id": user["id"],
        "qr_id": new_id(),
        "created_at": now_utc(),
        **payload.model_dump(),
    }
    await db.cards.insert_one(dict(card))
    return CardOut(**clean(card))


@router.get("/cards/{card_id}", response_model=CardOut)
async def get_card(card_id: str, user: dict = Depends(current_user)):
    c = await db.cards.find_one({"id": card_id, "owner_id": user["id"]})
    if not c:
        raise HTTPException(status_code=404, detail="Card not found")
    return CardOut(**clean(c))


@router.put("/cards/{card_id}", response_model=CardOut)
async def update_card(card_id: str, payload: CardIn, user: dict = Depends(current_user)):
    c = await db.cards.find_one({"id": card_id, "owner_id": user["id"]})
    if not c:
        raise HTTPException(status_code=404, detail="Card not found")
    updates = payload.model_dump()
    await db.cards.update_one({"id": card_id}, {"$set": updates})
    c.update(updates)
    return CardOut(**clean(c))


@router.delete("/cards/{card_id}")
async def delete_card(card_id: str, user: dict = Depends(current_user)):
    r = await db.cards.delete_one({"id": card_id, "owner_id": user["id"]})
    if not r.deleted_count:
        raise HTTPException(status_code=404, detail="Card not found")
    # tidy up its inquiries too
    try:
        await db.card_inquiries.delete_many({"card_id": card_id, "owner_id": user["id"]})
    except Exception:
        pass
    return {"deleted": True}


# ---------------------------------------------------------------------------
# Owner — inquiries inbox (visitor form submissions land here)
# ---------------------------------------------------------------------------
@router.get("/cards/{card_id}/inquiries", response_model=List[CardInquiryOut])
async def list_inquiries(card_id: str, user: dict = Depends(current_user)):
    c = await db.cards.find_one({"id": card_id, "owner_id": user["id"]}, {"id": 1})
    if not c:
        raise HTTPException(status_code=404, detail="Card not found")
    return [
        CardInquiryOut(**clean(i))
        async for i in db.card_inquiries.find(
            {"card_id": card_id, "owner_id": user["id"]}
        ).sort("created_at", -1).limit(300)
    ]


@router.post("/cards/{card_id}/inquiries/read-all")
async def mark_all_read(card_id: str, user: dict = Depends(current_user)):
    await db.card_inquiries.update_many(
        {"card_id": card_id, "owner_id": user["id"], "is_read": {"$ne": True}},
        {"$set": {"is_read": True}},
    )
    return {"ok": True}


@router.post("/cards/{card_id}/inquiries/{inquiry_id}/read")
async def mark_read(card_id: str, inquiry_id: str, user: dict = Depends(current_user)):
    r = await db.card_inquiries.update_one(
        {"id": inquiry_id, "card_id": card_id, "owner_id": user["id"]},
        {"$set": {"is_read": True}},
    )
    if not r.matched_count:
        raise HTTPException(status_code=404, detail="Inquiry not found")
    return {"ok": True}


@router.delete("/cards/{card_id}/inquiries/{inquiry_id}")
async def delete_inquiry(card_id: str, inquiry_id: str, user: dict = Depends(current_user)):
    r = await db.card_inquiries.delete_one(
        {"id": inquiry_id, "card_id": card_id, "owner_id": user["id"]}
    )
    if not r.deleted_count:
        raise HTTPException(status_code=404, detail="Inquiry not found")
    return {"deleted": True}


# ---------------------------------------------------------------------------
# Public — card website (scanned QR lands here) + inquiry submit
# ---------------------------------------------------------------------------
@router.get("/public/card/{qr_id}", response_model=CardOut)
async def public_card_view(qr_id: str):
    c = await db.cards.find_one({"qr_id": qr_id})
    if not c:
        raise HTTPException(status_code=404, detail="Card not found")
    return CardOut(**clean(c))


@router.get("/public/card/{qr_id}/vcf")
async def public_card_vcf(qr_id: str, dl: bool = False):
    """RFC 6350 (vCard 4.0) download endpoint — opening it hands off to the
    phone's Contacts app, no Nek Sathi install required for the scanner."""
    c = await db.cards.find_one({"qr_id": qr_id})
    if not c:
        raise HTTPException(status_code=404, detail="Card not found")
    body = build_vcard4(c)
    disposition = "attachment" if dl else "inline"
    headers = {
        "Content-Disposition": f'{disposition}; filename="{vcard_filename(c)}"',
        "Cache-Control": "no-store",
    }
    return Response(content=body, media_type="text/vcard; charset=utf-8", headers=headers)


@router.post("/public/card/{qr_id}/message")
@rate_limit("10/minute")
async def public_card_message(request: Request, qr_id: str, payload: CardMessageIn):
    c = await db.cards.find_one({"qr_id": qr_id})
    if not c:
        raise HTTPException(status_code=404, detail="Card not found")

    # Store the inquiry so the owner sees it in the app's Inquiries inbox.
    inquiry = {
        "id": new_id(),
        "card_id": c["id"],
        "owner_id": c.get("owner_id"),
        "name": payload.from_name,
        "phone": payload.from_phone,
        "email": payload.from_email,
        "message": payload.body[:1000],
        "is_read": False,
        "created_at": now_utc(),
    }
    try:
        await db.card_inquiries.insert_one(dict(inquiry))
    except Exception as _e:
        log.warning("card inquiry store failed: %s", _e)

    # Also raise an alert + push so the owner is notified immediately.
    owner = await db.users.find_one({"id": c["owner_id"]})
    channels: List[str] = []
    if owner and owner.get("phone"):
        channels.append(owner["phone"])
    if c.get("phone"):
        channels.append(c["phone"])
    alert = {
        "id": new_id(),
        "card_id": c["id"],
        "vehicle_id": None,
        "user_id": c.get("owner_id"),
        "number_plate": c.get("business_name") or c.get("display_name", "Card"),
        "type": "card_message",
        "scanner_note": f"From {payload.from_name}: {payload.body[:200]}"
        + (f" · reply: {payload.from_phone}" if payload.from_phone else "")
        + (f" · {payload.from_email}" if payload.from_email else ""),
        "scanner_lat": None,
        "scanner_lng": None,
        "created_at": now_utc(),
        "contact_channels": list(dict.fromkeys(channels)),
    }
    await db.alerts.insert_one(dict(alert))
    try:
        if c.get("owner_id"):
            await send_push(
                recipients=[c["owner_id"]],
                data={
                    "title": f"💬 New inquiry from {payload.from_name}",
                    "message": payload.body[:150],
                    "action_url": f"/card/{c['id']}",
                },
                idempotency_key=inquiry["id"],
            )
    except Exception as _e:
        log.warning("push (card inquiry) failed: %s", _e)
    return {"ok": True}
