// App lock: after the first sign-in the app opens with the phone's own
// fingerprint or face unlock (the phone's PIN is the fallback). Only in the
// Android app; a website has no such lock. The fingerprint never reaches the
// app: the phone only answers yes or no (NekNativePlugin.biometricCheck).
//
// The choice is kept on the phone (not on the account): a lock belongs to the
// phone it was switched on for.
import { Capacitor } from "@capacitor/core";
import NekNative from "./neknative";

const KEY = "nk_applock";            // "1" on, "0" off, nothing = never chosen
const ASKED = "nk_applock_asked";    // the one-time offer after a sign-in was shown
export const RELOCK_AFTER_MS = 60000; // away from the app for a minute or more: ask again

const isNative = () => { try { return Capacitor.isNativePlatform(); } catch (_) { return false; } };
const read = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* private mode */ } };

export const lockOn = () => isNative() && read(KEY) === "1";
export const lockChosen = () => read(KEY) !== null;
export const offerShown = () => read(ASKED) === "1";
export const markOfferShown = () => write(ASKED, "1");
export function setLock(on) {
  write(KEY, on ? "1" : "0");
  try { window.dispatchEvent(new Event("nk-applock-change")); } catch (_) { /* old browser */ }
}

// { available, reason }: reason is "ok", "none_enrolled" (no fingerprint or face is
// set on the phone), "no_hardware", "web" or "unavailable" (an older app build).
export async function lockStatus() {
  if (!isNative()) return { available: false, reason: "web" };
  try {
    const r = await NekNative.biometricStatus();
    return { available: !!r?.available, reason: r?.reason || (r?.available ? "ok" : "unavailable") };
  } catch (_) { return { available: false, reason: "unavailable" }; }
}

// Shows the phone's fingerprint / face prompt. { ok: true } or { ok: false, why }:
// why is "cancel", "lockout" (too many wrong tries), "error" or "unavailable".
export async function askFinger(title, subtitle) {
  if (!isNative()) return { ok: false, why: "unavailable" };
  try {
    const r = await NekNative.biometricCheck({ title, subtitle });
    return r?.ok ? { ok: true } : { ok: false, why: "error" };
  } catch (e) {
    const why = ["cancel", "lockout", "error", "unavailable"].includes(e?.code) ? e.code : "error";
    return { ok: false, why };
  }
}

// Pages that are never locked: someone else may be holding the phone to help
// (a scanned QR), or the person is not signed in yet.
export const neverLocked = (pathname) => /^\/(scan|t|c|live|track|claim|otp-login|login|register|reset-password|forgot-password)(\/|$)/.test(pathname || "") || pathname === "/";
