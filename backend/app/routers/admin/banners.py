"""Pictures in the slider on the app's Home screen, managed by the Super Admin.

  * a banner is one wide picture, an optional place it opens when it is
    tapped, and optional first and last days;
  * the app reads the live ones from /public/home-banners (no login needed)
    and gets each picture from its own link, so the list stays small and a
    phone keeps the pictures it has already seen;
  * one switch says whether the app's own ready-made slides (QR price, safety
    pack, activate, refer) are shown after the admin's banners.

Nothing here can stop SOS, scanning or calls: if the list cannot be read the
app simply shows its own slides.
"""
from __future__ import annotations

import base64
import io
import re
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from app.db import db
from app.security import require_super_admin
from app.utils import new_id, now_utc
from app.routers.admin.system import _aware, _day, _iso

router = APIRouter()

MAX_BANNERS = 12
MAX_IMAGE_BYTES = 600_000          # the admin page shrinks a picture to about 150 KB before sending
MIN_WIDTH = 600
_HEAD = re.compile(r"^data:image/(jpeg|png|webp);base64,", re.I)
_FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}
_IN_APP = re.compile(r"/[A-Za-z0-9/_\-?=&%.]*")
_WEB = re.compile(r"https://[^\s<>\"'\\]+", re.I)


class BannerIn(BaseModel):
    # What the picture says. Read aloud by a screen reader; also the admin's own label.
    title: str = Field(min_length=2, max_length=80)
    # A data URI (JPEG, PNG or WebP). May be left out when changing a banner: the picture stays.
    image: Optional[str] = None
    # Where a tap goes: empty, a place in the app ("/shop"), or a web address ("https://…").
    link: Optional[str] = Field(default=None, max_length=300)
    starts_on: Optional[str] = None
    ends_on: Optional[str] = None
    active: bool = True


class OrderIn(BaseModel):
    ids: List[str] = Field(min_length=1, max_length=MAX_BANNERS)


class SettingsIn(BaseModel):
    builtin: bool = True


def _read_image(data_uri: str) -> dict:
    """Check the picture really is one, and keep what is needed to serve it."""
    m = _HEAD.match(data_uri or "")
    if not m:
        raise HTTPException(400, "The picture must be a JPEG, PNG or WebP file.")
    try:
        raw = base64.b64decode(data_uri[m.end():], validate=True)
    except Exception:
        raise HTTPException(400, "The picture could not be read. Please choose it again.")
    if len(raw) > MAX_IMAGE_BYTES:
        raise HTTPException(400, "The picture is too large. Please use one under 600 KB.")
    try:
        from PIL import Image
        with Image.open(io.BytesIO(raw)) as im:
            fmt, (w, h) = im.format, im.size
            im.verify()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "The picture could not be read. Please choose it again.")
    if fmt not in _FORMATS:
        raise HTTPException(400, "The picture must be a JPEG, PNG or WebP file.")
    if w < MIN_WIDTH:
        raise HTTPException(400, f"The picture is too small. It should be at least {MIN_WIDTH} pixels wide (best: 1280 × 720).")
    if h > w:
        raise HTTPException(400, "The picture is tall. A banner is a wide picture (best: 1280 × 720).")
    return {"image_b64": base64.b64encode(raw).decode("ascii"), "mime": _FORMATS[fmt], "bytes": len(raw), "w": int(w), "h": int(h)}


def _clean_link(v: Optional[str]) -> Optional[str]:
    v = (v or "").strip()
    if not v:
        return None
    if v.startswith("/") and not v.startswith("//") and _IN_APP.fullmatch(v):
        return v
    if _WEB.fullmatch(v):
        return v
    raise HTTPException(400, "The link is a place in the app like /shop, or a web address that starts with https://")


def _fields(body: BannerIn) -> dict:
    title = re.sub(r"\s+", " ", body.title).strip()
    if len(title) < 2:
        raise HTTPException(400, "Write what the banner says.")
    a, b = _day(body.starts_on), _day(body.ends_on, end=True)
    if a and b and b <= a:
        raise HTTPException(400, "The last day is before the first day.")
    return {"title": title, "link": _clean_link(body.link), "starts_at": a, "ends_at": b,
            "starts_on": (body.starts_on or "").strip() or None, "ends_on": (body.ends_on or "").strip() or None,
            "active": bool(body.active)}


def _state(b: dict) -> str:
    now = now_utc()
    if not b.get("active"):
        return "off"
    if b.get("starts_at") and _aware(b["starts_at"]) > now:
        return "not_started"
    if b.get("ends_at") and _aware(b["ends_at"]) <= now:
        return "ended"
    return "live"


def _version(b: dict) -> int:
    d = _aware(b.get("image_at") or b.get("created_at"))
    return int(d.timestamp()) if d else 0


def _image_path(b: dict) -> str:
    """Path under /api of the picture. The number changes when the picture does."""
    return f"/public/home-banners/{b['id']}/image?v={_version(b)}"


