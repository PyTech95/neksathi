import { useEffect, useRef, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, Siren, ParkingCircle, Lock, Flame, Truck, Gauge, Video, MapPin, Phone, Loader2, ChevronDown } from "lucide-react";
import api from "@/lib/api";
import PhotoView from "@/components/PhotoView";
import SosPhoto from "@/components/SosPhoto";
import IncidentCard from "@/components/IncidentCard";

// All of the user's notifications live behind this one bell. We load just 6 at a
// time and let the user tap "View more" to pull the next 6, so a user with
// thousands of alerts never loads them all at once (which used to crash / hang).
const PAGE = 6;
const SEEN_KEY = "nk_notif_seen_at";

const META = {
  emergency: { icon: <Siren size={16} />, color: "#ff3b5c", label: "Emergency" },
  wrong_parking: { icon: <ParkingCircle size={16} />, color: "#f5a524", label: "Wrong parking" },
  theft: { icon: <Lock size={16} />, color: "#ff4d67", label: "Theft" },
  fire: { icon: <Flame size={16} />, color: "#f97316", label: "Fire" },
  towing: { icon: <Truck size={16} />, color: "#e92546", label: "Towing" },
  speed_alert: { icon: <Gauge size={16} />, color: "#f5a524", label: "Overspeed" },
  sos: { icon: <Siren size={16} />, color: "#ff3b5c", label: "SOS" },
  sos_video: { icon: <Video size={16} />, color: "#ff3b5c", label: "SOS video" },
  geofence: { icon: <MapPin size={16} />, color: "#2fcf7a", label: "Safe zone" },
};

