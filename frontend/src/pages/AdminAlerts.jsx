// Admin → Alerts: every alert raised in the app (scans, SOS, tag found, card
// messages), with filters and a CSV export. This list used to sit at the
// bottom of the Dashboard; it has its own page now.
// An SOS row, and an "SOS video" row, can open the photo the phone took and the
// clips it recorded: Super Admin only, and every viewing is logged.
import { useEffect, useState } from "react";
import { Bell, Camera, Download, Filter, Video } from "lucide-react";
import api from "@/lib/api";
import { saveFile } from "@/lib/files";
import { ALERT_KEYS } from "@/lib/alertTypes";
import { useAuth } from "@/context/AuthContext";
import { isSuper } from "@/lib/adminPerms";
import AdminModal from "@/components/AdminModal";
import SosPhoto from "@/components/SosPhoto";
import SosVideos from "@/components/SosVideos";

// What can be opened with an alert row: the SOS photo and the clips sent with it.
function mediaOf(a) {
  if (a.type === "sos") return { photo: !!(a.sos_id && a.has_photo), clips: a.sos_id ? a.videos || [] : [] };
  // a recording is opened through the SOS it was sent with; an older personal one is not opened by an admin
  if (a.type === "sos_video") return { photo: false, clips: a.video_id && a.sos_id ? [{ id: a.video_id, camera: a.video_camera, duration_ms: a.video_ms }] : [], lone: !!a.video_id && !a.sos_id };
  return null;
}
const words = (m) => [m.photo ? "Photo" : "", m.clips.length === 1 ? "1 video" : m.clips.length ? `${m.clips.length} videos` : ""].filter(Boolean).join(" + ");

const th = { padding: "8px 10px", fontWeight: 600, fontSize: 12, textTransform: "uppercase", letterSpacing: ".04em" };
const td = { padding: "12px 10px" };

