// Where the phone is now: { latitude, longitude } or null. In the app the
// Capacitor plugin is used (more dependable inside the app); in a browser the
// browser's own location. It never throws.
import { Capacitor } from "@capacitor/core";

const browser = (opts) => new Promise((res) => {
  if (typeof navigator === "undefined" || !navigator.geolocation) { res(null); return; }
  navigator.geolocation.getCurrentPosition((p) => res({ latitude: p.coords.latitude, longitude: p.coords.longitude }), () => res(null), opts);
});

export async function getHere({ timeout = 8000 } = {}) {
  const opts = { enableHighAccuracy: true, timeout, maximumAge: 60000 };
  try {
    if (Capacitor.isNativePlatform()) {
      const { Geolocation } = await import("@capacitor/geolocation");
      try { await Geolocation.requestPermissions(); } catch { /* already asked */ }
      const p = await Geolocation.getCurrentPosition(opts);
      return { latitude: p.coords.latitude, longitude: p.coords.longitude };
    }
  } catch { /* fall through to the browser */ }
  return (await browser(opts)) || (await browser({ enableHighAccuracy: false, timeout: 5000, maximumAge: 300000 }));
}
