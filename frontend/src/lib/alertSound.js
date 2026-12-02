// Alert sounds for a vehicle, tag or safe zone: the phone's normal sound, one of
// the built-in tones, or the customer's own sound picked from a file on the
// phone ("custom"). The own sound is saved on that phone by the app (see
// AlertSounds.java) and the server sends that item's alerts to it.
import { Capacitor } from "@capacitor/core";
import NekNative from "@/lib/neknative";

export const BUILT_IN = ["default", "siren", "chime", "bell", "alert"];

export const isNativeApp = () => { try { return Capacitor.isNativePlatform(); } catch (_) { return false; } };

// The value saved on an item, always in the same shape.
export const soundOf = (item) => {
  const r = item?.ringtone;
  if (r === "custom" && item?.ringtone_channel) {
    return { ringtone: "custom", ringtone_channel: item.ringtone_channel, ringtone_name: item.ringtone_name || "" };
  }
  return { ringtone: BUILT_IN.includes(r) ? r : "default", ringtone_channel: null, ringtone_name: null };
};

// Open the phone's file picker. Resolves { ok, sound } or { ok:false, reason }:
// reason = cancelled | too_big | failed | update (app too old) | web.
export async function pickOwnSound({ forCall = false } = {}) {
  if (!isNativeApp()) return { ok: false, reason: "web" };
  let r;
  try { r = await NekNative.pickAlertSound({ forCall }); } catch (e) {
    const msg = String(e?.message || e || "");
    return { ok: false, reason: /not implemented|not available|unimplemented/i.test(msg) ? "update" : "failed" };
  }
  if (!r || r.cancelled) return { ok: false, reason: "cancelled" };
  if (r.error) return { ok: false, reason: r.error === "too_big" ? "too_big" : "failed" };
  if (forCall) return { ok: true, cut: !!r.cut, sound: { ringtone: "custom", uri: r.uri, ringtone_name: r.title || "" } };
  if (!r.channel) return { ok: false, reason: "failed" };
  return { ok: true, cut: !!r.cut, sound: { ringtone: "custom", ringtone_channel: r.channel, ringtone_name: r.title || "" } };
}

let audio = null;
export function stopSound() {
  try { if (audio) { audio.pause(); audio.currentTime = 0; } } catch (_) { /* ignore */ }
  audio = null;
  if (isNativeApp()) { try { NekNative.stopSound(); } catch (_) { /* older app */ } }
}

// Play a sound once: a built-in tone (from the app's files) or an own sound (native).
// Resolves true when something plays.
export async function playSound(sound, { alert = false } = {}) {
  stopSound();
  const s = soundOf(sound);
  if (s.ringtone === "custom") {
    if (!isNativeApp()) return false;
    try { return !!(await NekNative.previewSound({ channel: s.ringtone_channel, alert, maxMs: alert ? 30000 : 15000 }))?.played; } catch (_) { return false; }
  }
  if (s.ringtone === "default") {
    if (isNativeApp()) {
      try { return !!(await NekNative.previewSound({ uri: "content://settings/system/notification_sound", alert })).played; } catch (_) { return false; }
    }
    return false;
  }
  try {
    audio = new Audio(`/sounds/${s.ringtone}.mp3`);
    await audio.play();
    return true;
  } catch (_) { return false; }
}

// Is this own sound saved on this phone? (null = cannot tell: web or older app)
export async function ownSoundOnThisPhone(channel) {
  if (!channel || !isNativeApp()) return null;
  try { return !!(await NekNative.hasSoundChannel({ channel })).exists; } catch (_) { return null; }
}

// An alert arrived while the app is open: Android does not ring for it then,
// so play the item's sound here. Remembers the time so the in-app beep stays quiet.
export async function ringForAlert(data) {
  const s = soundOf(data || {});
  if (s.ringtone === "default") return false;
  const played = await playSound(s, { alert: true });
  if (played) { try { window.__nkSoundAt = Date.now(); } catch (_) { /* ignore */ } }
  return played;
}