export default function AdminAlerts() {
  const [alerts, setAlerts] = useState(null);       // null = loading
  const [aType, setAType] = useState("");
  const [aDays, setADays] = useState(30);
  const [aq, setAq] = useState("");
  const [exporting, setExporting] = useState(false);
  const [view, setView] = useState(null);           // the SOS row whose photo and videos are open
  const { user: me } = useAuth();
  const superAdmin = isSuper(me);

  const loadAlerts = async (type = aType, days = aDays, query = aq) => {
    const p = new URLSearchParams();
    if (type) p.set("type", type);
    p.set("days", days);
    if (query) p.set("q", query);
    try { setAlerts((await api.get(`/admin/alerts?${p.toString()}`)).data.results || []); }
    catch { setAlerts([]); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadAlerts(); }, []);

  const exportCSV = async () => {
    setExporting(true);
    try {
      const p = new URLSearchParams();
      if (aType) p.set("type", aType);
      p.set("days", aDays);
      const res = await api.get(`/admin/alerts/export?${p.toString()}`, { responseType: "blob" });
      await saveFile(new Blob([res.data], { type: "text/csv" }), `neksathi-alerts-${aDays}d.csv`, { mime: "text/csv" });
    } catch { /* the button comes back; the admin can try again */ }
    finally { setExporting(false); }
  };

  return (
    <div className="page" data-testid="admin-alerts-page">
      <div className="container-nk">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, marginBottom: 18, flexWrap: "wrap" }}>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: 32 }}><Bell size={26} style={{ verticalAlign: "-4px" }} /> <span className="neon">Alerts</span></h1>
            <p className="muted">Every alert raised in the app: scans, SOS, tag found and card messages.</p>
          </div>
          <button className="btn btn-primary btn-sm" onClick={exportCSV} disabled={exporting} data-testid="export-csv-btn"><Download size={15} /> {exporting ? "Exporting…" : "Export CSV"}</button>
        </div>

        <div className="glass card-pad" style={{ padding: 20 }} data-testid="admin-alerts-section">
          <div style={{ display: "flex", gap: 10, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
            <Filter size={16} className="muted" />
            <select className="input" style={{ maxWidth: 180 }} value={aType} onChange={(e) => { setAType(e.target.value); loadAlerts(e.target.value, aDays, aq); }} aria-label="Alert type" data-testid="alert-type-filter">
              <option value="">All types</option>
              {ALERT_KEYS.map(([k, , label]) => <option key={k} value={k}>{label}</option>)}
            </select>
            <select className="input" style={{ maxWidth: 150 }} value={aDays} onChange={(e) => { setADays(Number(e.target.value)); loadAlerts(aType, Number(e.target.value), aq); }} aria-label="Period" data-testid="alert-days-filter">
              <option value={1}>Last 24 hours</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={0}>All time</option>
            </select>
            <input className="input" style={{ maxWidth: 200 }} placeholder="Search vehicle number" value={aq} onChange={(e) => { setAq(e.target.value); loadAlerts(aType, aDays, e.target.value); }} aria-label="Search vehicle number" data-testid="alert-plate-filter" />
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead><tr style={{ textAlign: "left", color: "var(--muted)" }}>
                <th style={th}>Vehicle / person</th><th style={th}>Type</th><th style={th}>Note</th><th style={th}>Photo / video</th><th style={th}>When</th><th style={th}>Notified</th>
              </tr></thead>
              <tbody>
                {alerts === null && <tr><td style={td} colSpan={6}><span className="muted">Loading…</span></td></tr>}
                {alerts && alerts.length === 0 && <tr><td style={td} colSpan={6}><span className="muted">No alerts for this filter.</span></td></tr>}
                {(alerts || []).map((a) => { const m = mediaOf(a); const has = m && (m.photo || m.clips.length > 0); return (
                  <tr key={a.id} data-testid={`admin-alert-${a.id}`} style={{ borderTop: "1px solid var(--panel-brd)" }}>
                    <td style={td}>{m ? a.user_name || a.number_plate : a.number_plate}</td>
                    <td style={td}><span className="chip" style={{ padding: "2px 8px", fontSize: 11 }}>{String(a.type || "").replace(/_/g, " ")}</span></td>
                    <td style={td} className="muted">{a.scanner_note || "—"}</td>
                    <td style={td} data-testid={`admin-alert-media-${a.id}`}>
                      {!m ? <span className="muted">—</span>
                        : has && superAdmin ? <button className="btn btn-ghost btn-sm" style={{ whiteSpace: "nowrap" }} onClick={() => setView(a)} data-testid={`admin-alert-open-${a.id}`}>{m.photo ? <Camera size={14} /> : <Video size={14} />} {words(m)}</button>
                        : has ? <span className="muted" style={{ fontSize: 12.5 }}>{words(m)}: only the Super Admin can open</span>
                        : m.lone ? <span className="muted" style={{ fontSize: 12.5 }}>Not sent with an SOS: only the customer can open it</span>
                        : <span className="muted" style={{ fontSize: 12.5 }}>{a.type === "sos" ? "No photo or video" : "The recording is no longer kept"}</span>}
                    </td>
                    <td style={{ ...td, whiteSpace: "nowrap" }} className="muted">{a.created_at ? new Date(a.created_at).toLocaleString() : "—"}</td>
                    <td style={td}>{a.contact_channels_count}</td>
                  </tr>
                ); })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {view && (() => { const m = mediaOf(view); return (
        <AdminModal title={`${view.type === "sos" ? "SOS" : "SOS video"}: ${view.user_name || view.number_plate || "Nek Sathi User"}`} onClose={() => setView(null)} testid="admin-alert-media-modal" width={520}>
          <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>{view.created_at ? new Date(view.created_at).toLocaleString() : ""}{view.scanner_note ? ` · ${view.scanner_note}` : ""}</p>
          <div style={{ display: "grid", gap: 12 }}>
            {m.photo && <SosPhoto sosId={view.sos_id} from="admin" quiet={false} badge="" testPrefix="admin-alert" />}
            <SosVideos sosId={view.sos_id} videos={m.clips} from="admin" testPrefix="admin-alert" />
          </div>
          <p className="muted" style={{ fontSize: 12, marginTop: 14 }}>Each time a photo or a video is opened here it is written to the activity log.</p>
        </AdminModal>
      ); })()}
    </div>
  );
}
