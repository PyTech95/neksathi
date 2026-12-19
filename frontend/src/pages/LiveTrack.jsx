import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import api from "@/lib/api";
import { loadLeaflet, baseTiles } from "@/lib/leaflet";

// Public live-tracking page (no login). The family opens the link from an SOS /
// alert and follows the person on a map that refreshes every few seconds.
export default function LiveTrack() {
  const { token } = useParams();
  const [state, setState] = useState({ status: "loading" }); // loading|ok|ended|error
  const [info, setInfo] = useState(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const Lref = useRef(null);

  // Poll the public endpoint.
  useEffect(() => {
    let alive = true;
    let timer = null;
    const tick = async () => {
      try {
        const { data } = await api.get(`/live/${token}`);
        if (!alive) return;
        setInfo(data);
        setState({ status: "ok" });
      } catch (e) {
        if (!alive) return;
        const code = e?.response?.status;
        setState({ status: code === 410 ? "ended" : code === 404 ? "ended" : "error" });
      }
    };
    tick();
    timer = setInterval(tick, 5000);
    return () => { alive = false; if (timer) clearInterval(timer); };
  }, [token]);

  // Draw / move the marker when a location arrives.
  useEffect(() => {
    if (state.status !== "ok" || info?.latitude == null || info?.longitude == null) return;
    let cancelled = false;
    (async () => {
      const L = Lref.current || (await loadLeaflet());
      if (cancelled) return;
      Lref.current = L;
      const pos = [info.latitude, info.longitude];
      if (!mapRef.current) {
        const el = document.getElementById("livetrack-map");
        if (!el) return;
        mapRef.current = L.map(el, { zoomControl: true }).setView(pos, 16);
        baseTiles(L).addTo(mapRef.current);
      }
      if (!markerRef.current) {
        markerRef.current = L.marker(pos).addTo(mapRef.current);
      } else {
        markerRef.current.setLatLng(pos);
      }
      mapRef.current.setView(pos, mapRef.current.getZoom() || 16);
    })();
    return () => { cancelled = true; };
  }, [state.status, info]);

  const updated = info?.recorded_at ? timeAgo(info.recorded_at) : null;

  return (
    <div style={{ minHeight: "100vh", background: "#0b1021", color: "#fff", display: "flex", flexDirection: "column" }}>
      <div style={{ padding: "14px 16px", background: "#111735", borderBottom: "1px solid #232a4d" }}>
        <div style={{ fontWeight: 800, fontSize: 18 }}>
          🔴 Live location {info?.name ? `— ${info.name}` : ""}
        </div>
        <div style={{ fontSize: 13, opacity: 0.8, marginTop: 2 }}>
          {state.status === "ok" && updated && <>Updated {updated}{info?.speed_kmh != null ? ` · ${Math.round(info.speed_kmh)} km/h` : ""}</>}
          {state.status === "loading" && "Connecting…"}
          {state.status === "ended" && "This live link has ended."}
          {state.status === "error" && "Could not load — retrying…"}
        </div>
      </div>

      {state.status === "ended" ? (
        <div style={{ flex: 1, display: "grid", placeItems: "center", textAlign: "center", padding: 24 }}>
          <div>
            <div style={{ fontSize: 40 }}>📍</div>
            <p style={{ opacity: 0.85 }}>The person has stopped sharing their live location,<br />or the link has expired.</p>
          </div>
        </div>
      ) : state.status === "ok" && (info?.latitude == null) ? (
        <div style={{ flex: 1, display: "grid", placeItems: "center", textAlign: "center", padding: 24 }}>
          <div>
            <div style={{ fontSize: 40 }}>🛰️</div>
            <p style={{ opacity: 0.85 }}>Waiting for the first location fix…</p>
          </div>
        </div>
      ) : (
        <div id="livetrack-map" style={{ flex: 1, minHeight: 320 }} />
      )}

      {state.status === "ok" && info?.latitude != null && (
        <div style={{ padding: 12, background: "#111735", borderTop: "1px solid #232a4d", textAlign: "center" }}>
          <a href={`https://maps.google.com/?q=${info.latitude},${info.longitude}`}
             target="_blank" rel="noreferrer"
             style={{ color: "#8ab4ff", fontWeight: 700, textDecoration: "none" }}>
            Open in Google Maps ↗
          </a>
        </div>
      )}
    </div>
  );
}

function timeAgo(ts) {
  try {
    const then = new Date(ts).getTime();
    const s = Math.max(0, Math.round((Date.now() - then) / 1000));
    if (s < 10) return "just now";
    if (s < 60) return `${s}s ago`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    return `${Math.round(m / 60)} h ago`;
  } catch (_) {
    return null;
  }
}
