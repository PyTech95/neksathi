from __future__ import annotations

from typing import List, Literal, Optional
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Request, Response, UploadFile
from app.db import db
from app.ratelimit import rate_limit
from app.schemas import ContactFormIn, SupportTicketIn
from app.security import current_user
from app.utils import clean, new_id, now_utc
from app.services.enquiry_alerts import send_enquiry_alerts, digits_phone

router = APIRouter()


@router.post("/contact")
@rate_limit("5/hour")
async def contact_submit(request: Request, payload: ContactFormIn, background: BackgroundTasks):
    doc = {
        "id": new_id(),
        "created_at": now_utc(),
        "status": "new",
        "kind": "contact",
        **payload.model_dump(),
    }
    await db.contact_enquiries.insert_one(dict(doc))
    # Email / WhatsApp / push to the team, after the visitor already has the answer.
    background.add_task(send_enquiry_alerts, "contact", doc)
    return {"ok": True, "id": doc["id"]}


# ------------------------------------------------- Quick enquiry from the website's WhatsApp button
from pydantic import BaseModel, EmailStr as _EmailStr, Field


class QuickEnquiryIn(BaseModel):
    kind: Literal["general", "job"]
    name: str = Field(min_length=1, max_length=80)
    phone: str = Field(min_length=8, max_length=20)
    email: Optional[_EmailStr] = None
    city: Optional[str] = Field(default=None, max_length=80)
    position: Optional[str] = Field(default=None, max_length=80)      # job: which work
    experience: Optional[str] = Field(default=None, max_length=40)    # job: how much experience
    message: Optional[str] = Field(default=None, max_length=2000)
    page: Optional[str] = Field(default=None, max_length=200)         # the website page it was sent from
    website: Optional[str] = Field(default=None, max_length=200)      # hidden field: only robots fill it
    # job: a résumé / CV as a data URL ("data:application/pdf;base64,...") and its file name
    resume_name: Optional[str] = Field(default=None, max_length=200)
    resume_base64: Optional[str] = Field(default=None, max_length=7_200_000)


RESUME_MAX_BYTES = 5 * 1024 * 1024
RESUME_TYPES = {  # what the file really is (its first bytes) -> type and file ending
    "pdf": ("application/pdf", ".pdf"),
    "docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx"),
    "doc": ("application/msword", ".doc"),
    "jpg": ("image/jpeg", ".jpg"),
    "png": ("image/png", ".png"),
}


def _resume_kind(data: bytes, name: str) -> Optional[str]:
    if data.startswith(b"%PDF"):
        return "pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        return "doc"
    if data.startswith(b"PK\x03\x04") and name.lower().endswith(".docx"):
        return "docx"
    return None


def read_resume(name: Optional[str], data_url: Optional[str]) -> Optional[dict]:
    """Checks an uploaded résumé. Returns {name, mime, size, data} or None when
    nothing was sent; a wrong or too large file is refused with a clear message."""
    if not data_url:
        return None
    import base64
    import binascii
    import re as _re
    raw = data_url.split(",", 1)[1] if data_url.startswith("data:") and "," in data_url else data_url
    try:
        data = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, "The résumé file could not be read. Please choose it again.")
    if not data:
        return None
    if len(data) > RESUME_MAX_BYTES:
        raise HTTPException(422, "The résumé is too large. Please upload a file under 5 MB.")
    base = _re.sub(r"[^A-Za-z0-9._ -]+", "_", (name or "resume").replace("\\", "/").split("/")[-1]).strip(" .") or "resume"
    kind = _resume_kind(data, base)
    if not kind:
        raise HTTPException(422, "Please upload the résumé as a PDF, Word (.doc / .docx) or photo (JPG / PNG) file.")
    mime, ending = RESUME_TYPES[kind]
    stem = base.rsplit(".", 1)[0][:80] or "resume"
    return {"name": stem + ending, "mime": mime, "size": len(data), "data": data}


