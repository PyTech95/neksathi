// Native-hardware bridge for the Capacitor app.
// On a real device it uses Capacitor Geolocation/Camera plugins; on the web it
// transparently falls back to the browser APIs, so the same code runs everywhere.
import { Capacitor } from "@capacitor/core";
import { isBlankFrame } from "./frame";
import { Geolocation } from "@capacitor/geolocation";
import { Camera, CameraResultType, CameraSource, CameraDirection } from "@capacitor/camera";
import NekNative from "@/lib/neknative";

export const isNative = Capacitor.isNativePlatform();

// A location error carries a `reason` so callers can show the right prompt:
//   "permission" = the app wasn't allowed location
//   "off"        = device GPS / location services are turned off
//   "timeout"    = on, but no fix in time
//   "unsupported"= no geolocation at all
function locErr(reason, message) { const e = new Error(message || reason); e.reason = reason; return e; }

// Returns { latitude, longitude, accuracy, speed_kmh } or throws a tagged error.
export async function getPosition({ timeout = 8000, enableHighAccuracy = true } = {}) {
  if (isNative) {
    let perm = await Geolocation.checkPermissions();
    if (perm.location !== "granted") {
      try { perm = await Geolocation.requestPermissions(); } catch (_) {}
      if (perm.location !== "granted") throw locErr("permission", "Location permission is off for Nek Sathi.");
    }
    try {
      const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy, timeout });
      const sp = pos.coords.speed; return { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy, speed_kmh: sp != null && sp >= 0 ? sp * 3.6 : null };
    } catch (e) {
      // Capacitor reports "location unavailable"/"disabled" when GPS is off.
      const msg = String(e && e.message || e).toLowerCase();
      if (msg.includes("disabled") || msg.includes("unavailable") || msg.includes("location services")) throw locErr("off", "Your phone's location is turned off.");
      throw locErr("timeout", "Couldn't get your location. Try again.");
    }
  }
  if (!navigator.geolocation) throw locErr("unsupported", "This device has no location.");
  return await new Promise((res, rej) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => { const sp = pos.coords.speed; res({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy, speed_kmh: sp != null && sp >= 0 ? sp * 3.6 : null }); },
      (err) => {
        // 1=PERMISSION_DENIED, 2=POSITION_UNAVAILABLE, 3=TIMEOUT
        if (err && err.code === 1) rej(locErr("permission", "Location permission is blocked in your browser."));
        else if (err && err.code === 3) rej(locErr("timeout", "Couldn't get your location. Try again."));
        else rej(locErr("off", "Your location is turned off."));
      },
      { timeout, enableHighAccuracy });
  });
}

// User-facing text + whether we can deep-link to settings (native only).
export function locationHint(err) {
  const reason = (err && err.reason) || "off";
  const map = {
    off: "Your location is turned off. Please turn on Location to share with your family.",
    permission: "Nek Sathi needs location permission. Please allow it, then try again.",
    timeout: "Couldn't get your location just now. Please try again in a moment.",
    unsupported: "This device can't share location.",
  };
  return { reason, message: map[reason] || map.off, canOpenSettings: isNative && (reason === "off" || reason === "permission") };
}

// Deep-link to the device's location settings (native only; no-op on web).
export async function openLocationSettings() {
  if (!isNative) return false;
  try {
    const { default: NekNative } = await import("@/lib/neknative");
    await NekNative.openLocationSettings();
    return true;
  } catch (_) { return false; }
}

