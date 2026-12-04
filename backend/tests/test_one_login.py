"""One sign-in at a time: signing in on a second phone signs the first one out.

Every sign-in of a customer or distributor account gets a new session id, kept
on the account and put in the token. A token of an earlier sign-in is refused
with 401 and the reason, so the app can sign out and say why. Admin accounts are
not held to this. Accounts that have not signed in since the rule came are left
as they are.
"""
import asyncio
import re
from pathlib import Path

import jwt
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from mongomock_motor import AsyncMongoMockClient

from app import security as sec
from app.config import JWT_ALGORITHM, JWT_SECRET
from app.ratelimit import limiter
from app.routers import auth as A
from app.services import fcm as F
from app.utils import now_utc

run = asyncio.run
PW = "Test@12345"


@pytest.fixture
def env(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    for mod in (A, sec, F):
        monkeypatch.setattr(mod, "db", db)
    monkeypatch.setattr(limiter, "enabled", False)
    monkeypatch.setattr(sec, "SINGLE_LOGIN", True)

    async def no_admin_otp():
        return False
    monkeypatch.setattr(A, "admin_login_otp_on", no_admin_otp)

    async def seed():
        pw = sec.hash_password(PW)
        await db.users.insert_many([
            {"id": "U1", "name": "Sunil Kumar", "email": "sunil@example.com", "phone": "+919811100001", "phone_norm": "919811100001",
             "phone_verified": True, "password_hash": pw, "is_admin": False, "suspended": False, "created_at": now_utc()},
            {"id": "U2", "name": "Dheeraj", "email": "dheeraj@example.com", "phone": "+919811100002", "phone_norm": "919811100002",
             "phone_verified": True, "password_hash": pw, "is_admin": False, "suspended": False, "created_at": now_utc()},
            {"id": "D1", "name": "Delhi Distributor", "email": "dealer@example.com", "phone_norm": "919811100003", "password_hash": pw,
             "is_admin": False, "is_dealer": True, "vendor_id": "V1", "suspended": False, "created_at": now_utc()},
            {"id": "A1", "name": "Rajeev", "email": "admin@example.com", "password_hash": pw, "is_admin": True, "suspended": False, "created_at": now_utc()}])
    run(seed())
    from app import SESSION_REPLACED_CODE, SESSION_REPLACED_TEXT, SessionReplaced, _session_replaced
    app = FastAPI()
    app.include_router(A.router, prefix="/api")
    app.include_router(F.router, prefix="/api")
    app.add_exception_handler(SessionReplaced, _session_replaced)
    return db, TestClient(app), SESSION_REPLACED_CODE, SESSION_REPLACED_TEXT


def sign_in(c, who):
    r = c.post("/api/auth/login", json={"identifier": who, "password": PW})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


def me(c, token):
    return c.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})


def test_signing_in_on_a_second_phone_signs_the_first_one_out(env):
    db, c, code, text = env
    first = sign_in(c, "sunil@example.com")
    assert me(c, first).status_code == 200
    second = sign_in(c, "9811100001")                       # the same account, by mobile number, on another phone
    assert me(c, second).json()["name"] == "Sunil Kumar"
    out = me(c, first)
    assert out.status_code == 401 and out.json() == {"detail": text, "code": code}
    assert isinstance(out.json()["detail"], str)            # older app versions show `detail` as a line of text
    # every other call of the first phone is refused the same way; the second phone is not disturbed
    assert c.post("/api/auth/refresh", headers={"Authorization": f"Bearer {first}"}).json()["code"] == code
    assert me(c, second).status_code == 200
    # signing in again on the first phone takes the account back, and the second phone is out
    third = sign_in(c, "sunil@example.com")
    assert me(c, third).status_code == 200 and me(c, second).json()["code"] == code


def test_another_account_is_not_touched(env):
    db, c, code, text = env
    sunil, dheeraj = sign_in(c, "sunil@example.com"), sign_in(c, "dheeraj@example.com")
    sign_in(c, "sunil@example.com")
    assert me(c, sunil).status_code == 401 and me(c, dheeraj).status_code == 200


def test_opening_the_app_again_is_not_a_new_sign_in(env):
    db, c, code, text = env
    token = sign_in(c, "sunil@example.com")
    fresh = c.post("/api/auth/refresh", headers={"Authorization": f"Bearer {token}"})
    assert fresh.status_code == 200
    new = fresh.json()["access_token"]
    sid = lambda t: jwt.decode(t, JWT_SECRET, algorithms=[JWT_ALGORITHM]).get("sid")      # noqa: E731
    assert sid(new) == sid(token) and sid(token)            # the same sign-in, with more time
    assert me(c, new).status_code == 200 and me(c, token).status_code == 200