async def save_quick_enquiry(payload: "QuickEnquiryIn") -> Optional[dict]:
    """Checks and saves an enquiry. Returns None for a robot (hidden field filled):
    it gets the same "ok" answer, but nothing is saved or sent."""
    if (payload.website or "").strip():
        return None
    phone = digits_phone(payload.phone)
    if len(phone) != 10 or phone[0] not in "6789":
        raise HTTPException(422, "Please enter a valid 10-digit mobile number.")
    message = " ".join((payload.message or "").split()) if payload.kind == "job" else (payload.message or "").strip()
    if payload.kind == "general" and len(message) < 5:
        raise HTTPException(422, "Please write your question (at least 5 letters).")
    tidy = lambda v: (" ".join(v.split()) or None) if isinstance(v, str) else v  # noqa: E731
    position = tidy(payload.position)
    resume = read_resume(payload.resume_name, payload.resume_base64) if payload.kind == "job" else None
    doc = {
        "id": new_id(), "created_at": now_utc(), "status": "new",
        "kind": payload.kind, "source": "website_whatsapp_button",
        "subject": (f"Job enquiry: {position}" if position else "Job enquiry") if payload.kind == "job" else "General enquiry",
        "name": tidy(payload.name), "phone": "+91" + phone, "email": str(payload.email) if payload.email else None,
        "city": tidy(payload.city), "position": position, "experience": tidy(payload.experience),
        "message": message or "", "page": tidy(payload.page),
    }
    if resume:
        # The file is kept apart from the enquiry so the Enquiries list stays light.
        fid = new_id()
        await db.enquiry_files.insert_one({"id": fid, "enquiry_id": doc["id"], "name": resume["name"], "mime": resume["mime"],
                                           "size": resume["size"], "data": resume["data"], "created_at": now_utc()})
        doc["resume"] = {"id": fid, "name": resume["name"], "mime": resume["mime"], "size": resume["size"]}
    await db.contact_enquiries.insert_one(dict(doc))
    return doc


@router.post("/enquiries")
@rate_limit("5/hour")
async def quick_enquiry_submit(request: Request, payload: QuickEnquiryIn, background: BackgroundTasks):
    doc = await save_quick_enquiry(payload)
    if doc:
        background.add_task(send_enquiry_alerts, doc["kind"], doc)
    return {"ok": True, "id": doc["id"] if doc else new_id()}


# ------------------------------------------------------------ Partner registration (pt 9-web)
from pydantic import BaseModel as _BaseModel, Field as _Field
from app.services.fcm import send_push as _send_push


class PartnerLeadIn(_BaseModel):
    name: str = _Field(min_length=1, max_length=80)
    company: Optional[str] = _Field(default=None, max_length=120)
    phone: str = _Field(min_length=6, max_length=20)
    email: Optional[str] = _Field(default=None, max_length=254)
    partner_type: Optional[str] = _Field(default=None, max_length=40)
    city: Optional[str] = _Field(default=None, max_length=80)
    message: Optional[str] = _Field(default=None, max_length=2000)


async def _save_partner_lead(payload: "PartnerLeadIn") -> dict:
    """Store a website Partner registration and notify admins (push). Factored
    out of the rate-limited route so it is unit-testable."""
    doc = {"id": new_id(), "created_at": now_utc(), "status": "new", **payload.model_dump()}
    await db.partner_leads.insert_one(dict(doc))
    try:
        admin_ids = [a["id"] async for a in db.users.find({"is_admin": True})]
        if admin_ids:
            label = payload.name + (f" ({payload.company})" if payload.company else "")
            await _send_push(recipients=admin_ids, data={
                "type": "partner_lead", "title": "🤝 New partner enquiry",
                "message": f"{label} — {payload.phone}",
                "action_url": "/admin/partners"}, idempotency_key="partner-" + doc["id"])
    except Exception:
        pass
    return doc


@router.post("/partner-leads")
@rate_limit("5/hour")
async def partner_lead_submit(request: Request, payload: PartnerLeadIn, background: BackgroundTasks):
    doc = await _save_partner_lead(payload)
    # The admins already get a push above; this adds the email / WhatsApp alert.
    background.add_task(send_enquiry_alerts, "partner", doc, "partner_leads", False)
    return {"ok": True, "id": doc["id"]}


@router.get("/faqs")
async def list_faqs(category: Optional[str] = None):
    filt: dict = {"active": True}
    if category:
        filt["category"] = category
    items = []
    async for f in db.faqs.find(filt).sort([("order", 1), ("question", 1)]):
        items.append(clean(f))
    return items


@router.post("/support/tickets")
async def create_ticket(payload: SupportTicketIn, user: dict = Depends(current_user)):
    ticket_id = new_id()
    doc = {
        "id": ticket_id,
        "user_id": user["id"],
        "user_name": user["name"],
        "user_email": user["email"],
        "subject": payload.subject.strip(),
        "body": payload.body.strip(),
        "priority": payload.priority,
        "status": "open",
        "replies": [],
        "created_at": now_utc(),
        "updated_at": now_utc(),
    }
    await db.support_tickets.insert_one(dict(doc))
    return clean(doc)


@router.get("/support/tickets/me")
async def my_tickets(user: dict = Depends(current_user)):
    items = []
    async for t in db.support_tickets.find({"user_id": user["id"]}).sort("created_at", -1):
        items.append(clean(t))
    return items
