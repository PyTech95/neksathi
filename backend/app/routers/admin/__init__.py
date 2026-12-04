"""Admin surface — combines the admin submodule routers into one router."""
from __future__ import annotations

from fastapi import APIRouter

from app.routers.admin import users, qr, telco, content, dashboard, team, referrals, intruder_share, security_center, customers, partners, tools, system, packets, banners, notify_rules

router = APIRouter()
router.include_router(users.router)
router.include_router(packets.router)     # print jobs, boxes, packets (before qr: more specific paths)
router.include_router(qr.router)
router.include_router(telco.router)
router.include_router(content.router)
router.include_router(dashboard.router)
router.include_router(team.router)
router.include_router(referrals.router)
router.include_router(intruder_share.router)
router.include_router(security_center.router)
router.include_router(tools.router)        # before customers: /admin/users/export.csv must not be read as a user id
router.include_router(customers.router)
router.include_router(partners.router)
router.include_router(system.router)
router.include_router(notify_rules.router)   # which messages go out, and the WhatsApp gateway
router.include_router(banners.router)     # pictures in the Home slider
