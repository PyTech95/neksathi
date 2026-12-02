// Shared camera helpers for the scanners (number plate, QR sticker).
// Opening the camera is tried more than once with simpler settings, because
// some phones refuse a size or the back camera on the first try, and a camera
// that was just closed by another screen is sometimes "busy" for a moment.
import { isNativeApp, openAppInfo } from "@/lib/sosdisplay";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const textOf = (e) => `${(e && e.name) || ""} ${(e && e.message) || ""} ${typeof e === "string" ? e : ""}`;
const isBlocked = (e) => /NotAllowed|Permission|denied|dismissed|Security/i.test(textOf(e));

export async function openCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    const err = new Error("camera not supported here"); err.name = "NotSupportedError"; throw err;
  }
  const tries = [
    { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
    { facingMode: { ideal: "environment" } },
    true,
  ];
  let last = null;
  for (let i = 0; i < tries.length; i += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await navigator.mediaDevices.getUserMedia({ video: tries[i], audio: false });
    } catch (e) {
      last = e;
      if (isBlocked(e)) break;                       // asking again will not help
      // eslint-disable-next-line no-await-in-loop
      if (/NotReadable|TrackStart|Could not start/i.test(textOf(e))) await wait(500);
    }
  }
  throw last;
}

export const videoTrack = (stream) => (stream && stream.getVideoTracks && stream.getVideoTracks()[0]) || null;

// Torch (the phone's flash light) while the camera is open. Not every phone or browser offers it.
export function canTorch(track) {
  try { return !!(track && track.getCapabilities && track.getCapabilities().torch); } catch { return false; }
}
export async function setTorch(track, on) {
  await track.applyConstraints({ advanced: [{ torch: !!on }] });
}

// Keep focusing by itself, so a sticker or plate held close stays sharp.
export async function keepFocus(track) {
  try {
    const c = track && track.getCapabilities && track.getCapabilities();
    if (c && Array.isArray(c.focusMode) && c.focusMode.includes("continuous")) await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] });
  } catch { /* not offered on this phone */ }
}

// What went wrong, in plain words, and whether "Open settings" helps.
export function cameraProblem(err) {
  const s = textOf(err);
  const app = isNativeApp();
  if (isBlocked(err)) {
    return {
      blocked: true,
      text: app
        ? "Camera is not allowed for Nek Sathi. Tap “Open settings”, choose Permissions → Camera → Allow, then come back and tap Retry."
        : "Camera is blocked for this website. Tap the lock icon next to the web address, allow Camera, then tap Retry.",
    };
  }
  if (/NotFound|DevicesNotFound|not found/i.test(s)) return { text: "No camera was found on this device. Take a photo or type it instead." };
  if (/NotReadable|TrackStart|Could not start|in use/i.test(s)) return { text: "The camera is busy. Close other apps that use the camera (video call, camera app) and tap Retry." };
  if (/NotSupported|not supported|insecure|streaming/i.test(s)) return { text: "The camera cannot be opened on this page. Take a photo instead, or use the Nek Sathi app." };
  return { text: "The camera could not be opened. Tap Retry, or take a photo instead." };
}

export const canOpenSettings = () => isNativeApp();
export const openSettings = () => openAppInfo();
