"""The owner's own photo of a vehicle: set and removed by the owner, returned to
the owner, never sent to a person who scans the QR."""
import asyncio
import base64

import pytest
from fastapi import HTTPException
from mongomock_motor import AsyncMongoMockClient
from pydantic import ValidationError

from app.routers import scan_public as sp
from app.routers import vehicles as vh
from app.schemas import VehicleIn
from app.schemas.vehicles import PHOTO_MAX_CHARS, VehiclePhotoIn
from app.utils import now_utc

OWNER = {"id": "U1", "name": "Sunil Kumar"}
OTHER = {"id": "U2", "name": "Rahul"}
JPEG = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0" + b"car" * 300).decode()


@pytest.fixture
def db(monkeypatch):
    d = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(vh, "db", d)
    monkeypatch.setattr(sp, "db", d)

    async def seed():
        await d.users.insert_one(dict(OWNER))
        await d.vehicles.insert_one({"id": "V1", "owner_id": "U1", "number_plate": "HR26DK8337", "vehicle_type": "car", "make_model": "Tata Safari",
                                     "qr_id": "Q1", "speed_limit_kmh": 80, "lost_mode": False, "created_at": now_utc()})
    asyncio.run(seed())
    return d


def test_the_owner_adds_changes_and_removes_the_photo(db):
    async def go():
        added = await vh.set_vehicle_photo("V1", VehiclePhotoIn(photo_base64=JPEG), user=OWNER)
        listed = await vh.list_vehicles(user=OWNER)
        one = await vh.get_vehicle("V1", user=OWNER)
        removed = await vh.set_vehicle_photo("V1", VehiclePhotoIn(photo_base64=""), user=OWNER)
        return added, listed, one, removed, await db.vehicles.find_one({"id": "V1"})

    added, listed, one, removed, doc = asyncio.run(go())
    assert added.photo_base64 == JPEG and added.number_plate == "HR26DK8337"
    assert listed[0].photo_base64 == JPEG and one.photo_base64 == JPEG
    assert removed.photo_base64 is None and doc["photo_base64"] is None
    assert doc["make_model"] == "Tata Safari"                          # nothing else was touched


def test_only_the_owner_can_set_it(db):
    with pytest.raises(HTTPException) as e:
        asyncio.run(vh.set_vehicle_photo("V1", VehiclePhotoIn(photo_base64=JPEG), user=OTHER))
    assert e.value.status_code == 404
    assert asyncio.run(db.vehicles.find_one({"id": "V1"})).get("photo_base64") is None


def test_only_a_small_jpeg_png_or_webp_is_taken():
    assert VehiclePhotoIn(photo_base64=None).photo_base64 is None
    assert VehiclePhotoIn(photo_base64="   ").photo_base64 == ""
    assert VehiclePhotoIn(photo_base64=JPEG.replace("jpeg", "webp")).photo_base64.startswith("data:image/webp")
    svg = "data:image/svg+xml;base64," + base64.b64encode(b"<svg onload='x()'/>").decode()
    for bad in (svg, "https://example.com/car.jpg", "data:text/html;base64,PGI+", "data:image/jpeg;base64,@@not-base64@@",
                "data:image/jpeg;base64," + "A" * PHOTO_MAX_CHARS):
        with pytest.raises(ValidationError):
            VehiclePhotoIn(photo_base64=bad)
        with pytest.raises(ValidationError):                            # the same rule when a vehicle is added or changed
            VehicleIn(number_plate="HR26DK8337", photo_base64=bad)
    assert VehicleIn(number_plate="HR26DK8337").photo_base64 is None    # older apps send nothing


def test_a_person_who_scans_the_qr_never_gets_the_photo(db):
    async def go():
        await vh.set_vehicle_photo("V1", VehiclePhotoIn(photo_base64=JPEG), user=OWNER)
        return await sp.public_qr_lookup("Q1")

    out = asyncio.run(go())
    assert out.number_plate == "HR26DK8337" and out.owner_first_name == "Sunil"
    assert out.photo_base64 is None and JPEG not in out.model_dump_json()
