import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { loadLeaflet } from "@/lib/leaflet";
import { Radar, ArrowLeft, Plus, Trash2, MapPin, Loader2, LocateFixed, LogIn, LogOut, X,
  Home, Building2, Users, Clock, Copy, Check, KeyRound, Shield, DoorOpen, Pencil, Bell } from "lucide-react";
import { useT } from "@/lib/i18n";

const DOW_KEYS = ["sz.sun", "sz.mon", "sz.tue", "sz.wed", "sz.thu", "sz.fri", "sz.sat"]; // 0=Sun .. 6=Sat
const RINGTONES = [["default", "Default (system)"], ["siren", "Siren"], ["chime", "Chime"], ["bell", "Bell"], ["alert", "Alert"]];

export default function SafeZones() {
  const { t } = useT();
  const [zones, setZones] = useState([]);
  const [events, setEvents] = useState([]);
  const [canCreate, setCanCreate] = useState(true);
  const [loading, setLoading] = useState(true);
  const [show, setShow] = useState(false);        // create modal
  const [joinShow, setJoinShow] = useState(false); // join modal
  const [form, setForm] = useState({ name: "", zone_type: "home", latitude: null, longitude: null, radius_m: 300, notify: true, schedule_enabled: false, schedule_days: [], schedule_start: "09:00", schedule_end: "17:00", ringtone: "default" });
  const [editing, setEditing] = useState(null);   // zone id when editing, else null
  const [joinCode, setJoinCode] = useState("");
  const [joinErr, setJoinErr] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [joining, setJoining] = useState(false);
  const [checkMsg, setCheckMsg] = useState("");
  const [copied, setCopied] = useState("");        // zone id whose code was just copied
  const [expanded, setExpanded] = useState({});    // zoneId -> "members" | "timeline" | null
  const [membersById, setMembersById] = useState({});
  const [eventsById, setEventsById] = useState({});
  const mapEl = useRef(null);
  const mapObj = useRef(null);
  const layer = useRef(null);
  const centered = useRef(false);
  const pickEl = useRef(null);
  const pickObj = useRef(null); // { L, map, dot, ring }

  const load = async () => {
    try {
      const [z, e, el] = await Promise.all([
        api.get("/me/safe-zones"),
        api.get("/me/geofence-events"),
        api.get("/me/safe-zones/eligibility").catch(() => ({ data: { can_create: true } })),
      ]);
      setZones(z.data); setEvents(e.data); setCanCreate(Boolean(el.data?.can_create));
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  // init + redraw the page (view-only) map
  useEffect(() => {
    loadLeaflet().then((L) => {
      if (!mapEl.current) return;
      if (!mapObj.current) {
        const center = zones[0] ? [zones[0].latitude, zones[0].longitude] : [20.5937, 78.9629];
        const map = L.map(mapEl.current, { zoomControl: true }).setView(center, zones[0] ? 14 : 5);
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap", maxZoom: 19 }).addTo(map);
        mapObj.current = { L, map };
      }
      draw();
    });
    // eslint-disable-next-line
  }, [zones]);

  const draw = () => {
    const ctx = mapObj.current; if (!ctx) return;
    const { L, map } = ctx;
    if (layer.current) { layer.current.remove(); }
    layer.current = L.layerGroup().addTo(map);
    zones.forEach((z) => {
      const color = z.zone_type === "office" ? "#f5a524" : "#e92546";
      L.circle([z.latitude, z.longitude], { radius: z.radius_m, color, fillColor: color, fillOpacity: 0.12, weight: 2 }).addTo(layer.current).bindPopup(`<b>${z.name}</b><br/>${z.radius_m} m`);
    });
    if (!centered.current && zones.length) {
      map.setView([zones[0].latitude, zones[0].longitude], 14);
      centered.current = true;
    }
  };

  // Build / tear down the modal picker map as the create modal opens and closes.
  useEffect(() => {
    if (!show) {
      if (pickObj.current) { try { pickObj.current.map.remove(); } catch { /* noop */ } pickObj.current = null; }
      return;
    }
    let cancelled = false;
    loadLeaflet().then((L) => {
      if (cancelled || !pickEl.current || pickObj.current) return;
      const start = (form.latitude != null) ? [form.latitude, form.longitude]
        : zones[0] ? [zones[0].latitude, zones[0].longitude] : [20.5937, 78.9629];
      const map = L.map(pickEl.current, { zoomControl: true }).setView(start, form.latitude != null ? 15 : (zones[0] ? 14 : 5));
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap", maxZoom: 19 }).addTo(map);
      map.on("click", (e) => setForm((f) => ({ ...f, latitude: e.latlng.lat, longitude: e.latlng.lng })));
      pickObj.current = { L, map, dot: null, ring: null };
      setTimeout(() => { try { map.invalidateSize(); } catch { /* noop */ } }, 120);
      drawPick();
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line
  }, [show]);

  const drawPick = () => {
    const ctx = pickObj.current; if (!ctx) return;
    const { L, map } = ctx;
    if (ctx.dot) { ctx.dot.remove(); ctx.dot = null; }
    if (ctx.ring) { ctx.ring.remove(); ctx.ring = null; }
    if (form.latitude == null || form.longitude == null) return;
    const color = form.zone_type === "office" ? "#f5a524" : "#e92546";
    ctx.ring = L.circle([form.latitude, form.longitude], { radius: form.radius_m, color, fillColor: color, fillOpacity: 0.14, weight: 2 }).addTo(map);
    ctx.dot = L.circleMarker([form.latitude, form.longitude], { radius: 6, color: "#b3122f", fillColor: color, fillOpacity: 1, weight: 2 }).addTo(map);
  };
  useEffect(() => { if (show) drawPick(); /* eslint-disable-next-line */ }, [form.latitude, form.longitude, form.radius_m, form.zone_type, show]);

  const useMyLocation = () => {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setForm((f) => ({ ...f, latitude: p.coords.latitude, longitude: p.coords.longitude }));
        if (pickObj.current) pickObj.current.map.setView([p.coords.latitude, p.coords.longitude], 16);
      },
      () => setErr(t("sz.locDenied")), { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const openAdd = () => { setEditing(null); setForm({ name: "", zone_type: "home", latitude: null, longitude: null, radius_m: 300, notify: true, schedule_enabled: false, schedule_days: [], schedule_start: "09:00", schedule_end: "17:00", ringtone: "default" }); setErr(""); setShow(true); };
  const openEdit = (z) => {
    setEditing(z.id);
    setForm({
      name: z.name || "", zone_type: z.zone_type || "home",
      latitude: z.latitude, longitude: z.longitude, radius_m: z.radius_m || 300,
      notify: z.notify !== false,
      schedule_enabled: !!z.schedule_enabled,
      schedule_days: Array.isArray(z.schedule_days) ? z.schedule_days : [],
      schedule_start: z.schedule_start || "09:00", schedule_end: z.schedule_end || "17:00",
      ringtone: z.ringtone || "default",
    });
    setErr(""); setShow(true);
  };
  const toggleDay = (d) => setForm((f) => ({ ...f, schedule_days: f.schedule_days.includes(d) ? f.schedule_days.filter((x) => x !== d) : [...f.schedule_days, d].sort((a, b) => a - b) }));
  const save = async (e) => {
    e.preventDefault(); setErr("");
    if (form.latitude == null || form.longitude == null) { setErr(t("sz.pickCenter")); return; }
    setBusy(true);
    try {
      if (editing) await api.put(`/me/safe-zones/${editing}`, form);
      else await api.post("/me/safe-zones", form);
      setShow(false); load();
    }
    catch (e) { setErr(e?.response?.data?.detail || t("sz.saveErr")); } finally { setBusy(false); }
  };
  const remove = async (id) => { if (!window.confirm(t("sz.deleteConfirm"))) return; await api.delete(`/me/safe-zones/${id}`); load(); };
  const leave = async (id) => { if (!window.confirm(t("sz.leaveConfirm"))) return; await api.post(`/me/safe-zones/${id}/leave`); load(); };

  const doJoin = async (e) => {
    e.preventDefault(); setJoinErr("");
    const code = joinCode.trim();
    if (!code) return;
    setJoining(true);
    try {
      const r = await api.post("/me/safe-zones/join", { code });
      setJoinShow(false); setJoinCode("");
      setCheckMsg(t("sz.joined", { name: r.data?.zone_name || "" }));
      load();
    } catch (e) { setJoinErr(e?.response?.data?.detail || t("sz.joinErr")); }
    finally { setJoining(false); }
  };

  const copyCode = async (z) => {
    try { await navigator.clipboard.writeText(z.join_code); } catch { /* noop */ }
    setCopied(z.id); setTimeout(() => setCopied(""), 1600);
  };

  const toggle = async (z, which) => {
    const cur = expanded[z.id];
    const next = cur === which ? null : which;
    setExpanded((m) => ({ ...m, [z.id]: next }));
    if (next === "members" && !membersById[z.id]) {
      try { const r = await api.get(`/me/safe-zones/${z.id}/members`); setMembersById((m) => ({ ...m, [z.id]: r.data })); }
      catch { setMembersById((m) => ({ ...m, [z.id]: [] })); }
    }
    if (next === "timeline" && !eventsById[z.id]) {
      try { const r = await api.get(`/me/safe-zones/${z.id}/events`); setEventsById((m) => ({ ...m, [z.id]: r.data })); }
      catch { setEventsById((m) => ({ ...m, [z.id]: [] })); }
    }
  };

  const checkNow = async () => {
    setCheckMsg(t("sz.checking"));
    navigator.geolocation.getCurrentPosition(async (p) => {
      try {
        const r = await api.post("/me/location", { latitude: p.coords.latitude, longitude: p.coords.longitude });
        const tr = r.data.transitions || [];
        setCheckMsg(tr.length ? tr.map((x) => `${x.type === "enter" ? t("sz.entered") : t("sz.left")} ${x.zone_name}`).join(", ") : t("sz.noChanges"));
        load();
      } catch { setCheckMsg(t("sz.updateErr")); }
    }, () => setCheckMsg(t("sz.permDenied")), { enableHighAccuracy: true, timeout: 8000 });
  };

  const ZoneIcon = ({ type, ...p }) => type === "office" ? <Building2 {...p} /> : <Home {...p} />;

  return (
    <div className="page" data-testid="safe-zones-page" style={{ maxWidth: 900, margin: "0 auto", padding: "24px 20px 80px" }}>
      <style>{`.spin{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      <Link to="/safety" className="btn btn-ghost btn-sm" style={{ marginBottom: 16 }} data-testid="safe-zones-back"><ArrowLeft size={15} /> {t("nav.safety")}</Link>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Radar size={24} className="neon" />
          <div><h1 style={{ margin: 0, fontSize: 24 }}>{t("sz.title")}</h1><p className="muted" style={{ margin: "2px 0 0", fontSize: 12.5 }}>{t("sz.sub")}</p></div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-ghost btn-sm" onClick={checkNow} data-testid="check-location-btn"><LocateFixed size={15} /> {t("sz.check")}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => { setJoinErr(""); setJoinCode(""); setJoinShow(true); }} data-testid="join-zone-btn"><KeyRound size={15} /> {t("sz.join")}</button>
          {canCreate && <button className="btn btn-primary btn-sm" onClick={openAdd} data-testid="add-zone-btn"><Plus size={15} /> {t("sz.create")}</button>}
        </div>
      </div>

      {!canCreate && (
        <div className="glass" data-testid="sz-create-locked" style={{ padding: "11px 14px", borderRadius: 12, marginBottom: 12, fontSize: 13, display: "flex", gap: 10, alignItems: "flex-start" }}>
          <Shield size={16} style={{ color: "#f5a524", flexShrink: 0, marginTop: 1 }} />
          <span className="muted">{t("sz.lockedCreate")}</span>
        </div>
      )}
      {checkMsg && <div className="glass" style={{ padding: "10px 14px", borderRadius: 10, marginBottom: 12, fontSize: 13.5 }} data-testid="check-msg">{checkMsg}</div>}

      <div ref={mapEl} data-testid="zones-map" style={{ height: 340, borderRadius: 14, overflow: "hidden", border: "1px solid var(--panel-brd)", marginBottom: 16 }} />

      {loading ? <div className="spinner" data-testid="zones-loading" /> : (
        <>
          <h2 style={{ fontSize: 17, margin: "0 0 10px" }}>{t("sz.yourZones")}</h2>
          {zones.length === 0 ? (
            <p className="muted" data-testid="zones-empty" style={{ textAlign: "center", padding: "16px 0" }}>{t("sz.empty")}</p>
          ) : (
            <div style={{ display: "grid", gap: 10, marginBottom: 20 }}>
              {zones.map((z) => (
                <div key={z.id} data-testid={`zone-row-${z.id}`} className="glass" style={{ padding: "13px 15px", borderRadius: 14 }}>
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
                      <span style={{ width: 38, height: 38, borderRadius: 11, display: "grid", placeItems: "center", background: z.zone_type === "office" ? "rgba(245,165,36,.14)" : "rgba(233,37,70,.14)", flexShrink: 0 }}>
                        <ZoneIcon type={z.zone_type} size={19} style={{ color: z.zone_type === "office" ? "#f5a524" : "#e92546" }} />
                      </span>
                      <div>
                        <div style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                          {z.name}
                          <span className="chip" style={{ fontSize: 10.5, padding: "1px 7px", borderRadius: 20, background: "var(--chip-bg,rgba(255,255,255,.06))" }}>{z.zone_type === "office" ? t("sz.typeOffice") : t("sz.typeHome")}</span>
                          {z.is_admin
                            ? <span style={{ fontSize: 10.5, padding: "1px 7px", borderRadius: 20, background: "rgba(52,211,153,.16)", color: "#34d399", display: "inline-flex", alignItems: "center", gap: 3 }}><Shield size={10} /> {t("sz.admin")}</span>
                            : <span style={{ fontSize: 10.5, padding: "1px 7px", borderRadius: 20, background: "rgba(255,255,255,.07)" }}>{t("sz.memberBadge")}</span>}
                        </div>
                        <div className="muted" style={{ fontSize: 12.5, display: "flex", gap: 10, flexWrap: "wrap", marginTop: 2 }}>
                          <span>{t("sz.radius", { n: z.radius_m })}</span>
                          {z.is_admin && <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><Users size={12} /> {t("sz.memberCount", { n: z.member_count })}</span>}
                          {z.last_inside === true && <span style={{ color: "#34d399" }}>· {t("sz.inZone")}</span>}
                          {z.last_inside === false && <span>· {t("sz.awayZone")}</span>}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                      {z.is_admin
                        ? <>
                            <button className="btn btn-ghost btn-sm" onClick={() => openEdit(z)} data-testid={`zone-edit-${z.id}`} title={t("sz.edit")}><Pencil size={14} /></button>
                            <button className="btn btn-ghost btn-sm" onClick={() => remove(z.id)} data-testid={`zone-delete-${z.id}`} title={t("sz.deleteConfirm")}><Trash2 size={14} /></button>
                          </>
                        : <button className="btn btn-ghost btn-sm" onClick={() => leave(z.id)} data-testid={`zone-leave-${z.id}`} title={t("sz.leave")}><DoorOpen size={14} /></button>}
                    </div>
                  </div>

                  {/* Admin: shareable join code */}
                  {z.is_admin && z.join_code && (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 11, padding: "8px 11px", borderRadius: 10, background: "rgba(255,255,255,.04)", border: "1px dashed var(--panel-brd)" }}>
                      <KeyRound size={14} style={{ color: "#9aa4b2", flexShrink: 0 }} />
                      <code data-testid={`zone-code-${z.id}`} style={{ fontSize: 15, letterSpacing: 2, fontWeight: 700 }}>{z.join_code}</code>
                      <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => copyCode(z)} data-testid={`zone-copy-${z.id}`}>
                        {copied === z.id ? <><Check size={13} style={{ color: "#34d399" }} /> {t("sz.codeCopied")}</> : <><Copy size={13} /> {t("sz.shareCode")}</>}
                      </button>
                    </div>
                  )}

                  {/* Expanders */}
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    {z.is_admin && (
                      <button className="btn btn-ghost btn-sm" onClick={() => toggle(z, "members")} data-testid={`zone-members-btn-${z.id}`} style={{ fontSize: 12.5 }}>
                        <Users size={13} /> {t("sz.viewMembers")} {expanded[z.id] === "members" ? <X size={12} /> : null}
                      </button>
                    )}
                    <button className="btn btn-ghost btn-sm" onClick={() => toggle(z, "timeline")} data-testid={`zone-timeline-btn-${z.id}`} style={{ fontSize: 12.5 }}>
                      <Clock size={13} /> {t("sz.viewTimeline")} {expanded[z.id] === "timeline" ? <X size={12} /> : null}
                    </button>
                  </div>

                  {expanded[z.id] === "members" && (
                    <div data-testid={`zone-members-${z.id}`} style={{ marginTop: 9, display: "grid", gap: 5 }}>
                      {(membersById[z.id] || []).length === 0 ? <p className="muted" style={{ fontSize: 12.5, margin: "4px 0" }}>—</p> :
                        (membersById[z.id] || []).map((m) => (
                          <div key={m.user_id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 13, padding: "6px 10px", borderRadius: 9, background: "rgba(255,255,255,.03)" }}>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                              <span style={{ width: 7, height: 7, borderRadius: "50%", background: m.inside ? "#34d399" : "#6b7280" }} />
                              {m.name}
                            </span>
                            <span className="muted" style={{ fontSize: 11.5 }}>{m.inside ? t("sz.inZone") : t("sz.awayZone")}</span>
                          </div>
                        ))}
                    </div>
                  )}

                  {expanded[z.id] === "timeline" && (
                    <div data-testid={`zone-events-${z.id}`} style={{ marginTop: 9, display: "grid", gap: 5 }}>
                      {(eventsById[z.id] || []).length === 0 ? <p className="muted" style={{ fontSize: 12.5, margin: "4px 0" }}>{t("sz.noEvents")}</p> :
                        (eventsById[z.id] || []).map((e) => (
                          <div key={e.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12.8, padding: "6px 10px", borderRadius: 9, background: "rgba(255,255,255,.03)" }}>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                              {e.type === "enter" ? <LogIn size={14} style={{ color: "#34d399" }} /> : <LogOut size={14} style={{ color: "#f5a524" }} />}
                              <b>{e.member_name || ""}</b> {e.type === "enter" ? t("sz.entered").toLowerCase() : t("sz.left").toLowerCase()}
                            </span>
                            <span className="muted" style={{ fontSize: 11.5 }}>{new Date(e.created_at).toLocaleString()}</span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {events.length > 0 && (
            <>
              <h2 style={{ fontSize: 17, margin: "0 0 10px" }}>{t("sz.activity")}</h2>
              <div style={{ display: "grid", gap: 6 }}>
                {events.map((e) => (
                  <div key={e.id} data-testid={`zone-event-${e.id}`} className="glass" style={{ padding: "8px 14px", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13.5 }}>
                      {e.type === "enter" ? <LogIn size={15} style={{ color: "#34d399" }} /> : <LogOut size={15} style={{ color: "#f5a524" }} />}
                      {e.type === "enter" ? t("sz.entered") : t("sz.left")} <b>{e.zone_name}</b>
                    </span>
                    <span className="muted" style={{ fontSize: 12 }}>{new Date(e.created_at).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {/* Create modal */}
      {show && (
        <div className="modal-overlay" data-testid="zone-modal" onClick={() => setShow(false)} style={{ position: "fixed", inset: 0, background: "rgba(3,3,10,.7)", backdropFilter: "blur(6px)", display: "grid", placeItems: "center", zIndex: 9999, padding: 16, overflowY: "auto" }}>
          <form onClick={(e) => e.stopPropagation()} onSubmit={save} className="glass" style={{ width: "100%", maxWidth: 440, padding: 24, borderRadius: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>{editing ? t("sz.editTitle") : t("sz.createTitle")}</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShow(false)} data-testid="zone-modal-close"><X size={16} /></button>
            </div>
            {err && <div style={{ color: "#ff7591", fontSize: 13, marginBottom: 10 }} data-testid="zone-error">{err}</div>}

            {/* Home / Office type */}
            <label style={{ fontSize: 13, fontWeight: 600, display: "block", marginBottom: 6 }}>{t("sz.type")}</label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 13 }}>
              {[["home", t("sz.typeHome"), Home], ["office", t("sz.typeOffice"), Building2]].map(([val, lbl, Ico]) => (
                <button type="button" key={val} data-testid={`zone-type-${val}`} onClick={() => setForm({ ...form, zone_type: val })}
                  className="glass" style={{ padding: "11px 10px", borderRadius: 11, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, fontWeight: 600, fontSize: 13.5,
                    border: form.zone_type === val ? "1.5px solid #e92546" : "1px solid var(--panel-brd)", color: form.zone_type === val ? "#fff" : "var(--text)" }}>
                  <Ico size={16} style={{ color: val === "office" ? "#f5a524" : "#e92546" }} /> {lbl}
                </button>
              ))}
            </div>

            <div className="field" style={{ marginBottom: 12 }}>
              <label>{t("sz.name")}</label>
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required data-testid="zone-name-input" placeholder={t("sz.namePh")} />
            </div>

            <label style={{ fontSize: 13, fontWeight: 600, display: "block", marginBottom: 6 }}>{t("sz.tapMap")}</label>
            <div ref={pickEl} data-testid="zone-pick-map" style={{ height: 220, borderRadius: 12, overflow: "hidden", border: "1px solid var(--panel-brd)", marginBottom: 8 }} />
            <button type="button" className="btn btn-ghost btn-block btn-sm" style={{ marginBottom: 8 }} onClick={useMyLocation} data-testid="zone-use-location-btn"><LocateFixed size={15} /> {t("sz.useLoc")}</button>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 0, marginBottom: 12 }}>{form.latitude != null ? t("sz.centerSet", { coords: `${form.latitude.toFixed(4)}, ${form.longitude.toFixed(4)}` }) : t("sz.noCenter")}</p>

            <div className="field" style={{ marginBottom: 16 }}>
              <label>{t("sz.radiusLabel", { n: form.radius_m })}</label>
              <input type="range" min={50} max={5000} step={50} value={form.radius_m} onChange={(e) => setForm({ ...form, radius_m: Number(e.target.value) })} data-testid="zone-radius-input" style={{ width: "100%" }} />
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", marginBottom: 18 }} onClick={() => setForm({ ...form, notify: !form.notify })} data-testid="zone-notify-toggle">
              <span style={{ width: 20, height: 20, borderRadius: 6, border: "1px solid var(--panel-brd)", background: form.notify ? "linear-gradient(100deg,#b3122f,#e92546)" : "transparent", display: "grid", placeItems: "center" }}>{form.notify && <Check size={12} color="#fff" />}</span>
              <span style={{ fontSize: 13.5 }}>{t("sz.notify")}</span>
            </label>
            <div style={{ marginBottom: 18 }}>
              <label style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, display: "flex", alignItems: "center", gap: 6 }}><Bell size={14} /> {t("sz.ringtone")}</label>
              <select className="input" value={form.ringtone} onChange={(e) => setForm({ ...form, ringtone: e.target.value })} data-testid="zone-ringtone">
                {RINGTONES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            {form.zone_type === "office" && (
              <div style={{ marginBottom: 18, border: "1px solid var(--panel-brd)", borderRadius: 14, padding: 14 }} data-testid="zone-schedule">
                <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }} onClick={() => setForm({ ...form, schedule_enabled: !form.schedule_enabled })} data-testid="zone-schedule-toggle">
                  <span style={{ width: 20, height: 20, borderRadius: 6, border: "1px solid var(--panel-brd)", background: form.schedule_enabled ? "linear-gradient(100deg,#b3122f,#e92546)" : "transparent", display: "grid", placeItems: "center" }}>{form.schedule_enabled && <Check size={12} color="#fff" />}</span>
                  <span style={{ fontSize: 13.5, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6 }}><Clock size={14} /> {t("sz.schedule")}</span>
                </label>
                <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>{t("sz.scheduleHint")}</p>
                {form.schedule_enabled && (
                  <div style={{ marginTop: 12 }}>
                    <label style={{ fontSize: 12.5, fontWeight: 600, display: "block", marginBottom: 6 }}>{t("sz.days")}</label>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
                      {DOW_KEYS.map((k, d) => {
                        const on = form.schedule_days.includes(d);
                        return (
                          <button type="button" key={d} onClick={() => toggleDay(d)} data-testid={`zone-day-${d}`}
                            style={{ cursor: "pointer", fontSize: 12, fontWeight: 700, padding: "6px 11px", borderRadius: 9,
                              border: on ? "1.5px solid #e92546" : "1px solid var(--panel-brd)",
                              background: on ? "linear-gradient(100deg,#b3122f,#e92546)" : "transparent", color: on ? "#fff" : "var(--muted)" }}>
                            {t(k)}
                          </button>
                        );
                      })}
                    </div>
                    <div style={{ display: "flex", gap: 12 }}>
                      <div style={{ flex: 1 }}>
                        <label style={{ fontSize: 12.5, fontWeight: 600, display: "block", marginBottom: 6 }}>{t("sz.startTime")}</label>
                        <input type="time" className="input" value={form.schedule_start} onChange={(e) => setForm({ ...form, schedule_start: e.target.value })} data-testid="zone-start-time" />
                      </div>
                      <div style={{ flex: 1 }}>
                        <label style={{ fontSize: 12.5, fontWeight: 600, display: "block", marginBottom: 6 }}>{t("sz.endTime")}</label>
                        <input type="time" className="input" value={form.schedule_end} onChange={(e) => setForm({ ...form, schedule_end: e.target.value })} data-testid="zone-end-time" />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
            <button className="btn btn-primary btn-block" disabled={busy} type="submit" data-testid="zone-save-btn">{busy ? <Loader2 className="spin" size={16} /> : t("sz.save")}</button>
          </form>
        </div>
      )}

      {/* Join modal */}
      {joinShow && (
        <div className="modal-overlay" data-testid="join-modal" onClick={() => setJoinShow(false)} style={{ position: "fixed", inset: 0, background: "rgba(3,3,10,.7)", backdropFilter: "blur(6px)", display: "grid", placeItems: "center", zIndex: 9999, padding: 16 }}>
          <form onClick={(e) => e.stopPropagation()} onSubmit={doJoin} className="glass" style={{ width: "100%", maxWidth: 400, padding: 24, borderRadius: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <h3 style={{ margin: 0 }}>{t("sz.joinTitle")}</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setJoinShow(false)} data-testid="join-modal-close"><X size={16} /></button>
            </div>
            <p className="muted" style={{ fontSize: 13, margin: "0 0 14px" }}>{t("sz.joinSub")}</p>
            {joinErr && <div style={{ color: "#ff7591", fontSize: 13, marginBottom: 10 }} data-testid="join-error">{joinErr}</div>}
            <div className="field" style={{ marginBottom: 16 }}>
              <label>{t("sz.codeLabel")}</label>
              <input className="input" value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} required data-testid="join-code-input" placeholder={t("sz.codePh")} style={{ letterSpacing: 2, fontWeight: 700, textTransform: "uppercase" }} maxLength={16} />
            </div>
            <button className="btn btn-primary btn-block" disabled={joining} type="submit" data-testid="join-submit-btn">{joining ? <Loader2 className="spin" size={16} /> : t("sz.joinBtn")}</button>
          </form>
        </div>
      )}
    </div>
  );
}
