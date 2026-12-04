"""Banners in the Home slider: the Super Admin adds a wide picture, says where
it goes and for which days; the app gets only the live ones, in order, and each
picture from its own link."""
import asyncio
import base64
import io
from datetime import timedelta

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient
from PIL import Image

from app import security
from app.routers.admin import banners as B

SUPER = {"id": "S1", "name": "Owner", "is_admin": True}


def picture(w=1200, h=500, fmt="JPEG", color=(200, 30, 60)):
    buf = io.BytesIO()
    Image.new("RGB", (w, h), color).save(buf, fmt)
    mime = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}[fmt]
    return f"data:{mime};base64," + base64.b64encode(buf.getvalue()).decode()


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(B, "db", d)
    return d


def _refused(coro):
    try:
        asyncio.run(coro)
    except HTTPException as e:
        return e.status_code, str(e.detail)
    return None


def test_a_banner_is_added_listed_and_its_picture_is_served(db):
    async def go():
        made = await B.admin_home_banner_create(B.BannerIn(title="  Diwali   offer: 20% off ", image=picture(), link="/shop"), SUPER)
        admin = await B.admin_home_banners(SUPER)
        app = await B.public_home_banners()
        img = await B.public_home_banner_image(made["id"])
        return made, admin, app, img

    made, admin, app, img = asyncio.run(go())
    assert made["title"] == "Diwali offer: 20% off" and made["state"] == "live" and (made["w"], made["h"]) == (1200, 500)
    assert admin["builtin"] is True and admin["max"] == 40 and admin["max_bytes"] == 3_000_000 and [b["id"] for b in admin["items"]] == [made["id"]]
    assert "image_b64" not in admin["items"][0]                       # the list never carries the picture itself
    assert app["builtin"] is True and app["items"] == [{"id": made["id"], "title": "Diwali offer: 20% off", "link": "/shop",
                                                        "image": made["image"], "w": 1200, "h": 500}]
    assert made["image"].startswith(f"/public/home-banners/{made['id']}/image?v=")
    assert img.media_type == "image/jpeg" and img.body[:2] == b"\xff\xd8"
    assert "immutable" in img.headers["cache-control"] and img.headers["x-content-type-options"] == "nosniff"


def test_only_a_real_wide_picture_is_taken(db):
    ok = B.BannerIn(title="Offer", image=picture())
    svg = "data:image/svg+xml;base64," + base64.b64encode(b"<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>").decode()
    fake = "data:image/jpeg;base64," + base64.b64encode(b"this is not a picture at all").decode()
    big = "data:image/png;base64," + base64.b64encode(b"\x89PNG" + b"0" * 700_000).decode()
    cases = {
        "no picture": B.BannerIn(title="Offer"),
        "svg": ok.model_copy(update={"image": svg}),
        "not a picture": ok.model_copy(update={"image": fake}),
        "not base64": ok.model_copy(update={"image": "data:image/jpeg;base64,@@@@"}),
        "too large": ok.model_copy(update={"image": big}),
        "too small": ok.model_copy(update={"image": picture(400, 200)}),
        "tall": ok.model_copy(update={"image": picture(700, 1200)}),
    }
    for name, body in cases.items():
        r = _refused(B.admin_home_banner_create(body, SUPER))
        assert r and r[0] == 400, name
    assert asyncio.run(db.home_banners.count_documents({})) == 0
    for fmt in ("PNG", "WEBP"):
        made = asyncio.run(B.admin_home_banner_create(ok.model_copy(update={"image": picture(fmt=fmt)}), SUPER))
        assert asyncio.run(B.public_home_banner_image(made["id"])).media_type == {"PNG": "image/png", "WEBP": "image/webp"}[fmt]


def test_the_link_is_a_place_in_the_app_or_an_https_address(db):
    def make(link):
        return B.admin_home_banner_create(B.BannerIn(title="Offer", image=picture(), link=link), SUPER)

    for good, kept in (("/shop?add=car", "/shop?add=car"), (" https://neksathi.in/offers ", "https://neksathi.in/offers"), ("", None), (None, None)):
        assert asyncio.run(make(good))["link"] == kept
    for bad in ("javascript:alert(1)", "//evil.example", "http://neksathi.in", "shop", "/shop<script>", "https://a b.com", "tel:100"):
        r = _refused(make(bad))
        assert r and r[0] == 400 and "https://" in r[1], bad