// Captures a selfie and returns a JPEG data URL, or null on failure/denial.
// facing: "user" (front, default) or "environment" (back).
export async function captureSelfie(facing = "user") {
  if (isNative) {
    try {
      const photo = await Camera.getPhoto({
        quality: 60,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Camera,
        direction: facing === "environment" ? CameraDirection.Rear : CameraDirection.Front,
        allowEditing: false,
        saveToGallery: false,
      });
      return photo.dataUrl || null;
    } catch (_) { return null; }
  }
  // Web fallback: silent grab via getUserMedia + canvas.
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } });
    const video = document.createElement("video");
    video.srcObject = stream; video.muted = true; await video.play();
    await new Promise((r) => setTimeout(r, 450));
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 640; canvas.height = video.videoHeight || 480;
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", 0.7);
    stream.getTracks().forEach((t) => t.stop());
    return data;
  } catch (_) { return null; }
}

// Silent front-camera grab via getUserMedia + canvas. Unlike captureSelfie (which
// on native opens the Capacitor Camera UI), this NEVER shows any camera UI or
// shutter — it works the same on the web and inside the Capacitor WebView, which
// is what an SOS needs. Front ("user") camera only. Best-effort: never throws,
// resolves null on denial / failure / timeout, and always releases the camera.
// Silent front-camera photo, checked so a black start-up frame is never used.
// Returns { photo, reason }: photo is a JPEG data URL or null, and reason says
// why there is none: "unsupported" | "denied" | "timeout" | "dark".
export async function captureFrontPhoto({ timeoutMs = 8000 } = {}) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return { photo: null, reason: "unsupported" };
  const deadline = Date.now() + timeoutMs;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let stream = null;
  try {
    const grab = navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } },   // a clear, full photo
      audio: false,
    });
    try {
      stream = await Promise.race([
        grab,
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), Math.max(1500, timeoutMs - 1000))),
      ]);
    } catch (e) {
      grab.then((s) => { try { s.getTracks().forEach((tk) => tk.stop()); } catch (_) {} }).catch(() => {});
      const name = String((e && (e.name || e.message)) || "");
      return { photo: null, reason: /NotAllowed|Permission|Security|denied|dismissed/i.test(name) ? "denied" : "timeout" };
    }
    const video = document.createElement("video");
    video.srcObject = stream; video.muted = true; video.playsInline = true;
    await video.play().catch(() => {});
    while (!(video.videoWidth > 0 && video.readyState >= 2) && Date.now() < deadline) await wait(80);
    await wait(300);   // let the sensor expose
    const canvas = document.createElement("canvas");
    let sawFrame = false;
    while (Date.now() < deadline) {
      if (video.videoWidth > 0) {
        sawFrame = true;
        canvas.width = video.videoWidth; canvas.height = video.videoHeight;
        canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
        if (!isBlankFrame(canvas)) return { photo: canvas.toDataURL("image/jpeg", 0.78) || null, reason: "" };
      }
      await wait(250);
    }
    return { photo: null, reason: sawFrame ? "dark" : "timeout" };
  } catch (_) {
    return { photo: null, reason: "timeout" };
  } finally {
    try { if (stream) stream.getTracks().forEach((tk) => tk.stop()); } catch (_) {}
  }
}

// Same, returning only the photo (or null).
export async function captureSilentFront({ timeoutMs = 5000 } = {}) {
  return (await captureFrontPhoto({ timeoutMs })).photo;
}

// Auto silent front-camera photo for an SOS event. On the native app the capture
// + upload happen natively and ONLY when the phone is unlocked (it self-skips on a
// locked screen), so this returns null — nothing for JS to upload. On the web it
// grabs a silent selfie and returns the data URL for the caller to attach to the
// SOS event. Always best-effort: never throws, never blocks the SOS alert.
export async function captureSosPhoto(eventId, facing = "user") {
  if (!eventId) return null;
  if (isNative) {
    try { await NekNative.captureSosPhoto({ eventId, facing }); } catch (_) {}
    return null;
  }
  try { return await captureSelfie(facing); } catch (_) { return null; }
}

