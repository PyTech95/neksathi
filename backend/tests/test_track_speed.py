"""A vehicle's track must load even when a location point has no speed (the
first point of a vehicle, or a phone that reports no speed)."""
import asyncio

from mongomock_motor import AsyncMongoMockClient

from app.routers import family as F
from app.routers import vehicles as V
from app.utils import now_utc

ME = {"id": "U1", "name": "Asha"}


def test_track_loads_with_points_that_have_no_speed(monkeypatch):
    db = AsyncMongoMockClient()["test"]
    monkeypatch.setattr(F, "db", db)
    monkeypatch.setattr(V, "db", db)

    async def go():
        await db.vehicles.insert_one({"id": "V1", "owner_id": "U1", "number_plate": "HR26DK8337", "created_at": now_utc()})
        await F._record_vehicle_track("U1", 28.4595, 77.0266, None)          # the first fix, no speed
        first = await db.locations.find_one({"vehicle_id": "V1"})
        await db.locations.insert_one({"id": "old", "vehicle_id": "V1", "recorded_at": now_utc(), "latitude": 28.46, "longitude": 77.03,
                                       "speed_kmh": None, "heading": None})   # a row saved by the older code
        await F._record_vehicle_track("U1", 28.47, 77.04, 42.26)
        return first, await V.get_track("V1", user=ME)

    first, track = asyncio.run(go())
    assert first["speed_kmh"] == 0.0
    assert len(track) == 3 and sorted(p.speed_kmh for p in track) == [0.0, 0.0, 42.3]
