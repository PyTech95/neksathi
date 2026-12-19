import { useEffect, useState } from "react";
import api from "@/lib/api";

// Super-Admin crash list — every crash across users, newest first, filterable by
// status, with the owner's name/phone (for a quick call), telemetry and location.
const STATUS = {
  pending: { label: "Pending", bg: "#fee2e2", fg: "#b91c1c" },
  help_coming: { label: "Help coming", bg: "#fef3c7", fg: "#b45309" },
  safe: { label: "User safe", bg: "#dcfce7", fg: "#15803d" },
  resolved: { label: "Resolved", bg: "#e5e7eb", fg: "#374151" },
  false_alarm: { label: "False alarm", bg: "#e5e7eb", fg: "#6b7280" },
};
const TABS = ["all", "pending", "help_coming", "safe", "resolved", "false_alarm"];

export default function AdminCrashes() {
  const [rows, setRows] = useState(null);
  const [tab, setTab] = useState("all");

  const load = async (status) => {
    try {
      const q = status && status !== "all" ? `?status=${status}` : "";
      const { data } = await api.get(`/admin/crash-events${q}`);
      setRows(Array.isArray(data) ? data : []);
    } catch (_) { setRows([]); }
  };
  useEffect(() => { load(tab); const t = setInterval(() => load(tab), 20000); return () => clearInterval(t); }, [tab]);

  return (
    <div style={{ maxWidth: 820, margin: "0 auto", padding: 16 }}>
      <h2 style={{ margin: "4px 0 12px" }}>Crash reports</h2>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        {TABS.map((s) => (
          <button key={s} onClick={() => setTab(s)}
            style={{ padding: "6px 12px", borderRadius: 999, cursor: "pointer", fontSize: 13, fontWeight: 600,
                     border: "1px solid " + (tab === s ? "#2563eb" : "#d1d5db"),
                     background: tab === s ? "#2563eb" : "#fff", color: tab === s ? "#fff" : "#374151" }}>
            {s === "all" ? "All" : (STATUS[s]?.label || s)}
          </button>
        ))}
      </div>

      {rows === null && <div style={{ color: "#6b7280", padding: 20 }}>Loading…</div>}
      {rows !== null && rows.length === 0 && (
        <div style={{ color: "#6b7280", padding: 24, textAlign: "center", background: "#f9fafb", borderRadius: 12 }}>
          No crash reports in this view.
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {(rows || []).map((r) => {
          const s = STATUS[r.status] || { label: r.status, bg: "#e5e7eb", fg: "#374151" };
          const t = r.telemetry || {};
          return (
            <div key={r.id} style={{ padding: 14, background: "#fff", border: "1px solid #eef0f3", borderRadius: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                <div style={{ fontWeight: 700 }}>💥 {r.owner_name || "User"}</div>
                <span style={{ fontSize: 12, fontWeight: 700, padding: "3px 10px", borderRadius: 999, background: s.bg, color: s.fg }}>
                  {s.label}
                </span>
              </div>
              <div style={{ fontSize: 13, color: "#374151", marginTop: 6, display: "flex", gap: 12, flexWrap: "wrap" }}>
                {t.speed_kmh != null && <span>Speed: {Math.round(t.speed_kmh)} km/h</span>}
                {t.impact_g != null && <span>Impact: {t.impact_g}g</span>}
                {t.vehicle_no && <span>Vehicle: {t.vehicle_no}</span>}
                {t.battery != null && <span>Battery: {t.battery}%</span>}
                {t.network && <span>Network: {t.network}</span>}
              </div>
              <div style={{ marginTop: 8, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}>
                <span style={{ color: "#9ca3af" }}>{fmt(r.created_at)}</span>
                {r.owner_phone && <a href={`tel:${r.owner_phone}`} style={{ color: "#2563eb", fontWeight: 600, textDecoration: "none" }}>📞 {r.owner_phone}</a>}
                {r.latitude != null && (
                  <a href={`https://maps.google.com/?q=${r.latitude},${r.longitude}`} target="_blank" rel="noreferrer"
                     style={{ color: "#2563eb", fontWeight: 600, textDecoration: "none" }}>📍 Location</a>
                )}
                {r.responder_count > 0 && <span style={{ color: "#15803d" }}>👥 {r.responder_count} coming</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function fmt(ts) { try { return new Date(ts).toLocaleString(); } catch (_) { return ""; } }
