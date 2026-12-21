import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import api from "@/lib/api";
import { loadLeaflet, baseTiles } from "@/lib/leaflet";

// Family-facing LIVE TRIP screen (the big speedometer the client designed).
// Shows a chosen member's live speed vs their limit, with colour states
// (green = safe, yellow = near limit, red = over), their vehicle, battery, last
// update and a live map. Polls /family every few seconds. GPS speed, so it
// updates every 2–5 s, not perfectly real-time.
const STATES = {
  safe: { ring: "#22c55e", bg: "#0b1021", text: "#22c55e", label: "सब ठीक है – स्पीड लिमिट के अंदर", tag: "ट्रिप चालू", tagBg: "transparent", tagFg: "#86efac" },
  near: { ring: "#eab308", bg: "#1a1600", text: "#eab308", label: "ध्यान दें – लिमिट पास है", tag: "ट्रिप चालू", tagBg: "transparent", tagFg: "#fde047" },
  over: { ring: "#ef4444", bg: "#2a0b0b", text: "#fca5a5", label: "लिमिट पार – तेज़ गति", tag: "ओवरस्पीड!", tagBg: "#7f1d1d", tagFg: "#fecaca" },
};

export default function LiveTrip() {
  const { memberId } = useParams();
  const [m, setM] = useState(null);
  const [maxSpeed, setMaxSpeed] = useState(0);
  const [err, setErr] = useState(false);
  const mapRef = useRef(null); const markerRef = useRef(null); const Lref = useRef(null);

  const load = async () => {
    try {
      const { data } = await api.get("/family");
      const list = (data && data.members) || [];
      const found = list.find((x) => x.member_id === memberId || x.user_id === memberId) || null;
      setM(found); setErr(false);
      if (found && found.speed_kmh != null) setMaxSpeed((mx) => (found.speed_kmh > mx ? Math.round(found.speed_kmh) : mx));
    } catch (_) { setErr(true); }
  };
  useEffect(() => { load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [memberId]);

  // Live map of the member's location.
  useEffect(() => {
    if (!m || m.latitude == null || m.longitude == null) return;
    let cancelled = false;
    (async () => {
      const L = Lref.current || (await loadLeaflet()); if (cancelled) return; Lref.current = L;
      const pos = [m.latitude, m.longitude];
      const el = document.getElementById("trip-map"); if (!el) return;
      if (!mapRef.current) { mapRef.current = L.map(el, { zoomControl: false, attributionControl: false }).setView(pos, 15); baseTiles(L).addTo(mapRef.current); }
      if (!markerRef.current) markerRef.current = L.circleMarker(pos, { radius: 8, color: "#fff", fillColor: "#22c55e", fillOpacity: 1 }).addTo(mapRef.current);
      else markerRef.current.setLatLng(pos);
      mapRef.current.setView(pos, mapRef.current.getZoom() || 15);
    })();
    return () => { cancelled = true; };
  }, [m]);

  if (err && !m) return <Centered>लोड नहीं हो पाया — दोबारा कोशिश हो रही है…</Centered>;
  if (!m) return <Centered>लोड हो रहा है…</Centered>;

  const speed = m.speed_kmh != null ? Math.round(m.speed_kmh) : 0;
  const limit = m.speed_limit_kmh || null;
  let st = STATES.safe;
  if (limit != null) { if (speed > limit) st = STATES.over; else if (speed >= limit - 5) st = STATES.near; }
  const pct = Math.max(0, Math.min(1, speed / 200));

  return (
    <div style={{ minHeight: "100vh", background: st.bg, color: "#fff", padding: 18, transition: "background .3s" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <div style={{ fontSize: 13, opacity: 0.7 }}>{m.name || "ड्राइवर"}</div>
          <div style={{ fontSize: 22, fontWeight: 800 }}>लाइव ट्रिप</div>
        </div>
        <span style={{ fontSize: 13, fontWeight: 700, padding: "6px 14px", borderRadius: 999,
                       border: "1px solid " + st.ring, background: st.tagBg, color: st.tagFg }}>{st.tag}</span>
      </div>

      <div style={{ display: "flex", justifyContent: "center", marginTop: 8 }}>
        <svg viewBox="0 0 200 150" width="320" height="240" style={{ maxWidth: "92vw" }}>
          <path d="M20 125 A80 80 0 0 1 180 125" fill="none" stroke="#1f2742" strokeWidth="16" strokeLinecap="round" />
          <path d="M20 125 A80 80 0 0 1 180 125" fill="none" stroke={st.ring} strokeWidth="16" strokeLinecap="round"
                strokeDasharray={`${pct * 251} 251`} />
          <text x="100" y="105" textAnchor="middle" fontSize="54" fontWeight="800" fill={st.text}>{speed}</text>
          <text x="100" y="132" textAnchor="middle" fontSize="16" fill="#cbd5e1">km/h</text>
        </svg>
      </div>

      <div style={{ textAlign: "center", fontWeight: 800, color: st.text, fontSize: 17 }}>{st.label}</div>
      {limit != null && <div style={{ textAlign: "center", opacity: 0.7, marginTop: 4 }}>स्पीड लिमिट: {limit} km/h</div>}

      <div style={{ display: "flex", gap: 12, justifyContent: "center", marginTop: 20, flexWrap: "wrap" }}>
        <Tile label="अधिकतम स्पीड" value={maxSpeed} />
        <Tile label="गाड़ी" value={m.vehicle_number || "—"} />
        <Tile label="बैटरी" value={m.battery != null ? `${m.battery}%` : "—"} />
      </div>

      <div style={{ marginTop: 16, borderRadius: 14, overflow: "hidden", background: "#111735", border: "1px solid #232a4d" }}>
        {m.latitude != null ? <div id="trip-map" style={{ height: 180 }} />
          : <div style={{ height: 120, display: "grid", placeItems: "center", opacity: 0.6 }}>लोकेशन उपलब्ध नहीं</div>}
        <div style={{ padding: "8px 12px", fontSize: 12, opacity: 0.7 }}>
          लाइव मैप{m.last_seen ? ` – आखिरी अपडेट ${timeAgo(m.last_seen)}` : ""}
        </div>
      </div>

      <div style={{ display: "flex", gap: 12, marginTop: 18 }}>
        {m.latitude != null && (
          <a href={`https://maps.google.com/?q=${m.latitude},${m.longitude}`} target="_blank" rel="noreferrer"
             style={{ flex: 1, textAlign: "center", padding: "14px", borderRadius: 14, fontWeight: 800,
                      background: st.ring, color: "#06230f", textDecoration: "none" }}>अभी देखें</a>
        )}
        <a href="/timeline" style={{ flex: 1, textAlign: "center", padding: "14px", borderRadius: 14, fontWeight: 800,
             border: "1px solid #334155", color: "#fff", textDecoration: "none", background: "transparent" }}>टाइमलाइन</a>
      </div>
    </div>
  );
}

function Tile({ label, value }) {
  return (
    <div style={{ background: "#111735", padding: "12px 16px", borderRadius: 12, minWidth: 92, textAlign: "center" }}>
      <div style={{ fontSize: 12, opacity: 0.7 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 800, marginTop: 3 }}>{value}</div>
    </div>
  );
}
function Centered({ children }) {
  return <div style={{ minHeight: "100vh", background: "#0b1021", color: "#fff", display: "grid", placeItems: "center", padding: 24, textAlign: "center" }}>{children}</div>;
}
function timeAgo(ts) {
  try { const s = Math.max(0, Math.round((Date.now() - new Date(ts).getTime()) / 1000));
    if (s < 60) return `${s} सेकंड पहले`; const mm = Math.round(s / 60); if (mm < 60) return `${mm} मिनट पहले`; return `${Math.round(mm / 60)} घंटे पहले`;
  } catch (_) { return ""; }
}