def _admin_out(b: dict) -> dict:
    return {"id": b["id"], "title": b["title"], "link": b.get("link"), "image": _image_path(b),
            "w": b.get("w"), "h": b.get("h"), "bytes": b.get("bytes"), "order": int(b.get("order") or 0),
            "starts_on": b.get("starts_on"), "ends_on": b.get("ends_on"), "active": bool(b.get("active")),
            "state": _state(b), "created_at": _iso(b.get("created_at"))}


_NO_IMAGE = {"image_b64": 0}


async def _all() -> list:
    return [b async for b in db.home_banners.find({}, _NO_IMAGE).sort([("order", 1), ("created_at", 1)]).limit(50)]


async def _builtin() -> bool:
    s = (await db.app_settings.find_one({"_id": "home_banners"})) or {}
    return bool(s.get("builtin", True))


# ------------------------------------------------------------------ the app
@router.get("/public/home-banners")
async def public_home_banners():
    """The banners that are live now, in the admin's order."""
    items = [{"id": b["id"], "title": b["title"], "link": b.get("link"), "image": _image_path(b), "w": b.get("w"), "h": b.get("h")}
             for b in await _all() if _state(b) == "live"]
    return {"items": items, "builtin": await _builtin()}


@router.get("/public/home-banners/{banner_id}/image")
async def public_home_banner_image(banner_id: str):
    b = await db.home_banners.find_one({"id": banner_id}, {"image_b64": 1, "mime": 1})
    if not b or not b.get("image_b64"):
        raise HTTPException(404, "Banner not found")
    # The link carries a number that changes with the picture, so a phone may keep it for good.
    return Response(content=base64.b64decode(b["image_b64"]), media_type=b.get("mime") or "image/jpeg",
                    headers={"Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"})


# ---------------------------------------------------------------- the admin
@router.get("/admin/home-banners")
async def admin_home_banners(_: dict = Depends(require_super_admin)):
    return {"items": [_admin_out(b) for b in await _all()], "builtin": await _builtin(), "max": MAX_BANNERS}


@router.post("/admin/home-banners")
async def admin_home_banner_create(body: BannerIn, admin: dict = Depends(require_super_admin)):
    if not (body.image or "").strip():
        raise HTTPException(400, "Choose the picture for this banner.")
    if await db.home_banners.count_documents({}) >= MAX_BANNERS:
        raise HTTPException(400, f"You can keep up to {MAX_BANNERS} banners. Delete one you no longer need.")
    doc = {**_fields(body), **_read_image(body.image.strip())}
    last = await db.home_banners.find_one({}, {"order": 1}, sort=[("order", -1)])
    now = now_utc()
    doc.update({"id": new_id(), "order": int((last or {}).get("order") or 0) + 1, "created_at": now, "image_at": now,
                "created_by_name": admin.get("name")})
    await db.home_banners.insert_one(dict(doc))
    return _admin_out(doc)


@router.put("/admin/home-banners/settings")
async def admin_home_banner_settings(body: SettingsIn, _: dict = Depends(require_super_admin)):
    await db.app_settings.update_one({"_id": "home_banners"}, {"$set": {"builtin": bool(body.builtin)}}, upsert=True)
    return {"ok": True, "builtin": bool(body.builtin)}


@router.post("/admin/home-banners/order")
async def admin_home_banner_order(body: OrderIn, _: dict = Depends(require_super_admin)):
    """Put the banners in this order. Any banner not named keeps its place after them."""
    known = [b["id"] for b in await _all()]
    named = [i for i in dict.fromkeys(body.ids) if i in known]
    if not named:
        raise HTTPException(400, "No such banner.")
    for n, bid in enumerate(named + [i for i in known if i not in named], start=1):
        await db.home_banners.update_one({"id": bid}, {"$set": {"order": n}})
    return {"ok": True, "items": [_admin_out(b) for b in await _all()]}


@router.put("/admin/home-banners/{banner_id}")
async def admin_home_banner_update(banner_id: str, body: BannerIn, _: dict = Depends(require_super_admin)):
    b = await db.home_banners.find_one({"id": banner_id}, _NO_IMAGE)
    if not b:
        raise HTTPException(404, "Banner not found")
    doc = _fields(body)
    if (body.image or "").strip():
        doc.update(_read_image(body.image.strip()))
        doc["image_at"] = now_utc()
    await db.home_banners.update_one({"id": banner_id}, {"$set": doc})
    return _admin_out({**b, **doc})


@router.delete("/admin/home-banners/{banner_id}")
async def admin_home_banner_delete(banner_id: str, _: dict = Depends(require_super_admin)):
    r = await db.home_banners.delete_one({"id": banner_id})
    if not r.deleted_count:
        raise HTTPException(404, "Banner not found")
    return {"ok": True, "deleted": True}
