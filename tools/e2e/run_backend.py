"""The real Nek Sathi backend on an in-memory database, for end-to-end tests."""
import asyncio, os, sys
os.environ.update(MONGO_URL="mongodb://localhost:27017", DB_NAME="e2e", JWT_SECRET="e2e-secret-e2e-secret-e2e-secret", JWT_ALGORITHM="HS256",
                  ACCESS_TOKEN_EXPIRE_MINUTES="600", REACT_APP_BACKEND_URL="http://127.0.0.1:8765", FRONTEND_URL="http://127.0.0.1:8766")
for k in ("SMTP_HOST", "MSG91_AUTHKEY", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"):
    os.environ.pop(k, None)
import motor.motor_asyncio as M
from mongomock_motor import AsyncMongoMockClient
M.AsyncIOMotorClient = lambda *a, **k: AsyncMongoMockClient(tz_aware=True)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "backend"))
os.chdir(os.path.join(ROOT, "backend"))
from app import app                      # noqa: E402
from app.db import db                    # noqa: E402
from app.ratelimit import limiter        # noqa: E402
from app.security import hash_password   # noqa: E402
from app.utils import now_utc            # noqa: E402
limiter.enabled = False

TAGS = ["person", "kid", "patient", "staff", "pet", "bag", "luggage", "keys", "phone", "laptop", "door"]


async def seed():
    now = now_utc()
    pw = hash_password("Test@12345")
    await db.users.insert_many([
        {"id": "ADM", "email": "admin@e2e.in", "name": "Admin One", "phone": "+919000000001", "phone_norm": "919000000001", "phone_verified": True,
         "password_hash": pw, "is_admin": True, "is_super_admin": True, "suspended": False, "created_at": now},
        {"id": "DU1", "email": "dealer@e2e.in", "name": "Dealer One", "phone": "+919000000002", "phone_norm": "919000000002", "phone_verified": True,
         "password_hash": pw, "is_admin": False, "is_dealer": True, "vendor_id": "V1", "suspended": False, "created_at": now}])
    await db.vendors.insert_one({"id": "V1", "name": "City Motors", "active": True, "phone": "+919000000002", "city": "Gurugram", "created_at": now, "user_id": "DU1"})
    await db.plans.insert_many([
        {"id": "PC", "code": "car1", "name": "Car 1 year", "price_cents": 59900, "currency": "INR", "interval": "year", "validity_days": 365, "vehicle_limit": 1, "sticker_count": 3, "features": ["Wrong parking alert"], "active": True, "popular": True, "applies_to": ["car"], "services": []},
        {"id": "PB", "code": "bike1", "name": "Bike 1 year", "price_cents": 29900, "currency": "INR", "interval": "year", "validity_days": 365, "vehicle_limit": 1, "features": [], "active": True, "applies_to": ["bike"], "services": []}])
    await db.tag_plans.insert_many([{"id": "T" + t, "tag_type": t, "name": "1 year", "price_cents": 9900, "validity_days": 365, "active": True, "features": []} for t in TAGS])
    await db.service_plans.insert_many([
        {"id": "SF", "name": "Family safety pack", "services": ["family", "zones"], "price_cents": 19900, "validity_days": 365, "active": True, "features": [], "sort": 0},
        {"id": "SA", "name": "All safety", "services": ["theft", "family", "zones", "sos_plus", "road"], "price_cents": 29900, "validity_days": 365, "active": True, "features": [], "sort": 1}])
    await db.app_settings.insert_one({"_id": "money", "wallet_enforced": True})

asyncio.run(seed())
import uvicorn                           # noqa: E402
uvicorn.run(app, host="127.0.0.1", port=8765, log_level="warning")
