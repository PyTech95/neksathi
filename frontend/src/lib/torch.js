// The phone's flash light as a help signal. In the app the native side blinks
// it (it keeps blinking while the screen is used for other things and stops by
// itself after two minutes). In a browser that allows it, the camera's torch
// is used; where there is no flash, the calls simply do nothing.
import { Capacitor } from "@capacitor/core";
import NekNative from "./neknative";

const isNative = () => { try { return Capacitor.isNativePlatform(); } catch { return false; } };
const KEY = "ns_sos_flash";
let webTrack = null;
let webTimer = null;

export const flashWithSos = () => { try { return localStorage.getItem(KEY) !== "0"; } catch { return true; } };
export const setFlashWithSos = (on) => { try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* fine */ } };

async function webTorch(on) {
  if (!on) {
    if (webTimer) { clearInterval(webTimer); webTimer = null; }
    if (webTrack) { try { webTrack.stop(); } catch { /* ignore */ } webTrack = null; }
    return true;
  }
  if (!navigator.mediaDevices?.getUserMedia) return false;
  if (!webTrack) {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
    [webTrack] = stream.getVideoTracks();
  }
  if (!webTrack?.getCapabilities?.().torch) { webTorch(false); return false; }
  await webTrack.applyConstraints({ advanced: [{ torch: true }] });
  return true;
}

// mode: "sos" (blink), "on", "off". Returns true when the light is doing it.
export async function torch(mode) {
  if (isNative()) {
    try { await NekNative.torch({ mode }); return true; } catch { return false; }      // older app or no flash
  }
  try {
    if (mode === "off") return await webTorch(false);
    const ok = await webTorch(true);
    if (ok && mode === "sos") {
      let lit = true;
      const started = Date.now();
      webTimer = setInterval(() => {
        if (Date.now() - started > 120000 || !webTrack) { webTorch(false); return; }
        lit = !lit;
        webTrack.applyConstraints({ advanced: [{ torch: lit }] }).catch(() => {});
      }, 350);
    }
    return ok;
  } catch { return false; }
}
