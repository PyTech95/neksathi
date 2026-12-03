// Small rules behind the live drive (Vehicle → Live tracking and speed).

// Two location watches can run side by side in the Android app: the WebView's
// (about one fix a second) and the phone plugin's (about one every ten seconds).
// While the fast one delivers, fixes of the slow one are skipped, so a point is
// not counted twice and the speed is not mixed with an older reading. When the
// fast one goes quiet, the slow one is used.
export function fixPicker({ quietMs = 6000 } = {}) {
  let lastFast = null;          // no fast fix has come yet
  return (source, now) => {
    if (source === "web") { lastFast = now; return true; }
    return lastFast === null || now - lastFast > quietMs;
  };
}

// Why a watch failed, in the three words the screens use:
//   "permission" the app is not allowed location, "off" the phone's Location is off,
//   "timeout" on, but no fix yet.
export function watchError(err) {
  if (err && typeof err.code === "number" && err.code >= 1 && err.code <= 3) return ["permission", "off", "timeout"][err.code - 1];
  const text = String((err && err.message) || err || "").toLowerCase();
  if (text.includes("denied") || text.includes("permission")) return "permission";
  if (text.includes("disabled") || text.includes("not enabled") || text.includes("unavailable") || text.includes("location services")) return "off";
  return "timeout";
}

// What to tell the driver while no fix has come yet. sinceMs: time since the
// drive started or since the last fix.
export function gpsWait(sinceMs, hadFix) {
  if (sinceMs < 20000) return hadFix ? null : "looking";
  return hadFix ? "lost" : "slow";
}
