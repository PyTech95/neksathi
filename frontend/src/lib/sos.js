// Central SOS sender. Posts the SOS to the server (push + gateway + email, all
// server-side) and ALSO fires a device-to-device SMS straight from the user's own
// SIM when the app is native, so the family see the alert from the user's own
// number (no gateway, no DLT) even as a first, instant channel.
import { Capacitor } from "@capacitor/core";
import api from "./api";
import NekNative from "./neknative";

const isNative = () => { try { return Capacitor.isNativePlatform(); } catch (_) { return false; } };

// Pure helper (unit-tested): pull the SMS numbers + text out of a SOS response.
// Dedupes numbers and trims; returns {numbers, text}. Safe on any shape.
export function pickSmsTargets(data) {
  const text = (data && typeof data.sms_text === "string") ? data.sms_text.trim() : "";
  const seen = new Set();
  const numbers = [];
  const list = (data && Array.isArray(data.sms_targets)) ? data.sms_targets : [];
  for (const t of list) {
    const raw = t && (t.phone || t.number);
    if (!raw) continue;
    const n = String(raw).trim();
    if (!n || seen.has(n)) continue;
    seen.add(n);
    numbers.push(n);
  }
  return { numbers, text };
}

// Best-effort device SMS. Never throws; returns the native result or a reason.
export async function sendDeviceSms(data) {
  if (!isNative()) return { skipped: "web" };
  const { numbers, text } = pickSmsTargets(data);
  if (!numbers.length || !text) return { skipped: "nothing" };
  try {
    return await NekNative.sendSms({ numbers, text });
  } catch (e) {
    return { error: String(e && e.message ? e.message : e) };
  }
}

// Collect crash/trip telemetry from the device for the alert (speed from the GPS
// fix, battery %, network type). Vehicle number is filled by the server from the
// user's vehicle. Pure enough to unit-test; every lookup is guarded.
export async function gatherTelemetry(coords) {
  const t = {};
  try {
    const mps = coords && coords.speed;
    if (mps != null && mps >= 0) t.speed_kmh = Math.round(mps * 3.6);
  } catch (_) {}
  try {
    if (typeof navigator !== "undefined" && navigator.getBattery) {
      const b = await navigator.getBattery();
      if (b && b.level != null) t.battery = Math.round(b.level * 100);
    }
  } catch (_) {}
  try {
    const c = typeof navigator !== "undefined" && navigator.connection;
    if (c && c.effectiveType) t.network = c.effectiveType;
  } catch (_) {}
  return t;
}

// Send an SOS. Returns the axios response (so callers keep the SOS event data).
// The device SMS is fired after the server call and never blocks/breaks the SOS.
export async function sendSos(body) {
  const r = await api.post("/me/sos", body);
  try { await sendDeviceSms(r && r.data); } catch (_) { /* server path already sent */ }
  return r;
}
