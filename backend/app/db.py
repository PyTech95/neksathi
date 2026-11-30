"""MongoDB (Motor) client + database handle."""
from __future__ import annotations

from motor.motor_asyncio import AsyncIOMotorClient

from app.config import MONGO_URL, DB_NAME

# tz_aware=True: datetimes read back from Mongo are timezone-aware UTC, so the API
# serialises them as ISO with a UTC offset (…+00:00). Without this, Mongo returns
# NAIVE datetimes and the app's `new Date(created_at)` reads them as *local* time —
# the cause of alert/timeline/notification times being off by the viewer's UTC
# offset (e.g. 5h30m in IST). The codebase already stores aware times via
# utils.now_utc() and coerces with _aware(), so this is a safe, single-point fix.
client = AsyncIOMotorClient(MONGO_URL, tz_aware=True)
db = client[DB_NAME]