// Records a short SOS video clip and returns { video_base64, duration_ms }, or
// null on denial/failure. Note: a WebView can only open ONE camera at a time, so
// true simultaneous front+back capture isn't possible here — this uses the front
// ("user") camera by default (who is with the person). Low bitrate keeps the
// base64 within the backend's upload cap for a ~10s clip.
export async function recordSosVideo({ seconds = 10, facingMode = "user" } = {}) {
  if (!navigator.mediaDevices || !window.MediaRecorder) return null;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode, width: { ideal: 640 }, height: { ideal: 480 } },
      audio: true,
    });
  } catch (_) { return null; }
  return await new Promise((resolve) => {
    const chunks = [];
    const started = Date.now();
    const stopAll = () => { try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {} };
    let mr;
    try {
      const types = ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
      const mime = types.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || "";
      mr = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 600000 }) : new MediaRecorder(stream);
    } catch (_) { stopAll(); return resolve(null); }
    mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    mr.onstop = () => {
      stopAll();
      const blob = new Blob(chunks, { type: mr.mimeType || "video/webm" });
      const reader = new FileReader();
      reader.onloadend = () => resolve({ video_base64: reader.result, duration_ms: Date.now() - started });
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    };
    try { mr.start(); } catch (_) { stopAll(); return resolve(null); }
    setTimeout(() => { try { if (mr.state !== "inactive") mr.stop(); } catch (_) {} }, seconds * 1000);
  });
}

// --- Live drive tracking ----------------------------------------------------
// Watches the phone's GPS and calls onFix({latitude, longitude, accuracy,
// speed_kmh}) on every update, for a live speedometer + moving map. speed_kmh
// is the GPS-reported speed (null when the device doesn't provide one, so the
// caller can fall back to distance/time). Returns an async stop() function.
export async function startDriveWatch(onFix) {
  const handle = (pos) => {
    if (!pos || !pos.coords) return;
    const sp = pos.coords.speed;
    onFix({
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      heading: (pos.coords.heading != null && pos.coords.heading >= 0) ? pos.coords.heading : null,
      speed_kmh: (sp != null && sp >= 0) ? sp * 3.6 : null,
    });
  };
  if (isNative) {
    let wid = null;
    try { wid = await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 15000 }, (pos) => { if (pos) handle(pos); }); } catch (_) {}
    return async () => { try { if (wid) await Geolocation.clearWatch({ id: wid }); } catch (_) {} };
  }
  let wid = null;
  try { wid = navigator.geolocation.watchPosition(handle, () => {}, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }); } catch (_) {}
  return () => { try { if (wid != null) navigator.geolocation.clearWatch(wid); } catch (_) {} };
}

// --- Active-SOS location tracking -------------------------------------------
// Keeps posting the user's location while an SOS is active. Uses the native
// Geolocation watch on device (survives foreground; for full background/killed
// operation add a background-geolocation plugin) and navigator.geolocation on web.
let _sos = { id: null, timer: null, last: null, native: false };

export async function startSosTracking(postFn, { intervalMs = 8000 } = {}) {
  await stopSosTracking();
  const onPos = (p) => {
    if (!p?.coords) return;
    _sos.last = { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy };
  };
  try {
    if (isNative) {
      _sos.native = true;
      _sos.id = await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 15000 }, (pos) => { if (pos) onPos(pos); });
    } else {
      _sos.native = false;
      _sos.id = navigator.geolocation.watchPosition(onPos, () => {}, { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 });
    }
  } catch (_) { /* permission denied — tracking simply won't post */ }
  const send = async () => { if (_sos.last) { try { await postFn(_sos.last); } catch (_) {} } };
  _sos.timer = setInterval(send, intervalMs);
}

export async function stopSosTracking() {
  if (_sos.timer) { clearInterval(_sos.timer); _sos.timer = null; }
  if (_sos.id != null) {
    try {
      if (_sos.native) await Geolocation.clearWatch({ id: _sos.id });
      else navigator.geolocation.clearWatch(_sos.id);
    } catch (_) {}
    _sos.id = null;
  }
  _sos.last = null;
}

