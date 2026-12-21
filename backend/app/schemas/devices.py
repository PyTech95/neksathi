from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class DeviceIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    platform: Optional[str] = Field(default=None, max_length=20)
    push_token: Optional[str] = Field(default=None, max_length=400)
    lock_threshold: int = Field(default=3, ge=2, le=5)
    guardian_contact_id: Optional[str] = None
    super_admin_alerts: bool = True
    # Sound the phone's own siren when the wrong-unlock threshold is reached (so a
    # thief's phone screams, not only the family's phones). Owner can turn this off
    # and keep the silent capture. Default on.
    siren_on_intruder: bool = True


class DevicePingIn(BaseModel):
    latitude: float
    longitude: float
    battery: Optional[int] = Field(default=None, ge=0, le=100)


class DeviceOut(BaseModel):
    id: str
    name: str
    platform: Optional[str] = None
    lock_threshold: int = 3
    guardian_contact_id: Optional[str] = None
    super_admin_alerts: bool = True
    siren_on_intruder: bool = True
    locked: bool = False
    siren_active: bool = False
    created_at: datetime
    last_seen: Optional[datetime] = None
    # Last-known location for "locate a lost device".
    last_lat: Optional[float] = None
    last_lng: Optional[float] = None
    last_located_at: Optional[datetime] = None
    last_battery: Optional[int] = None


class IntruderIn(BaseModel):
    photo_base64: Optional[str] = None
    # Back-camera photo captured right after the front one (anti-theft "both
    # cameras" capture). Optional and backward compatible: older app builds send
    # only photo_base64.
    photo_back_base64: Optional[str] = None
    attempt_count: int = Field(default=1, ge=1, le=50)
    latitude: Optional[float] = None
    longitude: Optional[float] = None


class IntruderEventOut(BaseModel):
    id: str
    device_id: str
    device_name: str
    attempt_count: int
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    has_photo: bool = False
    has_photo_back: bool = False
    view_token: str
    triggered_lock: bool = False
    created_at: datetime
    # For the app to send a device-SMS from the owner's own SIM (no gateway/DLT).
    sms_targets: List[dict] = []
    sms_text: Optional[str] = None


class SimSwapIn(BaseModel):
    new_number: Optional[str] = Field(default=None, max_length=20)
    carrier: Optional[str] = Field(default=None, max_length=60)
    imsi: Optional[str] = Field(default=None, max_length=40)
    latitude: Optional[float] = None
    longitude: Optional[float] = None


class SirenIn(BaseModel):
    active: bool = True
