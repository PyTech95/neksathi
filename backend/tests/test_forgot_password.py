"""Reset password with the email OR the mobile number of the account.

The code goes to what the person typed and to the other one too when the
account has it. It is shown on screen only in demo mode (nothing set up)."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import auth as A
from app.schemas import ForgotPasswordIn, ForgotVerifyIn, LoginIn, ResetPasswordIn
from app.security import hash_password, to_user_out
from app.services import otp as O

forgot = A.forgot_password.__wrapped__
verify = A.forgot_password_verify.__wrapped__
reset = A.reset_password.__wrapped__
login = A.login.__wrapped__

PHONE_USER = {"id": "U1", "name": "Sunil Kumar", "email": "9811111111@phone.neksathi.app", "phone": "+919811111111",
              "phone_norm": "919811111111", "phone_verified": True, "password_hash": "", "is_admin": False}
BOTH_USER = {"id": "U2", "name": "Asha Verma", "email": "asha@example.com", "phone": "+919822222222",
             "phone_norm": "919822222222", "phone_verified": True, "password_hash": hash_password("old-pass"), "is_admin": False}
STAFF = {"id": "U3", "name": "City Motors", "email": "city@example.com", "phone": "9833333333",
         "phone_norm": "919833333333", "password_hash": hash_password("old-pass"), "is_admin": False, "is_dealer": True}


def _db(monkeypatch, *, email_on=False, email_ok=True, sms=None):
    """sms: None = demo (code on screen); "local" = a gateway that sends our
    code; "gateway" = a gateway that makes its own code (MSG91)."""
    db = AsyncMongoMockClient()["test"]
    for mod in (A, O):
        monkeypatch.setattr(mod, "db", db, raising=False)
    sent = {"email": [], "sms": []}

    async def fake_email(to, subject, html, **kw):
        sent["email"].append((to, html))
        return "sent" if (email_on and email_ok) else None
    monkeypatch.setattr(A, "send_email", fake_email)
    monkeypatch.setattr(A, "email_configured", lambda: email_on)

    if sms:
        async def fake_issue(phone_norm, code=None):
            sent["sms"].append((phone_norm, code if sms == "local" else "gateway-made"))
            return {"channel": "sms", "dev_code": None, "live": True}

        async def fake_consume(phone_norm, code):
            return sms == "gateway" and code == "777777"
        monkeypatch.setattr(A, "_issue_phone_otp", fake_issue)
        monkeypatch.setattr(A, "_consume_phone_otp", fake_consume)
    else:
        async def demo():
            return True
        monkeypatch.setattr(O, "_otp_provider_mock", demo)

    asyncio.run(db.users.insert_many([dict(PHONE_USER), dict(BOTH_USER), dict(STAFF)]))
    return db, sent


async def _status(coro):
    try:
        await coro
        return 200
    except HTTPException as e:
        return e.status_code


def test_reset_with_the_mobile_number(monkeypatch):
    db, _ = _db(monkeypatch)

    async def go():
        r = await forgot(request=None, payload=ForgotPasswordIn(identifier="98111 11111"))
        wrong = await _status(verify(request=None, payload=ForgotVerifyIn(identifier="9811111111", code="000000" if r["dev_code"] != "000000" else "111111")))
        v = await verify(request=None, payload=ForgotVerifyIn(identifier="+91 9811111111", code=r["dev_code"]))
        again = await _status(verify(request=None, payload=ForgotVerifyIn(identifier="9811111111", code=r["dev_code"])))
        await reset(request=None, payload=ResetPasswordIn(token=v["reset_ticket"], new_password="new-pass-1"))
        tok = await login(request=None, payload=LoginIn(identifier="9811111111", password="new-pass-1"))
        return r, wrong, again, tok

    r, wrong, again, tok = asyncio.run(go())
    assert r["sent_to"] == "phone" and r["dev_code"] and len(r["dev_code"]) == 6     # demo: on screen
    assert wrong == 400 and again == 400                                            # a wrong code; a code used twice
    assert tok.user.id == "U1" and tok.user.email is None                           # the stand-in email is not shown


def test_code_goes_to_email_and_mobile_with_the_same_code(monkeypatch):
    db, sent = _db(monkeypatch, email_on=True, sms="local")

    async def go():
        by_email = await forgot(request=None, payload=ForgotPasswordIn(email="Asha@Example.com"))      # an older app build
        first = (list(sent["email"]), list(sent["sms"]))
        sent["email"].clear(); sent["sms"].clear()
        by_phone = await forgot(request=None, payload=ForgotPasswordIn(identifier="9822222222"))
        row = await db.password_resets.find_one({"user_id": "U2"})
        v = await verify(request=None, payload=ForgotVerifyIn(identifier="9822222222", code=row["code"]))
        return by_email, first, by_phone, row, v, await db.password_resets.count_documents({"user_id": "U2"})

    by_email, first, by_phone, row, v, rows = asyncio.run(go())
    assert by_email["dev_code"] is None and by_phone["dev_code"] is None            # really sent: never on screen
    assert [e[0] for e in first[0]] == ["asha@example.com"] and first[1][0][0] == "919822222222"
    assert first[1][0][1] in first[0][0][1]                                         # the same code in the email and the SMS
    assert [e[0] for e in sent["email"]] == ["asha@example.com"] and sent["sms"] == [("919822222222", row["code"])]
    assert v["reset_ticket"] and rows == 1                                          # the older request was replaced


def test_gateway_made_sms_code_is_accepted(monkeypatch):
    db, sent = _db(monkeypatch, sms="gateway")

    async def go():
        r = await forgot(request=None, payload=ForgotPasswordIn(identifier="9811111111"))
        v = await verify(request=None, payload=ForgotVerifyIn(identifier="9811111111", code="777777"))
        return r, v

    r, v = asyncio.run(go())
    assert r["dev_code"] is None and sent["email"] == []        # no mail to the stand-in address
    assert v["reset_ticket"]


def test_nothing_leaks(monkeypatch):
    db, sent = _db(monkeypatch, email_on=True, email_ok=False, sms="local")

    async def go():
        unknown = await forgot(request=None, payload=ForgotPasswordIn(identifier="9800000000"))
        failed = await forgot(request=None, payload=ForgotPasswordIn(identifier="city@example.com"))
        bad = [await _status(forgot(request=None, payload=ForgotPasswordIn(identifier=x))) for x in ("12345", "not-an-email@", "")]
        return unknown, failed, bad

    unknown, failed, bad = asyncio.run(go())
    assert unknown == {"ok": True, "email": "919800000000", "sent_to": "phone", "dev_code": None, "expires_in_minutes": 5, "email_sent": False}
    assert failed["dev_code"] is None and failed["email_sent"] is False     # the email server is set up but failed: not on screen
    assert sent["sms"] == []                                                # an unverified number gets no copy of an email reset
    assert bad == [400, 400, 400]


def test_staff_number_set_by_admin_can_reset(monkeypatch):
    """A distributor's number typed by the admin is not "verified", but it is
    the number the OTP login uses too: the code goes to that phone."""
    db, sent = _db(monkeypatch, sms="local")

    async def go():
        await forgot(request=None, payload=ForgotPasswordIn(identifier="9833333333"))
        return await db.password_resets.find_one({"user_id": "U3"})

    row = asyncio.run(go())
    assert row and sent["sms"] == [("919833333333", row["code"])]


def test_stand_in_email_is_hidden():
    assert to_user_out(dict(PHONE_USER)).email is None
    assert to_user_out({**PHONE_USER, "email": "9811111111@phone.neksaathi.app"}).email is None     # the older spelling
    assert to_user_out(dict(BOTH_USER)).email == "asha@example.com"
