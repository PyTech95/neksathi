"""Website enquiries (WhatsApp button, Contact page, Partner form) are saved for
the admin page and sent to the team by email and WhatsApp."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import support as sp
from app.routers.admin import content as ct
from app.routers.admin import system as sy
from app.routers import commerce as cm
from app.services import comms
from app.services import enquiry_alerts as EA
from app.services import payments as PAY
from app.services import shipping as ship_svc
from app.services import wallet as W

SUPER = {"id": "S1", "name": "Owner", "is_admin": True}


def _env(monkeypatch, smtp=True, wa_live=True):
    db = AsyncMongoMockClient()["test"]
    for mod in (sp, ct, sy, EA, cm, PAY, ship_svc, W):
        monkeypatch.setattr(mod, "db", db)
    sent = {"email": [], "whatsapp": [], "push": []}

    async def fake_email(to, subject, html, reply_to=None, attachments=None):
        sent["email"].append({"to": to, "subject": subject, "html": html, "reply_to": reply_to, "attachments": attachments})
        return "sent"

    async def fake_wa(to, text, meta=None):
        sent["whatsapp"].append({"to": to, "text": text})
        return {"status": "sent"}

    async def fake_push(recipients, data, idempotency_key=None):
        sent["push"].append({"to": list(recipients), "data": data})

    monkeypatch.setattr(EA, "send_email", fake_email)
    monkeypatch.setattr(EA, "notify_whatsapp", fake_wa)
    monkeypatch.setattr(EA, "send_push", fake_push)
    monkeypatch.setattr(comms, "whatsapp_live", lambda: wa_live)
    for k in ("SMTP_HOST", "EMAIL_FROM", "SMTP_USER"):
        monkeypatch.delenv(k, raising=False)
    if smtp:
        monkeypatch.setenv("SMTP_HOST", "smtp.example.com")
        monkeypatch.setenv("EMAIL_FROM", "noreply@neksathi.in")
    monkeypatch.setenv("FRONTEND_URL", "https://neksathi.in")

    async def seed():
        await db.users.insert_many([
            {"id": "S1", "is_admin": True},                                            # super (old account, no role)
            {"id": "A2", "is_admin": True, "admin_role": "staff", "admin_perms": ["support"]},
            {"id": "A3", "is_admin": True, "admin_role": "staff", "admin_perms": ["orders"]},
            {"id": "U1", "is_admin": False},
        ])
    asyncio.run(seed())
    return db, sent


def _job(**kw):
    base = dict(kind="job", name="Rahul  Sharma", phone="+91 98765-43210", email="rahul@example.com", city="Delhi",
                position="Telecaller / customer support", experience="1–3 years", message="I can join\nfrom Monday")
    base.update(kw)
    return sp.QuickEnquiryIn(**base)


def test_job_enquiry_is_saved_emailed_whatsapped_and_pushed(monkeypatch):
    db, sent = _env(monkeypatch)

    async def go():
        await sy.admin_set_enquiry_alerts(sy.EnquiryAlertsIn(emails=["Rajeev@Example.com", "rajeev@example.com"],
                                                             whatsapp=["+91 97111 23456"]), admin=SUPER)
        doc = await sp.save_quick_enquiry(_job())
        await EA.send_enquiry_alerts(doc["kind"], doc)
        listed = await ct.admin_list_contacts(_=SUPER, kind="job")
        return doc, (await db.contact_enquiries.find_one({"id": doc["id"]})), listed

    doc, saved, listed = asyncio.run(go())
    assert saved["phone"] == "+919876543210" and saved["name"] == "Rahul Sharma" and saved["subject"] == "Job enquiry: Telecaller / customer support"
    assert saved["message"] == "I can join from Monday" and saved["status"] == "new"
    assert listed["total"] == 1 and listed["results"][0]["id"] == doc["id"]
    # one email (address saved once, in small letters), reply goes to the visitor
    assert [e["to"] for e in sent["email"]] == ["rajeev@example.com"]
    mail = sent["email"][0]
    assert mail["reply_to"] == "rahul@example.com" and "job enquiry" in mail["subject"] and "Rahul Sharma" in mail["subject"]
    assert "Telecaller" in mail["html"] and "https://wa.me/919876543210" in mail["html"] and "/admin/contacts" in mail["html"]
    # WhatsApp text is one line (template values cannot hold line breaks)
    wa = sent["whatsapp"][0]
    assert wa["to"] == "9711123456" and "\n" not in wa["text"] and "Rahul Sharma" in wa["text"] and "Telecaller" in wa["text"]
    # push only to admins who can open enquiries
    assert sorted(sent["push"][0]["to"]) == ["A2", "S1"]
    assert saved["alerts"]["email"] == "sent" and saved["alerts"]["whatsapp"] == "sent"


def test_visitor_text_cannot_break_the_email(monkeypatch):
    db, sent = _env(monkeypatch)

    async def go():
        await sy.admin_set_enquiry_alerts(sy.EnquiryAlertsIn(emails=["rajeev@example.com"]), admin=SUPER)
        doc = await sp.save_quick_enquiry(sp.QuickEnquiryIn(kind="general", name="<b>Bad</b>\r\nBcc: x@y.com", phone="9876543210",
                                                            message="<script>alert(1)</script> hello"))
        await EA.send_enquiry_alerts(doc["kind"], doc)

    asyncio.run(go())
    mail = sent["email"][0]
    assert "\n" not in mail["subject"] and "\r" not in mail["subject"]
    assert "<script>" not in mail["html"] and "&lt;script&gt;" in mail["html"] and "<b>Bad</b>" not in mail["html"]


def test_checks_on_the_form(monkeypatch):
    db, sent = _env(monkeypatch)

    async def go():
        bad = []
        for kw in (dict(phone="1234567890"), dict(phone="5876543210")):
            with pytest.raises(HTTPException) as ei:
                await sp.save_quick_enquiry(_job(**kw))
            bad.append(ei.value.status_code)
        with pytest.raises(HTTPException):
            await sp.save_quick_enquiry(sp.QuickEnquiryIn(kind="general", name="A", phone="9876543210", message="hi"))
        robot = await sp.save_quick_enquiry(_job(website="http://spam.example"))
        return bad, robot, await db.contact_enquiries.count_documents({})

    bad, robot, count = asyncio.run(go())
    assert bad == [422, 422] and robot is None and count == 0


def test_nothing_set_or_server_not_ready_is_recorded_not_crashed(monkeypatch):
    db, sent = _env(monkeypatch, smtp=False, wa_live=False)

    async def go():
        doc = await sp.save_quick_enquiry(_job())
        first = await EA.send_enquiry_alerts("job", doc)
        await sy.admin_set_enquiry_alerts(sy.EnquiryAlertsIn(emails=["rajeev@example.com"], whatsapp=["9711123456"]), admin=SUPER)
        second = await EA.send_enquiry_alerts("job", doc)
        test = await sy.admin_test_enquiry_alerts(_=SUPER)
        health = await sy.admin_health(_=SUPER)
        return first, second, test, [c for c in health["checks"] if c["key"] == "enquiries"][0]

    first, second, test, line = asyncio.run(go())
    assert (first["email"], first["whatsapp"]) == ("not_set", "not_set")
    assert (second["email"], second["whatsapp"]) == ("no_server_email", "not_live")
    assert sent["email"] == [] and sent["whatsapp"] == []
    assert "not set up" in test["email_text"] and "OTP settings" in test["whatsapp_text"]
    assert line["status"] == "warn" and "not set up on the server" in line["text"]


def test_settings_check_numbers_and_public_chat_number(monkeypatch):
    db, sent = _env(monkeypatch)

    async def go():
        with pytest.raises(HTTPException):
            await sy.admin_set_enquiry_alerts(sy.EnquiryAlertsIn(emails=["not-an-email"]), admin=SUPER)
        with pytest.raises(HTTPException):
            await sy.admin_set_enquiry_alerts(sy.EnquiryAlertsIn(whatsapp=["12345"]), admin=SUPER)
        saved = await sy.admin_set_enquiry_alerts(sy.EnquiryAlertsIn(emails=[" a@b.in ", ""], whatsapp=["919711123456", "9711123456"],
                                                                     chat_number="+91 98100 00000", whatsapp_on=False), admin=SUPER)
        return saved, await sy.public_app_config()

    saved, cfg = asyncio.run(go())
    assert saved["emails"] == ["a@b.in"] and saved["whatsapp"] == ["9711123456"] and saved["whatsapp_on"] is False
    assert cfg["whatsapp_chat"] == "9810000000"


def test_contact_page_and_partner_form_also_alert(monkeypatch):
    db, sent = _env(monkeypatch)

    async def go():
        await sy.admin_set_enquiry_alerts(sy.EnquiryAlertsIn(emails=["rajeev@example.com"]), admin=SUPER)
        doc = await sp._save_partner_lead(sp.PartnerLeadIn(name="Ravi", company="City Motors", phone="9811111111", city="Pune"))
        await EA.send_enquiry_alerts("partner", doc, "partner_leads", False)
        lead = await db.partner_leads.find_one({"id": doc["id"]})
        old = {"id": "OLD1", "name": "Old", "email": "o@x.in", "subject": "Bulk QR", "message": "Need 500", "created_at": None}
        await db.contact_enquiries.insert_one(dict(old))
        contacts = await ct.admin_list_contacts(_=SUPER, kind="contact")
        return lead, contacts

    lead, contacts = asyncio.run(go())
    assert lead["alerts"]["email"] == "sent" and "partner enquiry" in sent["email"][0]["subject"]
    assert "/admin/partners" in sent["email"][0]["html"]
    assert [c["id"] for c in contacts["results"]] == ["OLD1"]       # old contact-page enquiries (no kind) still listed


PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"


def _data_url(raw, mime="application/pdf"):
    import base64
    return f"data:{mime};base64," + base64.b64encode(raw).decode()


def test_job_resume_is_checked_saved_emailed_and_downloadable(monkeypatch):
    db, sent = _env(monkeypatch)

    async def go():
        await sy.admin_set_enquiry_alerts(sy.EnquiryAlertsIn(emails=["rajeev@example.com"]), admin=SUPER)
        doc = await sp.save_quick_enquiry(_job(resume_name="../../My CV<1>.PDF", resume_base64=_data_url(PDF)))
        await EA.send_enquiry_alerts("job", doc)
        listed = (await ct.admin_list_contacts(_=SUPER, kind="job"))["results"][0]
        resp = await ct.admin_contact_resume(doc["id"], _=SUPER)
        return doc, listed, resp

    doc, listed, resp = asyncio.run(go())
    assert doc["resume"]["name"] == "My CV_1_.pdf" and doc["resume"]["mime"] == "application/pdf"
    assert "data" not in listed["resume"]                       # the list never carries the file itself
    att = sent["email"][0]["attachments"]
    assert att and att[0][0] == "My CV_1_.pdf" and att[0][1] == PDF and att[0][2] == "application/pdf"
    assert "Résumé" in sent["email"][0]["html"]
    assert resp.body == PDF and resp.media_type == "application/pdf"
    assert "attachment" in resp.headers["content-disposition"] and resp.headers["x-content-type-options"] == "nosniff"


def test_bad_or_big_resume_is_refused_and_general_enquiry_ignores_it(monkeypatch):
    db, sent = _env(monkeypatch)

    async def go():
        errors = []
        for name, data in (("cv.pdf", _data_url(b"<script>alert(1)</script>", "application/pdf")),   # not really a PDF
                           ("cv.exe", _data_url(b"MZ\x90\x00" + b"0" * 100)),
                           ("cv.pdf", "data:application/pdf;base64,@@not base64@@"),
                           ("big.pdf", _data_url(b"%PDF" + b"0" * (5 * 1024 * 1024)))):
            with pytest.raises(HTTPException) as ei:
                await sp.save_quick_enquiry(_job(resume_name=name, resume_base64=data))
            errors.append(ei.value.status_code)
        general = await sp.save_quick_enquiry(sp.QuickEnquiryIn(kind="general", name="A", phone="9876543210", message="Hello there",
                                                                resume_name="cv.pdf", resume_base64=_data_url(PDF)))
        return errors, general, await db.enquiry_files.count_documents({})

    errors, general, files = asyncio.run(go())
    assert errors == [422, 422, 422, 422]
    assert "resume" not in general and files == 0


def test_website_chat_number_falls_back_to_the_alert_number(monkeypatch):
    db, sent = _env(monkeypatch)

    async def go():
        before = await sy.public_app_config()
        await sy.admin_set_enquiry_alerts(sy.EnquiryAlertsIn(whatsapp=["97111 23456"]), admin=SUPER)
        return before, await sy.public_app_config()

    before, after = asyncio.run(go())
    assert before["whatsapp_chat"] == "" and after["whatsapp_chat"] == "9711123456"
