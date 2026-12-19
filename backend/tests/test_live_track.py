"""P3 — public live-tracking link: /live/<token> returns the sharer's latest
location, and SOS reuses/creates a share. Offline (mongomock)."""
import asyncio
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

import app.routers.scan_public as sp
import app.routers.safety as sf
from app.utils import _aware, now_utc


def test_public_live_track_active_expired_missing(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(sp, "db", db)

    async def run():
        await db.users.insert_one({"id": "U1", "name": "Ravi"})
        await db.user_locations.update_one(
            {"user_id": "U1"}, {"$set": {"latitude": 28.6, "longitude": 77.2, "speed_kmh": 12}}, upsert=True)
        await db.live_shares.insert_many([
            {"id": "s1", "user_id": "U1", "token": "GOOD", "active": True,
             "expires_at": _aware(now_utc()) + timedelta(hours=1)},
            {"id": "s2", "user_id": "U1", "token": "OLD", "active": True,
             "expires_at": _aware(now_utc()) - timedelta(hours=1)}])
        ok = await sp.public_live_track("GOOD")
        exp_err = miss_err = None
        try:
            await sp.public_live_track("OLD")
        except HTTPException as e:
            exp_err = e.status_code
        try:
            await sp.public_live_track("NOPE")
        except HTTPException as e:
            miss_err = e.status_code
        return ok, exp_err, miss_err

    ok, exp_err, miss_err = asyncio.run(run())
    assert ok["latitude"] == 28.6 and ok["name"] == "Ravi"
    assert exp_err == 410      # expired
    assert miss_err == 404     # unknown token


def test_ensure_live_share_reuses_then_creates(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(sf, "db", db)
    monkeypatch.setenv("FRONTEND_URL", "https://neksathi.in")

    async def run():
        u1 = await sf._ensure_live_share_link("U1", "SOS")
        u1b = await sf._ensure_live_share_link("U1", "SOS")   # reuse same active share
        n = await db.live_shares.count_documents({"user_id": "U1"})
        return u1, u1b, n

    u1, u1b, n = asyncio.run(run())
    assert u1.startswith("https://neksathi.in/live/")
    assert u1 == u1b     # reused, not a second share
    assert n == 1


def test_ensure_live_share_no_base(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(sf, "db", db)
    for k in ("FRONTEND_URL", "PUBLIC_WEB_URL", "PUBLIC_APP_URL"):
        monkeypatch.delenv(k, raising=False)
    out = asyncio.run(sf._ensure_live_share_link("U1"))
    assert out == ""     # no public base → no link, nothing breaks
