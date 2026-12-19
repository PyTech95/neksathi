from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class EmergencyContactIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    phone: str = Field(min_length=6, max_length=20)
    relation: Optional[str] = Field(default=None, max_length=40)
    is_primary: bool = False


class EmergencyContactOut(BaseModel):
    id: str
    name: str
    phone: str
    relation: Optional[str] = None
    is_primary: bool = False
    created_at: datetime


class SOSTriggerIn(BaseModel):
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    message: Optional[str] = Field(default=None, max_length=280)
    photo_base64: Optional[str] = None
    # "app" = SOS button in the app (may carry a photo); "volume_button" = the
    # native volume-up x3 trigger from the lock screen (location only).
    source: Optional[str] = Field(default="app", max_length=20)
    # Rich crash/telemetry context the native detector attaches (P4): speed_kmh,
    # impact_g, battery, network, wifi, vehicle_no, medical. Free-form so the app
    # can add fields without a backend change.
    telemetry: Optional[dict] = None


class SOSEventOut(BaseModel):
    id: str
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    message: Optional[str] = None
    notified: int = 0
    channels: List[str] = []
    has_photo: bool = False
    acknowledged: bool = False
    escalated: bool = False
    source: Optional[str] = "app"
    created_at: datetime
    videos: List[dict] = []                 # clips recorded with this SOS: [{id, camera, duration_ms}]
    # Lifecycle: pending -> help_coming (a family member tapped "I'm coming")
    # -> safe ("I'm OK"/owner ack) / resolved (help done) / false_alarm.
    status: str = "pending"
    responders: List[dict] = []             # family who are on the way: [{name, at}]
    responder_count: int = 0
    telemetry: Optional[dict] = None        # crash context: speed, impact, battery, network, vehicle, medical
    # For the app to send a device-SMS from the user's own SIM (no gateway/DLT):
    # the chosen recipients' numbers + the ready-made message text.
    sms_targets: List[dict] = []            # [{name, phone}]
    sms_text: Optional[str] = None


class LiveShareStartIn(BaseModel):
    duration_min: int = Field(default=60, ge=5, le=1440)
    label: Optional[str] = Field(default=None, max_length=60)


class LiveShareOut(BaseModel):
    id: str
    token: str
    label: Optional[str] = None
    active: bool = True
    expires_at: datetime
    created_at: datetime


class UserLocationIn(BaseModel):
    latitude: float
    longitude: float
    accuracy: Optional[float] = None
    speed_kmh: Optional[float] = None


class AudioEvidenceIn(BaseModel):
    audio_base64: str = Field(min_length=10)
    duration_ms: Optional[int] = None
    mime: Optional[str] = Field(default="audio/webm", max_length=40)
    sos_event_id: Optional[str] = None


class AudioEvidenceOut(BaseModel):
    id: str
    duration_ms: Optional[int] = None
    mime: str = "audio/webm"
    sos_event_id: Optional[str] = None
    created_at: datetime


class SafeZoneIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    zone_type: str = Field(default="home")   # "home" | "office"
    latitude: float
    longitude: float
    radius_m: int = Field(default=300, ge=50, le=20000)
    notify: bool = True
    # Office zones can restrict alerts to chosen weekdays + a daily time window
    # (IST). Home zones ignore these (always 24/7). Days: 0=Sun .. 6=Sat.
    schedule_enabled: bool = False
    schedule_days: List[int] = Field(default_factory=list)
    schedule_start: str = "09:00"
    schedule_end: str = "17:00"
    # Alert ringtone preset: default | siren | chime | bell | alert | custom (own sound)
    ringtone: str = "default"
    ringtone_channel: Optional[str] = Field(default=None, max_length=40)
    ringtone_name: Optional[str] = Field(default=None, max_length=80)


class SafeZoneJoinIn(BaseModel):
    code: str = Field(min_length=3, max_length=16)


class SafeZoneOut(BaseModel):
    id: str
    name: str
    zone_type: str = "home"
    latitude: float
    longitude: float
    radius_m: int
    notify: bool = True
    schedule_enabled: bool = False
    schedule_days: List[int] = Field(default_factory=list)
    schedule_start: Optional[str] = None
    schedule_end: Optional[str] = None
    ringtone: str = "default"
    ringtone_channel: Optional[str] = None
    ringtone_name: Optional[str] = None
    last_inside: Optional[bool] = None
    created_at: datetime
    join_code: Optional[str] = None   # present only for zones you administer
    is_admin: bool = False
    member_count: int = 0


class ZoneMemberOut(BaseModel):
    user_id: str
    name: str
    inside: Optional[bool] = None
    joined_at: Optional[datetime] = None


class GeofenceEventOut(BaseModel):
    id: str
    zone_name: str
    type: str
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    created_at: datetime
    member_name: Optional[str] = None   # who entered/left (admin view)


class LinkCheckIn(BaseModel):
    url: str = Field(min_length=4, max_length=2048)