def test_the_app_gets_only_live_banners_in_the_admins_order(db):
    async def go():
        a = await B.admin_home_banner_create(B.BannerIn(title="First", image=picture()), SUPER)
        b = await B.admin_home_banner_create(B.BannerIn(title="Second", image=picture()), SUPER)
        c = await B.admin_home_banner_create(B.BannerIn(title="Third", image=picture()), SUPER)
        await B.admin_home_banner_create(B.BannerIn(title="Off", image=picture(), active=False), SUPER)
        await B.admin_home_banner_create(B.BannerIn(title="Next year", image=picture(), starts_on="2099-01-01"), SUPER)
        await B.admin_home_banner_create(B.BannerIn(title="Last year", image=picture(), ends_on="2020-01-01"), SUPER)
        before = [x["title"] for x in (await B.public_home_banners())["items"]]
        moved = await B.admin_home_banner_order(B.OrderIn(ids=[c["id"], a["id"], "nope", c["id"]]), SUPER)
        after = [x["title"] for x in (await B.public_home_banners())["items"]]
        states = {x["title"]: x["state"] for x in (await B.admin_home_banners(SUPER))["items"]}
        return before, moved, after, states, b

    before, moved, after, states, b = asyncio.run(go())
    assert before == ["First", "Second", "Third"]
    assert after == ["Third", "First", "Second"]                       # the one not named keeps its place after them
    assert [x["title"] for x in moved["items"]][:3] == ["Third", "First", "Second"]
    assert states == {"First": "live", "Second": "live", "Third": "live", "Off": "off", "Next year": "not_started", "Last year": "ended"}
    assert _refused(B.admin_home_banner_order(B.OrderIn(ids=["nope"]), SUPER))[0] == 400
    assert _refused(B.admin_home_banner_create(B.BannerIn(title="Offer", image=picture(), starts_on="2026-12-10", ends_on="2026-12-01"), SUPER))[0] == 400


def test_changing_a_banner_keeps_its_picture_unless_a_new_one_is_sent(db):
    async def go():
        made = await B.admin_home_banner_create(B.BannerIn(title="Offer", image=picture(), link="/shop"), SUPER)
        await db.home_banners.update_one({"id": made["id"]}, {"$set": {"image_at": B.now_utc() - timedelta(days=2)}})
        old = (await B.admin_home_banners(SUPER))["items"][0]
        same = await B.admin_home_banner_update(made["id"], B.BannerIn(title="Offer till Sunday", link="/referral", active=False), SUPER)
        new = await B.admin_home_banner_update(made["id"], B.BannerIn(title="Offer till Sunday", image=picture(1000, 400, "PNG")), SUPER)
        img = await B.public_home_banner_image(made["id"])
        return old, same, new, img

    old, same, new, img = asyncio.run(go())
    assert same["image"] == old["image"] and same["title"] == "Offer till Sunday" and same["link"] == "/referral" and same["state"] == "off"
    assert new["image"] != old["image"] and (new["w"], new["h"]) == (1000, 400) and new["state"] == "live" and new["link"] is None
    assert img.media_type == "image/png"
    assert _refused(B.admin_home_banner_update("nope", B.BannerIn(title="Offer"), SUPER))[0] == 404


def test_the_apps_own_slides_can_be_switched_off_and_a_banner_deleted(db):
    async def go():
        made = await B.admin_home_banner_create(B.BannerIn(title="Offer", image=picture()), SUPER)
        first = (await B.public_home_banners())["builtin"]
        await B.admin_home_banner_settings(B.SettingsIn(builtin=False), SUPER)
        off = (await B.public_home_banners())["builtin"], (await B.admin_home_banners(SUPER))["builtin"]
        await B.admin_home_banner_delete(made["id"], SUPER)
        return first, off, await B.public_home_banners(), made["id"]

    first, off, after, bid = asyncio.run(go())
    assert first is True and off == (False, False)
    assert after == {"items": [], "builtin": False}
    assert _refused(B.public_home_banner_image(bid))[0] == 404
    assert _refused(B.admin_home_banner_delete(bid, SUPER))[0] == 404


def test_no_more_than_forty_banners(db):
    async def go():
        for n in range(40):
            await B.admin_home_banner_create(B.BannerIn(title=f"Offer {n}", image=picture(), active=False), SUPER)
        return await B.admin_home_banners(SUPER)

    assert len(asyncio.run(go())["items"]) == 40
    r = _refused(B.admin_home_banner_create(B.BannerIn(title="One more", image=picture()), SUPER))
    assert r[0] == 400 and "40" in r[1]


def noisy(w, h, quality=95):
    """A picture that stays heavy when saved (random dots do not compress)."""
    import os
    buf = io.BytesIO()
    Image.frombytes("RGB", (w, h), os.urandom(w * h * 3)).save(buf, "JPEG", quality=quality)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode(), len(buf.getvalue())


