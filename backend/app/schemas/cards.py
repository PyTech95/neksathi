from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional
from pydantic import BaseModel, Field, field_validator

# Images are stored inline as data-URI base64 strings (matching the original
# ``photo_base64`` field). The frontend downscales/compresses before upload, so
# in practice each image is well under this cap; the cap is a hard safety rail
# so one card document can never approach Mongo's 16 MB limit.
_MAX_IMG = 1_800_000  # ~1.3 MB of base64 per image


def _cap_img(v: Optional[str]) -> Optional[str]:
    if v and len(v) > _MAX_IMG:
        raise ValueError("image too large — please use a smaller photo")
    return v


class ContentBlock(BaseModel):
    heading: Optional[str] = Field(default=None, max_length=140)
    text: Optional[str] = Field(default=None, max_length=4000)
    image_base64: Optional[str] = None

    @field_validator("image_base64")
    @classmethod
    def _img(cls, v):  # noqa: D401
        return _cap_img(v)


class ProductItem(BaseModel):
    name: Optional[str] = Field(default=None, max_length=100)
    image_base64: Optional[str] = None

    @field_validator("image_base64")
    @classmethod
    def _img(cls, v):
        return _cap_img(v)


class CardIn(BaseModel):
    # --- original Share Tap fields (kept for back-compat) ---
    display_name: str = Field(min_length=1, max_length=80)
    title: Optional[str] = Field(default=None, max_length=80)          # = role
    company: Optional[str] = Field(default=None, max_length=100)        # = business name
    bio: Optional[str] = Field(default=None, max_length=280)
    phone: Optional[str] = Field(default=None, max_length=20)
    email: Optional[str] = Field(default=None, max_length=120)
    website: Optional[str] = Field(default=None, max_length=200)
    address: Optional[str] = Field(default=None, max_length=300)
    photo_base64: Optional[str] = None                                 # = logo
    accent: Optional[Literal["neon", "sunset", "ocean", "forest"]] = "neon"
    socials: dict = Field(default_factory=dict)  # {linkedin, facebook, instagram, whatsapp, ...}

    # --- mini-website fields ---
    business_name: Optional[str] = Field(default=None, max_length=100)
    role: Optional[str] = Field(default=None, max_length=80)
    since_year: Optional[str] = Field(default=None, max_length=8)
    tagline: Optional[str] = Field(default=None, max_length=160)
    logo_base64: Optional[str] = None
    cover_base64: Optional[str] = None
    slider_images: List[str] = Field(default_factory=list)   # base64 (max 3)
    about_us: Optional[str] = Field(default=None, max_length=4000)
    mission: Optional[str] = Field(default=None, max_length=2000)
    vision: Optional[str] = Field(default=None, max_length=2000)
    map_link: Optional[str] = Field(default=None, max_length=500)
    whatsapp: Optional[str] = Field(default=None, max_length=20)
    content_blocks: List[ContentBlock] = Field(default_factory=list)
    products: List[ProductItem] = Field(default_factory=list)
    status: Literal["active", "draft"] = "active"

    @field_validator("photo_base64", "logo_base64", "cover_base64")
    @classmethod
    def _single_img(cls, v):
        return _cap_img(v)

    @field_validator("slider_images")
    @classmethod
    def _slider(cls, v):
        v = (v or [])[:3]
        for s in v:
            _cap_img(s)
        return v

    @field_validator("content_blocks")
    @classmethod
    def _blocks(cls, v):
        return (v or [])[:10]

    @field_validator("products")
    @classmethod
    def _products(cls, v):
        return (v or [])[:12]


class CardOut(CardIn):
    id: str
    owner_id: str
    qr_id: str
    created_at: datetime


class CardSummaryOut(BaseModel):
    """Light payload for the My Cards list — never carries the heavy image
    blobs, so the list stays fast even with many cards."""
    id: str
    owner_id: str
    qr_id: str
    display_name: str
    business_name: Optional[str] = None
    company: Optional[str] = None
    role: Optional[str] = None
    title: Optional[str] = None
    status: str = "active"
    has_logo: bool = False
    new_inquiries: int = 0
    created_at: datetime


class CardMessageIn(BaseModel):
    from_name: str = Field(min_length=1, max_length=80)
    from_phone: Optional[str] = Field(default=None, max_length=20)
    from_email: Optional[str] = Field(default=None, max_length=120)
    body: str = Field(min_length=1, max_length=1000)


class CardInquiryOut(BaseModel):
    id: str
    card_id: str
    name: str
    phone: Optional[str] = None
    email: Optional[str] = None
    message: str
    is_read: bool = False
    created_at: datetime
