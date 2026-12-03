import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import api from "@/lib/api";
import { loadLeaflet } from "@/lib/leaflet";
import { ensureLocationAllowed, startDriveWatch, openLocationSettings, isNative } from "@/lib/native";
import { gpsWait } from "@/lib/driveWatch";
import { setDriveVehicle, backgroundLocationStatus } from "@/lib/bglocation";
import { ArrowLeft, Navigation, Gauge, Play, Square, MapPin, Loader2 } from "lucide-react";

const BASE = { lat: 19.0760, lng: 72.8777 }; // map default until the first fix

function haversineKm(a, b) {
  const R = 6371, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
  const la1 = a.lat * toR, la2 = b.lat * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export default function Track() {
  const { id } = useParams();
  const [vehicle, setVehicle] = useState(null);
  const [track, setTrack] = useState([]);          // persisted history
  const [liveTrack, setLiveTrack] = useState([]);  // points from the current drive
  const [liveSpeed, setLiveSpeed] = useState(null);
  const [driving, setDriving] = useState(false);
  const [speedAlerts, setSpeedAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [geoErr, setGeoErr] = useState("");
  const [geoFix, setGeoFix] = useState(false);     // show "Open location settings" with the error (app only)
  const [starting, setStarting] = useState(false); // Start Drive pressed, permission being asked
  const [fixes, setFixes] = useState(0);           // GPS fixes of this drive
  const [wait, setWait] = useState(null);          // null | "looking" | "slow" | "lost": what to tell the driver
  const [bgOn, setBgOn] = useState(false);

  const mapEl = useRef(null);
  const mapObj = useRef(null);
  const layer = useRef(null);
  const stopRef = useRef(null);
  const lastPostRef = useRef(0);
  const lastPtRef = useRef(null);  // { lat, lng, t }
  const emaRef = useRef(0);
  const drivingRef = useRef(false);
  const sinceRef = useRef(0);      // when the drive started, then when the last fix came

  const loadData = useCallback(async () => {
    const [rv, rt, ra] = await Promise.all([
      api.get(`/vehicles/${id}`),
      api.get(`/vehicles/${id}/track?limit=100`),
      api.get(`/alerts`),
    ]);
    setVehicle(rv.data);
    setTrack([...rt.data].reverse()); // chronological
    setSpeedAlerts(ra.data.filter((a) => a.type === "speed_alert" && a.vehicle_id === id));
    setLoading(false);
  }, [id]);

  useEffect(() => { loadData(); }, [loadData]);
  useEffect(() => { backgroundLocationStatus().then(setBgOn).catch(() => {}); }, []);

  // Stop the GPS watch if the user navigates away mid-drive.
  useEffect(() => () => {
    if (stopRef.current) { try { const r = stopRef.current(); if (r && r.then) r.catch(() => {}); } catch { /* ignore */ } stopRef.current = null; }
  }, []);

  // init map once
  useEffect(() => {
    let disposed = false;
    loadLeaflet().then((L) => {
      if (disposed || !mapEl.current || mapObj.current) return;
      const map = L.map(mapEl.current, { zoomControl: true }).setView([BASE.lat, BASE.lng], 13);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap", maxZoom: 19 }).addTo(map);
      mapObj.current = { L, map };
      draw();
    });
    return () => { disposed = true; if (mapObj.current?.map) { mapObj.current.map.remove(); mapObj.current = null; } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // redraw when the trail changes
  useEffect(() => { draw(); /* eslint-disable-next-line */ }, [track, liveTrack]);

  const draw = () => {
    if (!mapObj.current) return;
    const { L, map } = mapObj.current;
    if (layer.current) { map.removeLayer(layer.current); layer.current = null; }
    const all = [...track, ...liveTrack];
    if (!all.length) return;
    const pts = all.map((p) => [p.latitude, p.longitude]);
    const grp = L.layerGroup();
    L.polyline(pts, { color: "#e92546", weight: 4, opacity: 0.9 }).addTo(grp);
    L.circleMarker(pts[0], { radius: 7, color: "#10b981", fillColor: "#10b981", fillOpacity: 1 }).bindPopup("Start").addTo(grp);
    const last = all[all.length - 1];
    L.circleMarker(pts[pts.length - 1], { radius: 9, color: "#b3122f", fillColor: "#ff4d67", fillOpacity: 1 })
      .bindPopup(`Now · ${Math.round(last.speed_kmh || 0)} km/h`).addTo(grp);
    grp.addTo(map);
    layer.current = grp;
    // While driving, follow the current position; otherwise fit the whole trail.
    if (drivingRef.current) map.setView(pts[pts.length - 1], Math.max(map.getZoom() || 16, 16));
    else map.fitBounds(L.latLngBounds(pts).pad(0.3));
  };

  // Every GPS fix: update the live speed + trail, and post to the vehicle track
  // (throttled). Speed prefers the GPS value, falls back to distance/time, and
  // clamps tiny GPS drift to 0 when effectively stopped.
  const onFix = (fix) => {
    if (!drivingRef.current) return;
    setGeoErr(""); setGeoFix(false);
    const now = Date.now();
    sinceRef.current = now; setFixes((n) => n + 1); setWait(null);
    let kmh = fix.speed_kmh;
    const prev = lastPtRef.current;
    if (kmh == null && prev) {
      const dt = (now - prev.t) / 1000;
      if (dt > 0.3) kmh = (haversineKm({ lat: prev.lat, lng: prev.lng }, { lat: fix.latitude, lng: fix.longitude }) / dt) * 3600;
    }
    if (kmh == null || !isFinite(kmh) || kmh < 3) kmh = 0;
    emaRef.current = emaRef.current ? emaRef.current * 0.5 + kmh * 0.5 : kmh;
    const shown = Math.round(emaRef.current);
    setLiveSpeed(shown);
    lastPtRef.current = { lat: fix.latitude, lng: fix.longitude, t: now };
    setLiveTrack((t) => {
      const next = [...t, { latitude: fix.latitude, longitude: fix.longitude, speed_kmh: shown, created_at: new Date().toISOString() }];
      return next.length > 500 ? next.slice(-500) : next;
    });
    if (now - lastPostRef.current >= 4000) {
      lastPostRef.current = now;
      api.post(`/vehicles/${id}/location`, {
        latitude: fix.latitude, longitude: fix.longitude, speed_kmh: shown,
        heading: fix.heading != null ? fix.heading : 0,
      }).catch(() => {});
    }
  };

  const GEO_TEXT = {
    permission: "Nek Sathi is not allowed to use location. Allow location for the app, then press Start Drive again.",
    off: "Location is turned off on this device. Turn on Location, then press Start Drive again.",
    unsupported: "This device has no location, so a drive cannot be recorded here.",
  };

  // A watch failed. No permission ends the drive with the reason, and so does
  // "Location is off" when no fix ever came. Once fixes were coming, a failure is a
  // lost signal (a tunnel, a basement): the drive goes on and the waiting line says so.
  const onWatchError = (reason) => {
    if (!drivingRef.current) return;
    if (reason !== "permission" && !(reason === "off" && !lastPtRef.current)) return;
    stopDrive(true);
    setGeoErr(GEO_TEXT[reason]); setGeoFix(isNative);
  };

  // Start Drive answers at once. Before, it waited for a first GPS fix with nothing
  // on the screen (in the app that wait had no limit and took up to half a minute
  // indoors), so the button looked dead.
  const startDrive = async () => {
    if (starting || drivingRef.current) return;
    setGeoErr(""); setGeoFix(false); setStarting(true);
    try { await ensureLocationAllowed(); }
    catch (e) { setGeoErr(GEO_TEXT[e?.reason] || GEO_TEXT.off); setGeoFix(isNative && e?.reason !== "unsupported"); setStarting(false); return; }
    lastPostRef.current = 0; lastPtRef.current = null; emaRef.current = 0;
    setLiveTrack([]); setLiveSpeed(null); setFixes(0); setWait("looking");
    sinceRef.current = Date.now();
    drivingRef.current = true; setDriving(true); setStarting(false);
    try { setDriveVehicle(id); } catch { /* native only */ }   // keep the trail going if background sharing is on
    const stop = await startDriveWatch(onFix, onWatchError);
    if (drivingRef.current) stopRef.current = stop; else { try { await stop(); } catch { /* ignore */ } }   // stopped while the watch was starting
  };

  const stopDrive = async (quiet) => {
    drivingRef.current = false; setDriving(false); setWait(null);
    try { setDriveVehicle(""); } catch { /* native only */ }
    if (stopRef.current) { try { const r = stopRef.current(); if (r && r.then) await r; } catch { /* ignore */ } stopRef.current = null; }
    setLiveSpeed(null);
    if (quiet === true) { setLiveTrack([]); return; }
    await loadData();     // pull the persisted trail + any overspeed alerts
    setLiveTrack([]);
  };

  // While driving: say so when no GPS fix has come for a while (indoors, a basement, Location just switched off).
  useEffect(() => {
    if (!driving) return undefined;
    const id2 = setInterval(() => setWait(gpsWait(Date.now() - sinceRef.current, lastPtRef.current != null)), 1000);
    return () => clearInterval(id2);
  }, [driving]);

  const allPts = [...track, ...liveTrack];
  const latest = allPts[allPts.length - 1];
  const limit = vehicle?.speed_limit_kmh || 80;
  const curSpeed = driving ? liveSpeed : (latest ? Math.round(latest.speed_kmh || 0) : null);   // "—" until the first fix of a drive
  const over = curSpeed != null && curSpeed > limit;
  const pings = track.length + liveTrack.length;

  return (
    <div className="page" data-testid="track-page">
      <div className="container-nk" style={{ maxWidth: 900 }}>
        <Link to={`/vehicle/${id}`} className="nav-link" style={{ display: "inline-flex", marginBottom: 18 }}><ArrowLeft size={16} /> Back to vehicle</Link>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
          <div>
            <span className="chip">
              {driving
                ? <><span style={{ width: 8, height: 8, borderRadius: "50%", background: "#ff3b5c", display: "inline-block", marginRight: 6, boxShadow: "0 0 0 0 rgba(255,59,92,.6)", animation: "nkpulse 1.4s infinite" }} /> Live · recording</>
                : <><Navigation size={13} /> Live tracking &amp; speed</>}
            </span>
            <h1 style={{ fontSize: 32, marginTop: 12 }}>{vehicle?.number_plate || "Vehicle"}</h1>
          </div>
          {!driving ? (
            <button className="btn btn-primary" onClick={startDrive} disabled={starting} aria-busy={starting} data-testid="start-drive-btn">{starting ? <Loader2 size={17} className="spin" /> : <Play size={17} />} {starting ? "Starting…" : "Start Drive"}</button>
          ) : (
            <button className="btn" onClick={() => stopDrive()} data-testid="stop-drive-btn" style={{ background: "linear-gradient(100deg,#b3122f,#e92546)", color: "#fff" }}><Square size={15} /> Stop Drive</button>
          )}
        </div>

        {geoErr && (
          <div style={{ color: "var(--danger)", fontSize: 13.5, marginTop: -6, marginBottom: 12, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }} role="alert" data-testid="track-geo-err">
            <span>{geoErr}</span>
            {geoFix && <button type="button" className="btn btn-ghost btn-sm" onClick={() => openLocationSettings()} data-testid="track-open-settings">Open location settings</button>}
          </div>
        )}
        {driving && wait && (
          <p className="muted" style={{ fontSize: 13.5, marginTop: -6, marginBottom: 12, display: "flex", gap: 8, alignItems: "center", color: wait === "looking" ? undefined : "#b45309" }} role="status" data-testid="track-gps-wait">
            {wait === "looking" && <Loader2 size={15} className="spin" style={{ flex: "0 0 auto" }} />}
            <span>{wait === "looking" ? "Recording. Looking for GPS… the speed shows as soon as the first fix comes."
              : wait === "slow" ? "No GPS signal yet. Go outdoors or near a window and keep Location on. The drive is still recording."
                : "GPS signal lost. The speed will move again when the signal is back."}</span>
          </p>
        )}

        <div className="grid grid-3" style={{ marginBottom: 16 }}>
          <div className="glass card-pad" data-testid="stat-current-speed">
            <div style={{ color: "#e92546" }}><Gauge size={20} /></div>
            <div className="stat-num" style={{ color: over ? "#ff3b5c" : undefined }}>{curSpeed != null ? curSpeed : "—"}<span style={{ fontSize: 14 }} className="muted"> km/h</span></div>
            <div className="muted" style={{ fontSize: 13 }}>{driving && fixes === 0 ? "Current speed · waiting for GPS" : "Current speed"}</div>
          </div>
          <div className="glass card-pad">
            <div style={{ color: "#ff4d67" }}><Gauge size={20} /></div>
            <div className="stat-num">{limit}<span style={{ fontSize: 14 }} className="muted"> km/h</span></div>
            <div className="muted" style={{ fontSize: 13 }}>Speed limit</div>
          </div>
          <div className="glass card-pad">
            <div style={{ color: "#f5a524" }}><MapPin size={20} /></div>
            <div className="stat-num">{pings}</div>
            <div className="muted" style={{ fontSize: 13 }}>GPS pings</div>
          </div>
        </div>

        <div className="glass" style={{ overflow: "hidden", marginBottom: 16 }}>
          <div ref={mapEl} data-testid="track-map" style={{ height: 380, width: "100%", background: "#0d0d1a" }} />
          {loading && <div className="spinner" />}
          {!loading && pings === 0 && (
            <p className="center muted" style={{ padding: 20 }} data-testid="track-empty">No GPS pings yet. Tap <b>Start Drive</b> to record a live trail with speed.</p>
          )}
        </div>

        {driving && (
          <p className="muted" style={{ fontSize: 12.5, marginTop: -6, marginBottom: 16 }}>
            Your live speed &amp; route update here, your family sees the trip, and going over the limit sends an alert.{" "}
            {bgOn
              ? "Tracking continues even if the screen turns off."
              : <>To keep tracking with the app in the background, turn on <Link to="/family" className="neon" style={{ fontWeight: 700 }}>Background location</Link> in Family.</>}
          </p>
        )}

        <div className="glass card-pad" style={{ padding: 22 }}>
          <h3 style={{ fontSize: 19, marginBottom: 10 }}>Speed alerts <span className="muted" style={{ fontSize: 14 }}>({speedAlerts.length})</span></h3>
          {speedAlerts.length === 0 ? (
            <p className="muted" data-testid="no-speed-alerts">No overspeed events recorded.</p>
          ) : (
            speedAlerts.slice(0, 8).map((a) => (
              <div key={a.id} className="alert-row" style={{ padding: "10px 0" }} data-testid={`speed-alert-${a.id}`}>
                <div className="alert-ico" style={{ background: "rgba(245,165,36,.16)", color: "#f5a524" }}><Gauge size={18} /></div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700 }}>{a.scanner_note || "Overspeed"}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{new Date(a.created_at).toLocaleString()}</div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
