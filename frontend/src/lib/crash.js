// Crash detection from the device accelerometer (DeviceMotion). A possible
// crash raises a countdown ("Are you OK?") and an SOS goes out only if the user
// does not cancel. The accelerometer alone can't tell a crash from a hard drop,
// so the human confirmation step is the safety net.
//
// One very hard reading (3G) alone is not enough to catch every impact: a hit
// lasts a few thousandths of a second and the phone reports about 60 readings a
// second, so the peak often falls between two readings. That made detection work
// "sometimes at once, sometimes not". Three signs are watched, any one is enough:
//   1. a very hard reading:                      3G or more;
//   2. a fall and its landing:                   almost weightless for a moment,
//                                                then a clear hit within 1.5 s;
//   3. a jolt between two readings:              the force changes by 2.2G or more
//                                                from one reading to the next.

export const GRAVITY = 9.80665;
export const DEFAULT_THRESHOLD_MS2 = 29;   // sign 1: ~3G in one reading
export const FALL_BELOW_MS2 = 3.5;         // sign 2: under this the phone is falling (1G = 9.8 at rest)
export const FALL_MIN_MS = 90;             //         for at least this long (a drop of about 4 cm or more)
export const LAND_ABOVE_MS2 = 17;          //         then a hit of ~1.7G or more
export const LAND_WITHIN_MS = 1500;        //         within this time
export const JOLT_MS2 = 22;                // sign 3: change between two readings

export function magnitude(a) {
  if (!a) return 0;
  const x = a.x || 0, y = a.y || 0, z = a.z || 0;
  return Math.sqrt(x * x + y * y + z * z);
}

// Stateful detector: feed accelerometer samples; returns true once per impact,
// then stays quiet for `cooldownMs` so one crash fires a single alert.
export function createCrashDetector({ thresholdMs2 = DEFAULT_THRESHOLD_MS2, cooldownMs = 8000 } = {}) {
  let lastHit = -Infinity;
  let prev = null;              // the reading before this one
  let fallStart = null;         // when the phone began to feel weightless
  let fellAt = null;            // the last moment of a real fall
  return {
    sample(a, now = Date.now()) {
      const v = { x: (a && a.x) || 0, y: (a && a.y) || 0, z: (a && a.z) || 0 };
      const m = magnitude(v);
      if (m < FALL_BELOW_MS2) {
        if (fallStart === null) fallStart = now;
        else if (now - fallStart >= FALL_MIN_MS) fellAt = now;
      } else fallStart = null;
      const jolt = prev && now - prev.at < 250 ? magnitude({ x: v.x - prev.x, y: v.y - prev.y, z: v.z - prev.z }) : 0;
      prev = { ...v, at: now };
      const landed = fellAt !== null && now - fellAt <= LAND_WITHIN_MS && m >= LAND_ABOVE_MS2;
      if ((m >= thresholdMs2 || landed || jolt >= JOLT_MS2) && (now - lastHit) > cooldownMs) {
        lastHit = now; fellAt = null; fallStart = null;
        return true;
      }
      return false;
    },
  };
}

// iOS 13+ gates DeviceMotion behind a permission prompt; Android/most WebViews
// don't. Returns true when motion events may be used.
export async function ensureMotionPermission() {
  try {
    if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
      const res = await DeviceMotionEvent.requestPermission();
      return res === "granted";
    }
  } catch (_) {
    return false;
  }
  return typeof window !== "undefined" && "DeviceMotionEvent" in window;
}

// Attach a crash watcher; returns an unsubscribe function.
export function startCrashWatch(onCrash, opts) {
  if (typeof window === "undefined" || !("DeviceMotionEvent" in window)) return () => {};
  const det = createCrashDetector(opts);
  const handler = (e) => {
    const a = e.accelerationIncludingGravity || e.acceleration;
    if (!a) return;
    if (det.sample({ x: a.x, y: a.y, z: a.z })) {
      try { onCrash(); } catch (_) {}
    }
  };
  window.addEventListener("devicemotion", handler);
  return () => window.removeEventListener("devicemotion", handler);
}
