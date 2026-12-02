from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class BridgeReqIn(BaseModel):
    scanner_phone: Optional[str] = Field(default=None, max_length=20)
    entity: Literal["vehicle", "tag", "card"] = "vehicle"


class BridgeOut(BaseModel):
    kind: Literal["msg91", "mock", "unavailable"]
    dial_url: Optional[str] = None
    masked_from: Optional[str] = None
    masked_to: Optional[str] = None
    expires_at: Optional[datetime] = None
    note: Optional[str] = None


class IncidentCreateIn(BaseModel):
    type: Literal["wrong_parking", "vehicle_blocking", "headlight_on", "door_open", "keys_left", "bike_fallen", "load_problem", "emergency", "vehicle_damage", "other", "accident", "theft"]
    scanner_note: Optional[str] = Field(default=None, max_length=500)
    scanner_phone: Optional[str] = Field(default=None, max_length=20)
    scanner_lat: Optional[float] = None
    scanner_lng: Optional[float] = None
    evidence_photo_base64: Optional[str] = None   # photo of the car/scene (reporter-facing)
    reporter_photo_base64: Optional[str] = None    # silent front-camera selfie of the reporter


class RTCDescriptionIn(BaseModel):
    sdp: dict


class RTCCandidateIn(BaseModel):
    candidate: dict


class IncidentCallIn(BaseModel):
    scanner_phone: Optional[str] = Field(default=None, max_length=20)


ETA_CHOICES = (2, 5, 10, 15, 30)   # minutes the owner can pick: "I'm coming in ..." / "Take more time"


class IncidentRespondIn(BaseModel):
    response: Literal["coming", "cant"]
    # "I'm coming in N minutes" (older app versions send nothing: counts as 10)
    minutes: Optional[int] = None


class IncidentExtendIn(BaseModel):
    minutes: Optional[int] = None      # "Take more time": +N minutes (older app versions: +10)


class IncidentMessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=300)


class IncidentPhoneIn(BaseModel):
    scanner_phone: str = Field(min_length=8, max_length=20)


class IncidentPublicResolveIn(BaseModel):
    ft: str = Field(min_length=8, max_length=64)


class IncidentFeedbackIn(BaseModel):
    ft: str = Field(min_length=8, max_length=64)
    satisfied: bool
    stars: Optional[int] = Field(default=None, ge=1, le=5)
    comment: Optional[str] = Field(default=None, max_length=500)
