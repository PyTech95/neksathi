"""The sound an alert plays on the owner's phone: one of the bundled tones, or
the owner's own sound ("custom") picked from a file on their phone.

A custom sound lives only on the phone where it was chosen: the app saves the
file there and makes an Android notification channel that plays it, then tells
us the channel id. Alerts for that vehicle / tag / zone go to that channel on
the owner's phone; everyone else (family, other phones) gets the normal sound.
"""
from __future__ import annotations

import re
from typing import Optional

PRESETS = ("default", "siren", "chime", "bell", "alert")
CHANNEL_RX = re.compile(r"^nek_cus_[a-z0-9]{6,32}$")


def sound_fields(ringtone: Optional[str], channel: Optional[str] = None, name: Optional[str] = None) -> dict:
    """What to store on a vehicle / tag / zone for the chosen sound."""
    if ringtone == "custom" and channel and CHANNEL_RX.match(channel):
        return {"ringtone": "custom", "ringtone_channel": channel,
                "ringtone_name": (name or "").strip()[:80] or "My sound"}
    return {"ringtone": ringtone if ringtone in PRESETS else "default", "ringtone_channel": None, "ringtone_name": None}


def sound_out(doc: dict) -> dict:
    rt = (doc or {}).get("ringtone") or "default"
    if rt == "custom" and not (doc or {}).get("ringtone_channel"):
        rt = "default"
    return {"ringtone": rt if rt in PRESETS or rt == "custom" else "default",
            "ringtone_channel": (doc or {}).get("ringtone_channel") if rt == "custom" else None,
            "ringtone_name": (doc or {}).get("ringtone_name") if rt == "custom" else None}


def push_sound(doc: dict, owner_id: str) -> dict:
    """Extra push data: which sound to play. A custom sound is only for `owner_id`."""
    s = sound_out(doc)
    if s["ringtone"] == "custom":
        return {"ringtone": "custom", "ringtone_channel": s["ringtone_channel"], "ringtone_user": owner_id}
    return {"ringtone": s["ringtone"]}


def channel_for(data: dict, recipient_id: str, default_channel: str) -> tuple[str, Optional[str]]:
    """(Android channel id, notification sound) for one recipient of a push."""
    rt = (data or {}).get("ringtone")
    if rt == "custom":
        ch = str((data or {}).get("ringtone_channel") or "")
        if CHANNEL_RX.match(ch) and str((data or {}).get("ringtone_user") or "") == str(recipient_id):
            return ch, None                      # the channel itself carries the owner's sound
        return default_channel, "default"
    if rt in ("siren", "chime", "bell", "alert"):
        return f"nek_ring_{rt}", rt
    return default_channel, "default"
