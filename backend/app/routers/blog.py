"""Content: blog posts and social media links.

An admin with the "content" right writes posts and sets the social links; the
public website shows published posts at /blog and the links in its footer.
A post body is plain text (blank line = new paragraph, "## " = heading,
"- " = bullet). It is never rendered as HTML, so nothing unsafe can be posted.
"""
from __future__ import annotations

import re
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.db import db
from app.ratelimit import rate_limit
from app.security import require_admin
from app.utils import new_id, now_utc

router = APIRouter()

SOCIAL_KEYS = ["facebook", "instagram", "youtube", "x", "linkedin", "whatsapp"]
MAX_COVER_CHARS = 700_000          # about 500 KB as a data URL


class PostIn(BaseModel):
    title: str = Field(min_length=3, max_length=140)
    excerpt: Optional[str] = Field(default=None, max_length=300)
    body: str = Field(min_length=1, max_length=40_000)
    cover_image: Optional[str] = None          # data:image/... or an https:// address
    tags: List[str] = []
    status: Literal["draft", "published"] = "draft"


class SocialIn(BaseModel):
    facebook: Optional[str] = None
    instagram: Optional[str] = None
    youtube: Optional[str] = None
    x: Optional[str] = None
    linkedin: Optional[str] = None
    whatsapp: Optional[str] = None


def _slugify(title: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (title or "").lower()).strip("-")
    return s[:70] or "post"


async def _unique_slug(title: str, keep_id: Optional[str] = None) -> str:
    base = _slugify(title)
    slug, n = base, 2
    while True:
        other = await db.blog_posts.find_one({"slug": slug})
        if not other or other["id"] == keep_id:
            return slug
        slug, n = f"{base}-{n}", n + 1


def _clean_cover(v: Optional[str]) -> Optional[str]:
    v = (v or "").strip()
    if not v:
        return None
    if not (v.startswith("data:image/") or v.startswith("https://")):
        raise HTTPException(400, "The cover must be a picture you upload or an https:// address.")
    if len(v) > MAX_COVER_CHARS:
        raise HTTPException(400, "The cover picture is too large. Use a picture under 500 KB.")
    return v


def _clean_tags(tags: List[str]) -> List[str]:
    out = []
    for t in tags or []:
        t = " ".join(str(t).split())[:30]
        if t and t.lower() not in [x.lower() for x in out]:
            out.append(t)
    return out[:8]


def _post_out(p: dict, full: bool = True) -> dict:
    out = {"id": p["id"], "slug": p["slug"], "title": p["title"], "excerpt": p.get("excerpt"),
           "cover_image": p.get("cover_image"), "tags": p.get("tags") or [], "status": p.get("status", "draft"),
           "author_name": p.get("author_name"), "published_at": p.get("published_at"),
           "created_at": p.get("created_at"), "updated_at": p.get("updated_at")}
    if full:
        out["body"] = p.get("body") or ""
    return out


# --------------------------------------------------------------------------- admin (content right)
@router.get("/admin/blog/posts")
async def admin_posts(_: dict = Depends(require_admin)):
    items = []
    async for p in db.blog_posts.find({}).sort("created_at", -1).limit(500):
        items.append(_post_out(p))
    return {"count": len(items), "items": items}


@router.post("/admin/blog/posts")
async def admin_post_create(body: PostIn, admin: dict = Depends(require_admin)):
    now = now_utc()
    title = " ".join(body.title.split())
    doc = {"id": new_id(), "slug": await _unique_slug(title), "title": title,
           "excerpt": (body.excerpt or "").strip() or None, "body": body.body.strip(),
           "cover_image": _clean_cover(body.cover_image), "tags": _clean_tags(body.tags), "status": body.status,
           "author_id": admin.get("id"), "author_name": admin.get("name"),
           "published_at": now if body.status == "published" else None, "created_at": now, "updated_at": now}
    await db.blog_posts.insert_one(dict(doc))
    return _post_out(doc)


@router.put("/admin/blog/posts/{post_id}")
async def admin_post_update(post_id: str, body: PostIn, _: dict = Depends(require_admin)):
    p = await db.blog_posts.find_one({"id": post_id})
    if not p:
        raise HTTPException(404, "Post not found")
    title = " ".join(body.title.split())
    upd = {"title": title, "excerpt": (body.excerpt or "").strip() or None, "body": body.body.strip(),
           "cover_image": _clean_cover(body.cover_image), "tags": _clean_tags(body.tags), "status": body.status,
           "updated_at": now_utc()}
    if body.status == "published" and not p.get("published_at"):
        upd["published_at"] = now_utc()
    if p.get("status") != "published":
        # The address can still change while the post has never been public.
        upd["slug"] = await _unique_slug(title, keep_id=post_id)
    await db.blog_posts.update_one({"id": post_id}, {"$set": upd})
    return _post_out({**p, **upd})


@router.delete("/admin/blog/posts/{post_id}")
async def admin_post_delete(post_id: str, _: dict = Depends(require_admin)):
    r = await db.blog_posts.delete_one({"id": post_id})
    if r.deleted_count == 0:
        raise HTTPException(404, "Post not found")
    return {"ok": True}


def _clean_link(v: Optional[str]) -> Optional[str]:
    v = (v or "").strip()
    if not v:
        return None
    if not v.startswith("https://") or len(v) > 300 or " " in v:
        raise HTTPException(400, "Each link must start with https:// and have no spaces.")
    return v


@router.get("/admin/social")
async def admin_social(_: dict = Depends(require_admin)):
    s = await db.app_settings.find_one({"_id": "social"}) or {}
    return {k: s.get(k) for k in SOCIAL_KEYS}


@router.put("/admin/social")
async def admin_social_save(body: SocialIn, _: dict = Depends(require_admin)):
    links = {k: _clean_link(getattr(body, k)) for k in SOCIAL_KEYS}
    await db.app_settings.update_one({"_id": "social"}, {"$set": links}, upsert=True)
    return links


# --------------------------------------------------------------------------- public website
@router.get("/blog/posts")
@rate_limit("60/minute")
async def public_posts(request: Request, limit: int = 30):
    items = []
    async for p in db.blog_posts.find({"status": "published"}).sort("published_at", -1).limit(max(1, min(limit, 60))):
        items.append(_post_out(p, full=False))
    return {"count": len(items), "items": items}


@router.get("/blog/posts/{slug}")
@rate_limit("60/minute")
async def public_post(request: Request, slug: str):
    p = await db.blog_posts.find_one({"slug": slug, "status": "published"})
    if not p:
        raise HTTPException(404, "Post not found")
    return _post_out(p)


@router.get("/social-links")
@rate_limit("60/minute")
async def public_social(request: Request):
    s = await db.app_settings.find_one({"_id": "social"}) or {}
    return {k: s[k] for k in SOCIAL_KEYS if s.get(k)}
