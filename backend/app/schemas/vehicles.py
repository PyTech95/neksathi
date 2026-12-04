from __future__ import annotations

from datetime import datetime
import base64
from typing import List, Literal, Optional
from pydantic import BaseModel, Field, field_validator

# A vehicle's own photo is kept small: the app shrinks it before sending (about
# 60 KB). It is a data URI of a JPEG, PNG or WebP picture and nothing else.
PHOTO_MAX_CHARS = 400_000
_PHOTO_HEADS = ("data:image/jpeg;base64,", "data:image/png;base64,", "data:image/webp;base64,")


def clean_photo(v: Optional[str]) -> Optional[str]:
    """The photo as it will be stored. None = not sent, "" = remove the photo."""
    if v is None:
        return None
    v = v.strip()
    if not v:
        return ""
    if not v.startswith(_PHOTO_HEADS):
        raise ValueError("The photo must be a JPEG, PNG or WebP picture.")
    if len(v) > PHOTO_MAX_CHARS:
        raise ValueError("The photo is too large. Please choose a smaller one.")
    try:
        base64.b64decode(v.split(",", 1)[1], validate=True)
    except Exception:
        raise ValueError("The photo could not be read. Please choose it again.")
    return v


class VehicleIn(BaseModel):
    number_plate: str = Field(min_length=1, max_length=20)
    vehicle_type: Literal["bike", "car", "tractor", "commercial", "other"] = "car"
    brand: Optional[str] = None            # e.g. "Mahindra"
    model: Optional[str] = None            # e.g. "Scorpio"
    make_model: Optional[str] = None       # kept for back-compat ("Mahindra Scorpio")
    color: Optional[str] = None
    photo_base64: Optional[str] = None  # data:image/... base64
    speed_limit_kmh: int = Field(default=80, ge=10, le=300)

    @field_validator("photo_base64")
    @classmethod
    def _photo(cls, v):
        return clean_photo(v)


class VehiclePhotoIn(BaseModel):
    """The owner's own photo of the vehicle. Empty or missing removes it."""
    photo_base64: Optional[str] = None

    @field_validator("photo_base64")
    @classmethod
    def _photo(cls, v):
        return clean_photo(v)


class VehicleOut(BaseModel):
    id: str
    owner_id: str
    number_plate: str
    vehicle_type: str
    brand: Optional[str] = None
    model: Optional[str] = None
    make_model: Optional[str] = None
    color: Optional[str] = None
    photo_base64: Optional[str] = None
    qr_id: str
    speed_limit_kmh: int
    lost_mode: bool
    # Owner can pause a QR so scans show "temporarily unavailable" and no alert
    # is raised, without deleting the vehicle or its plan.
    qr_paused: bool = False
    created_at: datetime
    # commerce: whether a QR sticker was ordered+paid, and the plan state
    qr_ordered: bool = False
    qr_order_id: Optional[str] = None
    plan_status: str = "none"          # none | active | grace | expired
    plan_name: Optional[str] = None
    plan_days_left: int = 0
    plan_expires_at: Optional[datetime] = None
    # alert sound for this vehicle's scan alerts: default | siren | chime | bell | alert | custom
    ringtone: str = "default"
    ringtone_channel: Optional[str] = None
    ringtone_name: Optional[str] = None


class AlertSoundIn(BaseModel):
    ringtone: str = "default"
    ringtone_channel: Optional[str] = Field(default=None, max_length=40)
    ringtone_name: Optional[str] = Field(default=None, max_length=80)


class ContactIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    phone: str = Field(min_length=6, max_length=20)
    relation: Optional[str] = None
    receives_emergency: bool = True
    receives_speed_alert: bool = True
    receives_parking: bool = True


class ContactOut(ContactIn):
    id: str
    vehicle_id: str


class LocationIn(BaseModel):
    latitude: float
    longitude: float
    speed_kmh: float = 0.0
    heading: Optional[float] = None


class LocationOut(LocationIn):
    id: str
    vehicle_id: str
    recorded_at: datetime


class PublicVehicleOut(BaseModel):
    """Only info shown on public QR scan – NO personal owner data."""
    qr_id: str
    number_plate: str
    vehicle_type: str
    brand: Optional[str] = None
    model: Optional[str] = None
    make_model: Optional[str] = None
    color: Optional[str] = None
    photo_base64: Optional[str] = None
    owner_first_name: str  # first name only for humanization
    # Subscription state so the scan page can show an "expired — owner must renew"
    # screen instead of the report form. "active" | "grace" | "expired" | "none".
    plan_status: str = "active"
    plan_days_left: int = 0
    # True when the owner has paused this QR — the scan page shows a neutral
    # "temporarily unavailable" screen instead of the report form.
    qr_paused: bool = False
    # True for the first scans of a sticker that was just delivered or sold: the
    # scan page asks "Is this your sticker?" and offers the app to its owner.
    first_scan: bool = False
    # A short note the owner left for people who scan ("Back in 10 minutes"),
    # and a blood group the owner chose to show on the Emergency screen.
    owner_note: Optional[str] = None
    blood_group: Optional[str] = None


