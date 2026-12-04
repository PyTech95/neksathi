"""What can be seen with an SOS: the photo the phone took and the clips it recorded.

An SOS is in two places: the `sos_events` row (the photo, the list of clips) and
rows of the alert feed (`alerts`, type "sos" for the SOS itself and "sos_video"
for a recording). The feed rows are what the Alerts pages list, so this module
tells those pages which photo and which recordings belong to a row, without
ever sending the photo or a recording in a list.

Every function takes the database it should read, as the other services do.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Iterable, List, Optional



def clips_of(event: Optional[dict]) -> List[dict]:
    """The clips recorded with an SOS, as the app lists them (never the video itself)."""
    return [{"id": v.get("id"), "camera": v.get("camera"), "duration_ms": int(v.get("duration_ms") or 0)}
            for v in ((event or {}).get("videos") or []) if v.get("id")]


async def with_photo(db, ids: Iterable[str]) -> set:
    """Of these SOS ids, the ones that have a photo. Reads no photo."""
    ids = [i for i in ids if i]
    if not ids:
        return set()
    return {e["id"] async for e in db.sos_events.find(
        {"id": {"$in": ids}, "$or": [{"has_photo": True}, {"photo_base64": {"$nin": [None, ""]}}]}, {"id": 1})}


def clip_fields(video: dict) -> dict:
    """What an "SOS video" feed row keeps about its recording, written when the row is made."""
    return {"video_id": video.get("id"), "video_camera": video.get("camera"), "video_ms": int(video.get("duration_ms") or 0),
            **({"sos_id": video["sos_event_id"]} if video.get("sos_event_id") else {})}


async def _video_of_old_row(db, a: dict) -> Optional[dict]:
    """Rows written before the feed kept the recording's id: the recording is the one
    saved for the same person (or vehicle) at the same moment."""
    at = a.get("created_at")
    who = {"user_id": a["user_id"]} if a.get("user_id") else {"vehicle_id": a["vehicle_id"]} if a.get("vehicle_id") else None
    if not at or not who:
        return None
    keep = {"video_base64": 0}
    v = await db.sos_videos.find_one({**who, "created_at": at}, keep)
    if v:
        return v
    near = [x async for x in db.sos_videos.find(
        {**who, "created_at": {"$gte": at - timedelta(seconds=2), "$lte": at + timedelta(seconds=2)}}, keep).limit(5)]
    near.sort(key=lambda x: abs((x["created_at"] - at).total_seconds()))
    return near[0] if near else None


async def fill(db, rows: List[dict]) -> List[dict]:
    """Adds, to alert rows about an SOS, what can be opened with them:
       type "sos":        has_photo, videos (the clips recorded with that SOS)
       type "sos_video":  video_id, video_camera, video_ms
    The rows are changed in place and returned."""
    sos_ids = list({a["sos_id"] for a in rows if a.get("type") == "sos" and a.get("sos_id")})
    if sos_ids:
        photos = await with_photo(db, sos_ids)
        clips = {e["id"]: clips_of(e) async for e in db.sos_events.find({"id": {"$in": sos_ids}}, {"id": 1, "videos": 1})}
        for a in rows:
            if a.get("type") == "sos" and a.get("sos_id"):
                a["has_photo"] = bool(a.get("has_photo")) or a["sos_id"] in photos
                a["videos"] = clips.get(a["sos_id"], [])
    for a in rows:
        if a.get("type") == "sos_video" and not a.get("video_id"):
            v = await _video_of_old_row(db, a)
            if v:
                a.update(clip_fields(v))
    return rows
