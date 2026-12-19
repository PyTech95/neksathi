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

// Send an SOS. Returns the axios response (so callers keep the SOS event data).
// The device SMS is fired after the server call and never blocks/breaks the SOS.
export async function sendSos(body) {
  const r = await api.post("/me/sos", body);
  try { await sendDeviceSms(r && r.data); } catch (_) { /* server path already sent */ }
  return r;
}
