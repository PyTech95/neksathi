"""Unit tests for sign-up de-duplication (email AND phone) and the
verify-at-signup proof that marks a new account phone-verified."""
import asyncio
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

import server  # noqa: F401 — wires the FastAPI app + slowapi limiter so auth imports cleanly
from app.routers import auth
from app.utils import now_utc


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(auth, "db", db)
    return db


def test_signup_available_when_fresh(monkeypatch):
    _db(monkeypatch)
    # No existing users -> no exception.
    asyncio.run(auth._assert_signup_available("new@x.com", "919812345678"))


def test_duplicate_email_blocked(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        await db.users.insert_one({"id": "u1", "email": "a@x.com", "phone_norm": "919811111111"})
        with pytest.raises(HTTPException) as ei:
            await auth._assert_signup_available("a@x.com", "919899999999")  # same email, new phone
        return ei.value

    ex = asyncio.run(run())
    assert ex.status_code == 409 and "email" in ex.detail.lower()


def test_duplicate_phone_blocked(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        await db.users.insert_one({"id": "u1", "email": "a@x.com", "phone_norm": "919811111111"})
        with pytest.raises(HTTPException) as ei:
            await auth._assert_signup_available("brand-new@x.com", "919811111111")  # new email, same phone
        return ei.value

    ex = asyncio.run(run())
    assert ex.status_code == 409 and ("mobile" in ex.detail.lower() or "phone" in ex.detail.lower())


def test_phone_proof_absent_is_unverified(monkeypatch):
    _db(monkeypatch)
    assert asyncio.run(auth._consume_signup_phone_proof("919812345678")) is False


def test_phone_proof_valid_marks_verified_and_consumes(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        await db.signup_verified_phones.insert_one(
            {"phone": "919812345678", "expires_at": now_utc() + timedelta(minutes=10)})
        first = await auth._consume_signup_phone_proof("919812345678")
        left = await db.signup_verified_phones.count_documents({"phone": "919812345678"})
        # second call: proof already consumed -> unverified
        second = await auth._consume_signup_phone_proof("919812345678")
        return first, left, second

    first, left, second = asyncio.run(run())
    assert first is True
    assert left == 0           # consumed
    assert second is False


def test_phone_proof_expired_is_unverified(monkeypatch):
    db = _db(monkeypatch)

    async def run():
        await db.signup_verified_phones.insert_one(
            {"phone": "919812345678", "expires_at": now_utc() - timedelta(minutes=1)})
        res = await auth._consume_signup_phone_proof("919812345678")
        left = await db.signup_verified_phones.count_documents({"phone": "919812345678"})
        return res, left

    res, left = asyncio.run(run())
    assert res is False
    assert left == 0           # stale proof cleaned up even though unverified