def test_a_banner_has_its_own_picture_for_tablets_and_for_computers(db):
    async def go():
        made = await B.admin_home_banner_create(B.BannerIn(title="Diwali offer", image=picture(1280, 720), link="/shop"), SUPER)
        before = (await B.public_home_banners())["items"][0]
        tab = await B.admin_home_banner_picture(made["id"], "tablet", B.PictureIn(image=picture(1600, 600, color=(10, 90, 200))), SUPER)
        desk = await B.admin_home_banner_picture(made["id"], "desktop", B.PictureIn(image=picture(1920, 600, "PNG", (20, 160, 80))), SUPER)
        app = (await B.public_home_banners())["items"][0]
        imgs = [await B.public_home_banner_image(made["id"]), await B.public_home_banner_image(made["id"], "tablet"),
                await B.public_home_banner_image(made["id"], "desktop")]
        listed = (await B.admin_home_banners(SUPER))["items"][0]
        gone = await B.admin_home_banner_picture_delete(made["id"], "tablet", SUPER)
        after = (await B.public_home_banners())["items"][0]
        return made, before, tab, desk, app, imgs, listed, gone, after

    made, before, tab, desk, app, imgs, listed, gone, after = asyncio.run(go())
    assert made["tablet"] is None and made["desktop"] is None and "image_tablet" not in before and "image_desktop" not in before
    assert (tab["tablet"]["w"], tab["tablet"]["h"]) == (1600, 600) and tab["desktop"] is None
    assert (desk["desktop"]["w"], desk["desktop"]["h"]) == (1920, 600) and desk["tablet"]["w"] == 1600
    assert app["image"] == made["image"] and "size=tablet&v=" in app["image_tablet"] and "size=desktop&v=" in app["image_desktop"]
    assert [i.media_type for i in imgs] == ["image/jpeg", "image/jpeg", "image/png"] and len({i.body for i in imgs}) == 3
    assert listed["tablet"]["image"] == app["image_tablet"] and "image_b64" not in str(listed)
    assert gone["tablet"] is None and gone["desktop"]["w"] == 1920 and "image_tablet" not in after and "image_desktop" in after
    assert _refused(B.public_home_banner_image(made["id"], "tablet"))[0] == 404
    assert asyncio.run(db.home_banner_images.count_documents({})) == 1
    # deleting the banner takes its other pictures with it
    asyncio.run(B.admin_home_banner_delete(made["id"], SUPER))
    assert asyncio.run(db.home_banner_images.count_documents({})) == 0


def test_no_picture_over_3_mb_and_each_screen_has_its_least_width(db):
    heavy, size = noisy(2600, 1500)
    assert size > 3_000_000
    r = _refused(B.admin_home_banner_create(B.BannerIn(title="Too heavy", image=heavy), SUPER))
    assert r[0] == 400 and "larger than 3 MB" in r[1] and "Compress" in r[1]
    ok_heavy, size2 = noisy(1400, 800, quality=80)
    assert 600_000 < size2 < 3_000_000                                  # heavier than the old 600 KB line, under 3 MB: taken
    made = asyncio.run(B.admin_home_banner_create(B.BannerIn(title="Fine", image=ok_heavy), SUPER))
    assert made["bytes"] == size2
    r = _refused(B.admin_home_banner_picture(made["id"], "desktop", B.PictureIn(image=heavy), SUPER))
    assert r[0] == 400 and "larger than 3 MB" in r[1]
    r = _refused(B.admin_home_banner_picture(made["id"], "desktop", B.PictureIn(image=picture(1000, 400)), SUPER))
    assert r[0] == 400 and "at least 1200 pixels wide" in r[1] and "1920" in r[1]
    r = _refused(B.admin_home_banner_picture(made["id"], "tablet", B.PictureIn(image=picture(800, 300)), SUPER))
    assert r[0] == 400 and "at least 900 pixels wide" in r[1]
    assert _refused(B.admin_home_banner_picture(made["id"], "watch", B.PictureIn(image=picture(1600, 600)), SUPER))[0] == 404
    assert _refused(B.admin_home_banner_picture("nope", "tablet", B.PictureIn(image=picture(1600, 600)), SUPER))[0] == 404
    assert asyncio.run(db.home_banner_images.count_documents({})) == 0


def test_banners_are_managed_by_the_super_admin_only():
    staff = {"is_admin": True, "admin_role": "staff", "admin_perms": ["finance", "content", "users", "support"]}
    for path, method in (("/api/admin/home-banners", "GET"), ("/api/admin/home-banners", "POST"), ("/api/admin/home-banners/order", "POST"),
                         ("/api/admin/home-banners/settings", "PUT"), ("/api/admin/home-banners/B1", "DELETE")):
        assert not security.admin_can_call(staff, path, method)
    guarded = [[d.call for d in r.dependant.dependencies] for r in B.router.routes if r.path.startswith("/admin/")]
    assert len(guarded) == 8 and all(security.require_super_admin in deps for deps in guarded)
    # the two the app reads need no login
    public = [r for r in B.router.routes if r.path.startswith("/public/")]
    assert len(public) == 2 and all(not r.dependant.dependencies for r in public)


def test_banner_changes_are_named_in_the_activity_log_without_the_picture():
    from app.services import audit
    bid = "3f2a9c1e-77aa-4c1d-9b0e-112233445566"
    assert audit.describe("POST", "/api/admin/home-banners")[0] == "Added a Home banner"
    assert audit.describe("PUT", "/api/admin/home-banners/settings")[0] == "Changed whether the app's own Home slides show"
    assert audit.describe("POST", "/api/admin/home-banners/order")[0] == "Changed the order of the Home banners"
    assert audit.describe("PUT", f"/api/admin/home-banners/{bid}") == ("Changed a Home banner", "banner", bid)
    assert audit.describe("DELETE", f"/api/admin/home-banners/{bid}") == ("Deleted a Home banner", "banner", bid)
    assert audit.safe_detail({"title": "Diwali", "image": picture(), "link": "/shop"}) == {"title": "Diwali", "link": "/shop"}