class ScanAlertIn(BaseModel):
    type: Literal["emergency", "wrong_parking", "theft", "fire", "towing", "sos"]
    scanner_note: Optional[str] = None
    scanner_phone: Optional[str] = Field(default=None, max_length=20)
    scanner_lat: Optional[float] = None
    scanner_lng: Optional[float] = None
    evidence_photo_base64: Optional[str] = None


class AlertOut(BaseModel):
    id: str
    vehicle_id: Optional[str] = None
    tag_id: Optional[str] = None
    card_id: Optional[str] = None
    user_id: Optional[str] = None
    number_plate: str
    type: str
    scanner_note: Optional[str] = None
    scanner_phone: Optional[str] = None
    scanner_lat: Optional[float] = None
    scanner_lng: Optional[float] = None
    evidence_photo_base64: Optional[str] = None
    audio_base64: Optional[str] = None
    created_at: datetime
    contact_channels: List[str] = []
    # Set when this alert mirrors an actionable incident — lets the feed show the
    # respond UI (I'm coming / Mark resolved) inline for that item.
    incident_id: Optional[str] = None
    # Set on an SOS feed row so the Alerts feed can show the captured photo
    # (fetched from /family/sos/{sos_id}/photo) + location + time, like an incident.
    sos_id: Optional[str] = None
    has_photo: Optional[bool] = None
    # An SOS row: the clips recorded with that SOS, [{id, camera, duration_ms}]
    # (each is fetched from /family/sos/{sos_id}/video/{id} when it is played).
    videos: Optional[List[dict]] = None
    # An "SOS video" row: the recording it is about (played from /sos-video/{video_id}).
    video_id: Optional[str] = None
    video_camera: Optional[str] = None
    video_ms: Optional[int] = None


class AccidentIn(BaseModel):
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    speed_before_kmh: Optional[float] = None
    impact_g: Optional[float] = None
    resolved: bool = False
    resolution: Optional[Literal["safe", "need_help", "no_response"]] = None


class LostModeIn(BaseModel):
    enabled: bool


class QrPauseIn(BaseModel):
    paused: bool


class SOSVideoIn(BaseModel):
    video_base64: str = Field(min_length=10)
    duration_ms: int = 0
    latitude: Optional[float] = None
    longitude: Optional[float] = None


class SOSVideoMeta(BaseModel):
    id: str
    vehicle_id: Optional[str] = None
    duration_ms: int
    size_bytes: int
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    created_at: datetime
    camera: Optional[str] = None            # "front" or "back", when the app said which
    sos_event_id: Optional[str] = None      # the SOS this clip was recorded for


class UserSOSVideoIn(BaseModel):
    # Cap base64 body at ~28 MB → ~20 MB decoded video. Keeps Mongo docs sane
    # and stops the endpoint being a DoS vector.
    video_base64: str = Field(min_length=10, max_length=28 * 1024 * 1024)
    duration_ms: int = 0
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    vehicle_id: Optional[str] = None
    # A clip recorded for an SOS (a detected crash): which SOS, which camera, why.
    sos_event_id: Optional[str] = Field(default=None, max_length=64)
    camera: Optional[Literal["front", "back"]] = None
    source: Optional[str] = Field(default=None, max_length=20)


CHUNK_MAX_BYTES = 5 * 1024 * 1024          # ~5 MB base64 per chunk


class SOSInitIn(BaseModel):
    total_chunks: int = Field(ge=1, le=2000)
    duration_ms: int = 0
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    vehicle_id: Optional[str] = None
    sos_event_id: Optional[str] = Field(default=None, max_length=64)
    camera: Optional[Literal["front", "back"]] = None
    source: Optional[str] = Field(default=None, max_length=20)


class SOSChunkIn(BaseModel):
    upload_id: str
    index: int = Field(ge=0)
    data_base64: str = Field(min_length=1, max_length=CHUNK_MAX_BYTES + 1024)


class SOSCompleteIn(BaseModel):
    upload_id: str


class InviteCreateOut(BaseModel):
    token: str
    join_url: str
    expires_at: datetime


class PublicInvitePreview(BaseModel):
    vehicle_number_plate: str
    invited_by_name: str
    expires_at: datetime
    already_accepted: bool = False


class SharedVehicleOut(BaseModel):
    id: str
    number_plate: str
    make_model: Optional[str] = None
    vehicle_type: str
    photo_base64: Optional[str] = None
    owner_id: str
    owner_name: Optional[str] = None
    role: str
