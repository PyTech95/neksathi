import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";

// One combined safety timeline for the whole family circle — every member's
// events (theft / SIM / power-off / offline / SOS / crash / over-speed), newest
// first, with filter chips (All / Crash / SOS / Theft / Speed). The Crash filter
// is the family-facing "crash list" the client asked for.
const KINDS = {
  theft: { icon: "🚨", label: "Intruder / theft" },
  sim: { icon: "📱", label: "SIM changed" },
  power_off: { icon: "⚠️", label: "Phone switched off" },
  offline: { icon: "📴", label: "Phone offline" },
  sos: { icon: "🆘", label: "SOS" },
  crash: { icon: "💥", label: "Crash detected" },
  overspeed: { icon: "⚡", label: "Over the speed limit" },
};
const STATUS = {
  pending: { label: "Pending", bg: "#fee2e2", fg: "#b91c1c" },
  help_coming: { label: "Help coming", bg: "#fef3c7", fg: "#b45309" },
  safe: { label: "Safe", bg: "#dcfce7", fg: "#15803d" },
  resolved: { label: "Resolved", bg: "#e5e7eb", fg: "#374151" },
  false_alarm: { label: "False alarm", bg: "#e5e7eb", fg: "#6b7280" },
  info: { label: "", bg: "", fg: "" },
};
const FILTERS = [
  { key: "all", label: "All" },
  { key: "crash", label: "Crashes" },
  { key: "sos", label: "SOS" },
  { key: "theft", label: "Theft" },
  { key: "overspeed", label: "Speed" },
];

export default function FamilyTimeline() {
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState("all");
  const [err, setErr] = useState(false);

  const load = async () => {
    try {
      const { data } = await api.get("/me/timeline");
      setRows(Array.isArray(data) ? data : []);
      setErr(false);
    } catch (_) {
      setErr(true);
      setRows([]);
    }
  };
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, []);

  const shown = useMemo(() => {
    if (!rows) return [];
    if (filter === "all") return rows;
    return rows.filter((r) => r.kind === filter);
  }, [rows, filter]);

  return (
    <div style={{ maxWidth: 680, margin: "0 auto", padding: "16px" }}>
      <h2 style={{ margin: "4px 0 2px", fontSize: 22 }}>Family safety timeline</h2>
      <p style={{ margin: "0 0 12px", color: "#6b7280", fontSize: 14 }}>
        Every alert from you and your family circle, newest first.
      </p>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        {FILTERS.map((f) => (
          <button key={f.key} onClick={() => setFilter(f.key)} data-testid={`tl-filter-${f.key}`}
            style={{
              padding: "6px 14px", borderRadius: 999, cursor: "pointer", fontSize: 14, fontWeight: 600,
              border: "1px solid " + (filter === f.key ? "#2563eb" : "#d1d5db"),
              background: filter === f.key ? "#2563eb" : "#fff",
              color: filter === f.key ? "#fff" : "#374151",
            }}>
            {f.label}
          </button>
        ))}
      </div>

      {rows === null && <div style={{ color: "#6b7280", padding: 20, textAlign: "center" }}>Loading…</div>}
      {rows !== null && err && (
        <div style={{ color: "#b91c1c", padding: 16, background: "#fee2e2", borderRadius: 10 }}>
          Couldn’t load the timeline. Pull to refresh.
        </div>
      )}
      {rows !== null && !err && shown.length === 0 && (
        <div style={{ color: "#6b7280", padding: 28, textAlign: "center", background: "#f9fafb", borderRadius: 12 }}>
          No alerts yet. Everything is calm. 🌿
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {shown.map((r) => {
          const k = KINDS[r.kind] || { icon: "🔔", label: r.kind || "Alert" };
          const s = STATUS[r.status] || STATUS.info;
          const t = r.telemetry || {};
          return (
            <div key={r.id} data-testid={`tl-row-${r.id}`}
              style={{ display: "flex", gap: 12, padding: 12, background: "#fff", border: "1px solid #eef0f3",
                       borderRadius: 12, boxShadow: "0 1px 2px rgba(0,0,0,0.04)" }}>
              <div style={{ fontSize: 26, lineHeight: "30px" }}>{k.icon}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                  <div style={{ fontWeight: 700 }}>{k.label}</div>
                  <div style={{ fontSize: 12, color: "#9ca3af", whiteSpace: "nowrap" }}>{timeAgo(r.created_at)}</div>
                </div>
                <div style={{ fontSize: 14, color: "#374151", marginTop: 2 }}>
                  {r.is_me ? "You" : r.owner_name}
                  {t.speed_kmh != null && <> · {Math.round(t.speed_kmh)} km/h</>}
                  {t.vehicle_no && <> · {t.vehicle_no}</>}
                </div>
                <div style={{ marginTop: 8, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  {s.label && (
                    <span style={{ fontSize: 12, fontWeight: 700, padding: "3px 10px", borderRadius: 999,
                                   background: s.bg, color: s.fg }}>{s.label}</span>
                  )}
                  {r.latitude != null && r.longitude != null && (
                    <a href={`https://maps.google.com/?q=${r.latitude},${r.longitude}`} target="_blank" rel="noreferrer"
                       style={{ fontSize: 13, color: "#2563eb", fontWeight: 600, textDecoration: "none" }}>
                      📍 Location
                    </a>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function timeAgo(ts) {
  try {
    const s = Math.max(0, Math.round((Date.now() - new Date(ts).getTime()) / 1000));
    if (s < 60) return "just now";
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} h ago`;
    return `${Math.round(h / 24)} d ago`;
  } catch (_) { return ""; }
}
