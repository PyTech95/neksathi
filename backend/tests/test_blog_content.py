"""Content admin: blog posts (draft / published) and social links, and what the
public website can see."""
import asyncio

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient

from app.routers import blog
from app.security import admin_can_call

CONTENT = {"id": "A3", "name": "Anita Sharma", "is_admin": True, "admin_role": "staff", "admin_perms": ["content"]}
raw = lambda fn: getattr(fn, "__wrapped__", fn)      # the function under the rate limiter


def _db(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(blog, "db", db)
    return db


def test_only_the_content_right_reaches_the_blog_apis():
    assert admin_can_call(CONTENT, "/api/admin/blog/posts", "POST")
    assert admin_can_call(CONTENT, "/api/admin/social", "PUT")
    qr = {"id": "A1", "is_admin": True, "admin_role": "staff", "admin_perms": ["qr"]}
    assert not admin_can_call(qr, "/api/admin/blog/posts", "GET")
    assert not admin_can_call(CONTENT, "/api/admin/users", "GET")


def test_draft_is_hidden_and_published_post_is_public(monkeypatch):
    db = _db(monkeypatch)

    async def go():
        draft = await blog.admin_post_create(blog.PostIn(title="  5 ways a QR keeps  your car safe ", body="First para.\n\n## Tips\n- one\n- two",
                                                         tags=["Safety", "safety", " Car  QR "]), admin=CONTENT)
        pub0 = await raw(blog.public_posts)(None, limit=30)
        try:
            await raw(blog.public_post)(None, draft["slug"])
            hidden = None
        except HTTPException as e:
            hidden = e.status_code
        live = await blog.admin_post_update(draft["id"], blog.PostIn(title="5 ways a QR keeps your car safe", excerpt="Short summary",
                                                                     body="First para.", status="published"), _=CONTENT)
        again = await blog.admin_post_create(blog.PostIn(title="5 ways a QR keeps your car safe", body="Second post", status="published"), admin=CONTENT)
        pub = await raw(blog.public_posts)(None, limit=30)
        one = await raw(blog.public_post)(None, live["slug"])
        # a published post keeps its address when the title changes
        renamed = await blog.admin_post_update(live["id"], blog.PostIn(title="A brand new title", body="x", status="published"), _=CONTENT)
        await blog.admin_post_delete(again["id"], _=CONTENT)
        return draft, pub0, hidden, live, again, pub, one, renamed, await db.blog_posts.count_documents({})

    draft, pub0, hidden, live, again, pub, one, renamed, left = asyncio.run(go())
    assert draft["title"] == "5 ways a QR keeps your car safe" and draft["slug"] == "5-ways-a-qr-keeps-your-car-safe"
    assert draft["tags"] == ["Safety", "Car QR"] and draft["status"] == "draft" and draft["author_name"] == "Anita Sharma"
    assert pub0["count"] == 0 and hidden == 404
    assert live["status"] == "published" and live["published_at"] is not None
    assert again["slug"] == "5-ways-a-qr-keeps-your-car-safe-2"
    assert pub["count"] == 2 and "body" not in pub["items"][0]
    assert one["body"] == "First para." and one["excerpt"] == "Short summary"
    assert renamed["slug"] == live["slug"] and left == 1


def test_cover_and_social_link_rules(monkeypatch):
    _db(monkeypatch)

    async def go():
        out = []
        for cover in ("javascript:alert(1)", "http://insecure.example/a.jpg", "data:image/jpeg;base64," + "A" * 800_000):
            try:
                await blog.admin_post_create(blog.PostIn(title="Cover test", body="x", cover_image=cover), admin=CONTENT)
                out.append(None)
            except HTTPException as e:
                out.append(e.status_code)
        ok = await blog.admin_post_create(blog.PostIn(title="Cover ok", body="x", cover_image="data:image/png;base64,AAAA"), admin=CONTENT)
        try:
            await blog.admin_social_save(blog.SocialIn(instagram="instagram.com/neksathi"), _=CONTENT)
            bad = None
        except HTTPException as e:
            bad = e.status_code
        saved = await blog.admin_social_save(blog.SocialIn(instagram="https://instagram.com/neksathi", youtube=" https://youtube.com/@neksathi "), _=CONTENT)
        return out, ok, bad, saved, await raw(blog.public_social)(None), await blog.admin_social(_=CONTENT)

    out, ok, bad, saved, public, admin_view = asyncio.run(go())
    assert out == [400, 400, 400] and ok["cover_image"].startswith("data:image/png")
    assert bad == 400 and saved["youtube"] == "https://youtube.com/@neksathi"
    assert public == {"instagram": "https://instagram.com/neksathi", "youtube": "https://youtube.com/@neksathi"}
    assert admin_view["facebook"] is None and set(admin_view) == set(blog.SOCIAL_KEYS)
