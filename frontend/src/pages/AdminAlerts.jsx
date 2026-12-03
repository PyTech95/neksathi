// Admin → Alerts: every alert raised in the app (scans, SOS, tag found, card
// messages), with filters and a CSV export. This list used to sit at the
// bottom of the Dashboard; it has its own page now.
import { useEffect, useState } from "react";
import { Bell, Download, Filter } from "lucide-react";
import api from "@/lib/api";
import { saveFile } from "@/lib/files";
import { ALERT_KEYS } from "@/lib/alertTypes";

const th = { padding: "8px 10px", fontWeight: 600, fontSize: 12, textTransform: "uppercase", letterSpacing: ".04em" };
const td = { padding: "12px 10px" };

export default function AdminAlerts() {
  const [alerts, setAlerts] = useState(null);       // null = loading
  const [aType, setAType] = useState("");
  const [aDays, setADays] = useState(30);
  const [aq, setAq] = useState("");
  const [exporting, setExporting] = useState(false);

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
                <th style={th}>Vehicle / item</th><th style={th}>Type</th><th style={th}>Note</th><th style={th}>When</th><th style={th}>Notified</th>
              </tr></thead>
              <tbody>
                {alerts === null && <tr><td style={td} colSpan={5}><span className="muted">Loading…</span></td></tr>}
                {alerts && alerts.length === 0 && <tr><td style={td} colSpan={5}><span className="muted">No alerts for this filter.</span></td></tr>}
                {(alerts || []).map((a) => (
                  <tr key={a.id} data-testid={`admin-alert-${a.id}`} style={{ borderTop: "1px solid var(--panel-brd)" }}>
                    <td style={td}>{a.number_plate}</td>
                    <td style={td}><span className="chip" style={{ padding: "2px 8px", fontSize: 11 }}>{String(a.type || "").replace(/_/g, " ")}</span></td>
                    <td style={td} className="muted">{a.scanner_note || "—"}</td>
                    <td style={{ ...td, whiteSpace: "nowrap" }} className="muted">{a.created_at ? new Date(a.created_at).toLocaleString() : "—"}</td>
                    <td style={td}>{a.contact_channels_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
