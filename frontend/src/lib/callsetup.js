import { Capacitor } from "@capacitor/core";

// Bridge to the native "Call setup" screen (full-screen call / lock-screen
// permissions). No-op on the web.
import NekNative from "@/lib/neknative";

export function openCallSetup() {
  if (!Capacitor.isNativePlatform()) return false;
  try { NekNative.openCallSetup(); return true; } catch (_) { return false; }
}

// Tell native a call just ended, so if it was answered over the lock screen the
// phone returns to its lock screen instead of staying on the app.
export function notifyCallEnded() {
  if (!Capacitor.isNativePlatform()) return;
  try { NekNative.callEnded(); } catch (_) {}
}

// Tell native the call is now connected → remove the native "Connecting…" screen
// that was masking the web-view boot.
export function notifyCallConnected() {
  if (!Capacitor.isNativePlatform()) return;
  try { NekNative.callConnected(); } catch (_) {}
}

// Push the API base + bearer token to native so a lock-screen Decline can reject
// the call on the backend directly (keeps native + web in sync).
export function setCallAuth(api, token) {
  if (!Capacitor.isNativePlatform()) return;
  if (!api || !token) return;
  try { NekNative.setCallAuth({ api, token }); } catch (_) {}
}

// "Allow Nek Sathi to protect you": shown at the first app open and again at
// every app open (once per launch) while any needed permission is off, so SOS,
// family alerts and lock-screen calls keep working. Nothing shows once all are on.
let shownThisLaunch = false;
export async function maybeAutoOpenCallSetup() {
  if (!Capacitor.isNativePlatform() || shownThisLaunch) return;
  shownThisLaunch = true;
  let st = null;
  try { st = await NekNative.setupStatus(); } catch (_) { st = null; }
  if (st && st.allOk) return;
  if (!st) {
    // An older app build without the status check: show it once, as before.
    try {
      if (localStorage.getItem("nk_call_setup_done") === "1") return;
      localStorage.setItem("nk_call_setup_done", "1");
    } catch (_) {}
  }
  setTimeout(() => openCallSetup(), 1200);
}

// Which permissions are on (native app only); null on the web or an older build.
export async function setupStatus() {
  if (!Capacitor.isNativePlatform()) return null;
  try { return await NekNative.setupStatus(); } catch (_) { return null; }
}

export const isNativeApp = () => {
  try { return Capacitor.isNativePlatform(); } catch (_) { return false; }
};