const fmt = (d) => {
  try {
    return new Date(d).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch (_) { return ""; }
};

const getSeen = () => { try { return localStorage.getItem(SEEN_KEY) || ""; } catch (_) { return ""; } };
const markSeen = () => { try { localStorage.setItem(SEEN_KEY, new Date().toISOString()); } catch (_) {} };

export default function NotificationBell() {
  const nav = useNavigate();
  const wrapRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [skip, setSkip] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [unread, setUnread] = useState(0);
  // Tapping a notification opens its details right here (photo, location,
  // reply buttons) instead of sending the user to the alert feed page.
  const [openId, setOpenId] = useState(null);
  const [incMap, setIncMap] = useState(null);       // incident id -> incident (loaded on first need)
  const [incLoading, setIncLoading] = useState(false);
  const [incOpen, setIncOpen] = useState(true);

  const loadIncidents = useCallback(async () => {
    setIncLoading(true);
    try {
      const r = await api.get("/incidents");
      const map = {};
      (r.data?.results || []).forEach((i) => { map[i.id] = i; });
      setIncMap(map);
    } catch (_) { setIncMap((m) => m || {}); } finally { setIncLoading(false); }
  }, []);
  const toggleItem = (a) => {
    const next = openId === a.id ? null : a.id;
    setOpenId(next);
    setIncOpen(true);
    if (next && a.incident_id && !incMap && !incLoading) loadIncidents();
  };
  const respond = async (id, response, minutes) => { await api.post(`/incidents/${id}/respond`, minutes ? { response, minutes } : { response }); loadIncidents(); };
  const resolve = async (id) => { await api.post(`/incidents/${id}/resolve`); loadIncidents(); };
  const extend = async (id, minutes) => { await api.post(`/incidents/${id}/extend`, minutes ? { minutes } : undefined); loadIncidents(); };
  const message = async (id, text) => { await api.post(`/incidents/${id}/message`, { text }); loadIncidents(); };

  // Badge: how many alerts arrived since the user last opened the bell.
  const refreshBadge = useCallback(async () => {
    try {
      const r = await api.get("/alerts/count", { params: { since: getSeen() || undefined } });
      setTotal(r.data.total || 0);
      setUnread(r.data.unread || 0);
    } catch (_) {}
  }, []);

  useEffect(() => {
    refreshBadge();
    const t = setInterval(refreshBadge, 60000); // keep the badge fresh
    return () => clearInterval(t);
  }, [refreshBadge]);

  const loadPage = useCallback(async (nextSkip) => {
    setLoading(true);
    try {
      const r = await api.get("/alerts", { params: { skip: nextSkip, limit: PAGE } });
      const page = Array.isArray(r.data) ? r.data : [];
      setItems((prev) => (nextSkip === 0 ? page : [...prev, ...page]));
      setSkip(nextSkip);
    } finally {
      setLoading(false);
    }
  }, []);

  const [panelTop, setPanelTop] = useState(64);
  const toggle = async () => {
    const next = !open;
    // The panel is placed against the screen (not the bell), so it never runs off a small phone's edge.
    if (next && wrapRef.current) setPanelTop(Math.round(wrapRef.current.getBoundingClientRect().bottom + 8));
    setOpen(next);
    if (next) {
      await Promise.all([loadPage(0), refreshBadge()]);
      markSeen();
      setUnread(0);
    }
  };

  // Close when tapping outside the bell.
  useEffect(() => {
    if (!open) return;
    const h = (e) => {
      // A photo opened full screen sits outside the panel: closing it must not close the panel.
      if (e.target && e.target.closest && e.target.closest(".photo-full")) return;
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    document.addEventListener("touchstart", h);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("touchstart", h); };
  }, [open]);

  const hasMore = items.length < total;
  const badge = unread > 9 ? "9+" : String(unread);

  return (
    <div ref={wrapRef} className="nk-bell" style={{ position: "relative" }} data-testid="notif-bell">
      <button
        type="button"
        onClick={toggle}
        aria-label="Notifications"
        data-testid="notif-bell-btn"
        style={{ position: "relative", background: "none", border: "none", cursor: "pointer", color: "var(--text)", display: "grid", placeItems: "center", width: 40, height: 40, borderRadius: 12 }}
      >
        <Bell size={21} />
        {/* Anchored from the left so a wide badge ("9+") grows away from the bell instead of covering it. */}
        {unread > 0 && (
          <span
            data-testid="notif-bell-badge"
            style={{ position: "absolute", top: 1, left: 22, minWidth: 17, height: 17, padding: "0 4px", borderRadius: 999, background: "#ff3b5c", color: "#fff", fontSize: 10.5, fontWeight: 800, lineHeight: "17px", textAlign: "center", boxShadow: "0 0 0 2px var(--bg)" }}
          >
            {badge}
          </span>
        )}
      </button>

      {open && (
        <div
          data-testid="notif-panel"
          style={{ position: "fixed", top: panelTop, right: 12, width: "min(380px, calc(100vw - 24px))", zIndex: 1000, borderRadius: 16, overflow: "hidden",
            background: "var(--bg-2)", border: "1px solid var(--panel-brd)", boxShadow: "0 24px 60px rgba(0,0,0,.55)" }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 14px", borderBottom: "1px solid var(--panel-brd)" }}>
            <b style={{ fontSize: 15, display: "inline-flex", alignItems: "center", gap: 7 }}><Bell size={16} /> Notifications</b>
            {total > 0 && <span className="muted" style={{ fontSize: 12 }}>{total} total</span>}
          </div>

          <div style={{ maxHeight: "min(68vh, 560px)", overflowY: "auto" }} data-testid="notif-list">
            {items.length === 0 && !loading ? (
              <div className="center" style={{ padding: "34px 16px" }} data-testid="notif-empty">
                <Bell size={30} color="var(--muted)" />
                <p className="muted" style={{ fontSize: 13.5, margin: "10px 0 0" }}>No notifications yet. When someone scans your QR, it shows up here.</p>
              </div>
            ) : (
              items.map((a) => {
                const m = META[a.type] || { icon: <Bell size={16} />, color: "#ff4d67", label: a.type };
                const isOpen = openId === a.id;
                const inc = a.incident_id && incMap ? incMap[a.incident_id] : null;
                return (
                  <div key={a.id} data-testid={`notif-item-${a.id}`} style={{ borderBottom: "1px solid var(--panel-brd)", background: isOpen ? "rgba(233,37,70,.05)" : undefined }}>
                    <button type="button" onClick={() => toggleItem(a)} aria-expanded={isOpen} data-testid={`notif-open-${a.id}`}
                      style={{ width: "100%", display: "flex", gap: 11, padding: "11px 14px", background: "none", border: "none", cursor: "pointer", color: "var(--text)", textAlign: "left", font: "inherit" }}>
                      <span style={{ width: 32, height: 32, borderRadius: 9, flexShrink: 0, display: "grid", placeItems: "center", background: `${m.color}22`, color: m.color }}>{m.icon}</span>
                      <span style={{ flex: 1, minWidth: 0, display: "block" }}>
                        <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                          <span style={{ fontWeight: 700, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: isOpen ? "normal" : "nowrap" }}>{m.label}{a.number_plate ? ` · ${a.number_plate}` : ""}</span>
                          <span className="muted" style={{ fontSize: 11, flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 3 }}>{fmt(a.created_at)} <ChevronDown size={13} style={{ transform: isOpen ? "rotate(180deg)" : "none", transition: "transform .2s" }} /></span>
                        </span>
                        {a.scanner_note && (
                          <span className="muted" style={isOpen
                            ? { display: "block", fontSize: 13, margin: "4px 0 0", whiteSpace: "pre-wrap", wordBreak: "break-word" }
                            : { fontSize: 12.5, margin: "3px 0 0", overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{a.scanner_note}</span>
                        )}
                      </span>
                    </button>
                    {isOpen && (
                      <div style={{ padding: "0 14px 12px 57px", display: "grid", gap: 10 }} data-testid={`notif-details-${a.id}`}>
                        {a.sos_id && a.has_photo && <SosPhoto sosId={a.sos_id} testPrefix={`notif-sos-${a.id}`} />}
                        {!a.incident_id && a.evidence_photo_base64 && <PhotoView src={a.evidence_photo_base64} alt="Photo" testid={`notif-photo-${a.id}`} maxHeight={360} />}
                        {!inc && <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                          {a.scanner_phone && (
                            <a href={`tel:${a.scanner_phone}`} className="neon" style={{ fontSize: 12.5, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 4, minHeight: 32 }}><Phone size={13} /> {a.scanner_phone}</a>
                          )}
                          {a.scanner_lat != null && a.scanner_lng != null && (
                            <a href={`https://maps.google.com/?q=${a.scanner_lat},${a.scanner_lng}`} target="_blank" rel="noreferrer" style={{ fontSize: 12.5, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 4, minHeight: 32, color: "var(--accent)" }}><MapPin size={13} /> See location on map</a>
                          )}
                        </div>}
                        {a.incident_id && (
                          inc ? (
                            <IncidentCard incident={inc} isOpen={incOpen} onToggle={() => setIncOpen((v) => !v)}
                              onRespond={respond} onResolve={resolve} onExtend={extend} onMessage={message} />
                          ) : incLoading ? (
                            <div className="muted" style={{ fontSize: 12.5, display: "inline-flex", alignItems: "center", gap: 6 }}><Loader2 size={14} className="spin" /> Loading…</div>
                          ) : a.evidence_photo_base64 ? <PhotoView src={a.evidence_photo_base64} alt="Photo" testid={`notif-photo-${a.id}`} maxHeight={360} /> : null
                        )}
                      </div>
                    )}
                    {!isOpen && (a.scanner_phone || (a.scanner_lat != null && a.scanner_lng != null)) && (
                      <div style={{ display: "flex", gap: 12, padding: "0 14px 10px 57px", marginTop: -4, flexWrap: "wrap" }}>
                        {a.scanner_phone && (
                          <a href={`tel:${a.scanner_phone}`} className="neon" style={{ fontSize: 12, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 3 }}><Phone size={12} /> {a.scanner_phone}</a>
                        )}
                        {a.scanner_lat != null && a.scanner_lng != null && (
                          <a href={`https://maps.google.com/?q=${a.scanner_lat},${a.scanner_lng}`} target="_blank" rel="noreferrer" className="muted" style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 3 }}><MapPin size={12} /> Map</a>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {hasMore && (
              <button
                type="button"
                onClick={() => loadPage(skip + PAGE)}
                disabled={loading}
                data-testid="notif-view-more"
                style={{ width: "100%", padding: "12px 14px", background: "none", border: "none", borderTop: "1px solid var(--panel-brd)", color: "var(--accent)", fontWeight: 700, fontSize: 13.5, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 7 }}
              >
                {loading ? <><Loader2 size={15} className="spin" /> Loading…</> : `View more (${total - items.length} left)`}
              </button>
            )}
            {loading && items.length === 0 && <div className="center" style={{ padding: 24 }}><Loader2 size={18} className="spin" /></div>}
          </div>

          <button
            type="button"
            onClick={() => { setOpen(false); nav("/alerts"); }}
            data-testid="notif-view-all"
            style={{ width: "100%", padding: "11px 14px", background: "rgba(233,37,70,.08)", border: "none", borderTop: "1px solid var(--panel-brd)", color: "var(--text)", fontWeight: 700, fontSize: 13, cursor: "pointer" }}
          >
            Open full alert feed
          </button>
        </div>
      )}
    </div>
  );
}