def test_a_distributor_is_held_to_it_and_an_admin_is_not(env):
    db, c, code, text = env
    d1 = sign_in(c, "dealer@example.com")
    sign_in(c, "dealer@example.com")
    assert me(c, d1).json().get("code") == code
    a1, a2 = sign_in(c, "admin@example.com"), sign_in(c, "admin@example.com")      # the panel on a computer, the app on a phone
    assert me(c, a1).status_code == 200 and me(c, a2).status_code == 200
    assert "session_id" not in run(db.users.find_one({"id": "A1"}))


def test_phones_signed_in_before_the_rule_stay_in_until_a_new_sign_in(env):
    db, c, code, text = env
    old_a, old_b = sec.create_access_token("U1"), sec.create_access_token("U1")    # tokens of an older app: no session id
    assert me(c, old_a).status_code == 200 and me(c, old_b).status_code == 200
    kept = c.post("/api/auth/refresh", headers={"Authorization": f"Bearer {old_a}"}).json()["access_token"]
    assert me(c, kept).status_code == 200 and me(c, old_b).status_code == 200      # opening the app signs nobody out
    assert "session_id" not in run(db.users.find_one({"id": "U1"}))
    new = sign_in(c, "sunil@example.com")                                          # a sign-in on a third phone
    assert me(c, new).status_code == 200
    assert [me(c, t).status_code for t in (old_a, old_b, kept)] == [401, 401, 401]


def test_the_rule_can_be_switched_off_on_the_server(env, monkeypatch):
    db, c, code, text = env
    first = sign_in(c, "sunil@example.com")
    sign_in(c, "sunil@example.com")
    assert me(c, first).status_code == 401
    monkeypatch.setattr(sec, "SINGLE_LOGIN", False)         # SINGLE_LOGIN=0 in backend/.env
    assert me(c, first).status_code == 200
    again = sign_in(c, "sunil@example.com")
    monkeypatch.setattr(sec, "SINGLE_LOGIN", True)          # switched on again: the latest sign-in is the one that stays
    assert me(c, again).status_code == 200 and me(c, first).status_code == 401


def test_calls_and_alerts_go_only_to_the_phone_that_is_signed_in(env):
    db, c, code, text = env
    push = lambda token, t: c.post("/api/me/push-token", json={"token": t}, headers={"Authorization": f"Bearer {token}"})      # noqa: E731
    tokens = lambda uid: run(db.users.find_one({"id": uid})).get("fcm_tokens")                                                # noqa: E731
    first = sign_in(c, "sunil@example.com")
    assert push(first, "PHONE-A").status_code == 200 and tokens("U1") == ["PHONE-A"]
    second = sign_in(c, "sunil@example.com")
    assert tokens("U1") == ["PHONE-A"]                      # until the new phone has said its own token
    assert push(second, "PHONE-B").status_code == 200 and tokens("U1") == ["PHONE-B"]
    assert push(first, "PHONE-A").status_code == 401 and tokens("U1") == ["PHONE-B"]       # the signed-out phone cannot put itself back
    # someone else signs in on phone B: its token leaves Sunil's account
    dheeraj = sign_in(c, "dheeraj@example.com")
    push(dheeraj, "PHONE-B")
    assert tokens("U2") == ["PHONE-B"] and tokens("U1") == []
    # an admin account keeps every device (computer and phone)
    admin = sign_in(c, "admin@example.com")
    push(admin, "ADMIN-1"); push(admin, "ADMIN-2")
    assert tokens("A1") == ["ADMIN-1", "ADMIN-2"]


def test_a_suspended_account_and_a_bad_token_answer_as_before(env):
    db, c, code, text = env
    token = sign_in(c, "sunil@example.com")
    run(db.users.update_one({"id": "U1"}, {"$set": {"suspended": True}}))
    assert me(c, token).status_code == 403 and me(c, token).json()["detail"] == "Account suspended"
    assert me(c, "not-a-token").json() == {"detail": "Invalid or expired token"}
    assert c.get("/api/auth/me").json() == {"detail": "Missing bearer token"}


def test_every_way_of_signing_in_starts_a_new_session():
    src = Path(A.__file__).read_text(encoding="utf-8")
    made = re.findall(r"create_access_token\(([^\n]*)\)", src)
    assert len(made) == 5                                    # register, password, admin code, refresh, mobile OTP
    assert sum("_start_session(" in call for call in made) == 4 and sum(", sid" in call for call in made) == 1
    assert isinstance(sec.SessionReplaced(), sec.HTTPException)    # code that treats "not signed in" as a guest keeps working
