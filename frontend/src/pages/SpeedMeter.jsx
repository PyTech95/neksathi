import { useEffect, useRef, useState } from "react";

// Live speedometer (P5). A big dial driven by the phone's GPS speed, with a trip
// max and a simple over-limit warning. Display-only and Play-safe (plain
// geolocation); the server-side over-speed family alert runs from the location
// pings the app already sends.
const DEFAULT_LIMIT = 80; // km/h; the per-vehicle limit can override this later

export default function SpeedMeter() {
  const [speed, setSpeed] = useState(0);      // km/h
  const [maxSpeed, setMaxSpeed] = useState(0);
  const [limit, setLimit] = useState(DEFAULT_LIMIT);
  const [err, setErr] = useState("");
  const watchRef = useRef(null);

  useEffect(() => {
    if (!("geolocation" in navigator)) { setErr("No GPS on this device."); return; }
    try {
      watchRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          setErr("");
          const mps = pos.coords.speed; // metres/second, may be null
          const kmh = mps != null && mps >= 0 ? mps * 3.6 : 0;
          const v = Math.round(kmh);
          setSpeed(v);
          setMaxSpeed((m) => (v > m ? v : m));
        },
        (e) => setErr(e.message || "Location permission needed for speed."),
        { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }
      );
    } catch (e) { setErr(String(e && e.message ? e.message : e)); }
    return () => { try { if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current); } catch (_) {} };
  }, []);

  const over = speed > limit;
  const pct = Math.max(0, Math.min(1, speed / 200)); // dial spans 0..200 km/h
  const angle = -120 + pct * 240;                     // -120°..+120°

  return (
    <div style={{ minHeight: "100vh", background: over ? "#2a0b0b" : "#0b1021", color: "#fff",
                  display: "flex", flexDirection: "column", alignItems: "center", padding: 20, transition: "background .3s" }}>
      <h2 style={{ margin: "6px 0 2px", fontSize: 20 }}>Speedometer</h2>
      <div style={{ opacity: 0.7, fontSize: 13, marginBottom: 14 }}>Limit {limit} km/h</div>

      <svg viewBox="0 0 200 140" width="300" height="210" style={{ maxWidth: "90vw" }}>
        <path d="M20 120 A80 80 0 0 1 180 120" fill="none" stroke="#1f2742" strokeWidth="14" strokeLinecap="round" />
        <path d="M20 120 A80 80 0 0 1 180 120" fill="none"
              stroke={over ? "#ef4444" : "#22c55e"} strokeWidth="14" strokeLinecap="round"
              strokeDasharray={`${pct * 251} 251`} />
        <line x1="100" y1="120" x2={100 + 62 * Math.cos((angle - 90) * Math.PI / 180)}
              y2={120 + 62 * Math.sin((angle - 90) * Math.PI / 180)}
              stroke="#fff" strokeWidth="3" strokeLinecap="round" />
        <circle cx="100" cy="120" r="6" fill="#fff" />
      </svg>

      <div style={{ fontSize: 64, fontWeight: 800, lineHeight: "64px", marginTop: 4, color: over ? "#fca5a5" : "#fff" }}>
        {speed}
      </div>
      <div style={{ opacity: 0.7, marginTop: 2 }}>km/h</div>

      {over && <div style={{ marginTop: 14, background: "#ef4444", color: "#fff", fontWeight: 800,
                             padding: "8px 18px", borderRadius: 999 }}>⚠️ Over the limit — slow down</div>}

      <div style={{ display: "flex", gap: 20, marginTop: 24 }}>
        <Stat label="Max" value={`${maxSpeed} km/h`} />
        <Stat label="Limit" value={`${limit} km/h`} />
      </div>

      <div style={{ marginTop: 20, display: "flex", gap: 10, alignItems: "center" }}>
        <span style={{ opacity: 0.7, fontSize: 13 }}>Set limit:</span>
        {[40, 60, 80, 100, 120].map((l) => (
          <button key={l} onClick={() => setLimit(l)}
            style={{ padding: "6px 12px", borderRadius: 999, cursor: "pointer", fontWeight: 700, fontSize: 13,
                     border: "1px solid " + (limit === l ? "#22c55e" : "#334155"),
                     background: limit === l ? "#22c55e" : "transparent", color: "#fff" }}>{l}</button>
        ))}
      </div>

      {err && <div style={{ marginTop: 18, color: "#fca5a5", fontSize: 13, textAlign: "center", maxWidth: 320 }}>{err}</div>}
      <div style={{ marginTop: 20, opacity: 0.5, fontSize: 12, textAlign: "center", maxWidth: 320 }}>
        GPS speed can read 0 when standing still or indoors. Keep the app open while driving.
      </div>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div style={{ textAlign: "center", background: "#111735", padding: "10px 18px", borderRadius: 12, minWidth: 90 }}>
      <div style={{ fontSize: 12, opacity: 0.7 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>{value}</div>
    </div>
  );
}
