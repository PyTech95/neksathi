// This week's driving: how many over-speed alerts each family member had in
// the last 7 days and their top speed. The same numbers go out in the weekly
// family recap.
import { useEffect, useState } from "react";
import { Gauge } from "lucide-react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";

export default function DrivingWeekCard() {
  const { t } = useT();
  const [d, setD] = useState(null);
  useEffect(() => { api.get("/me/driving-week").then((r) => setD(r.data)).catch(() => {}); }, []);
  if (!d || !Array.isArray(d.members)) return null;
  return (
    <div className="glass" style={{ padding: 18, borderRadius: 20, marginTop: 18 }} data-testid="driving-week">
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <span style={{ width: 44, height: 44, borderRadius: 12, display: "grid", placeItems: "center", background: "rgba(233,37,70,.12)", color: "#e92546", flex: "0 0 auto" }}><Gauge size={22} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <b style={{ fontSize: 15.5 }}>{t("drv.title")}</b>
          <div className="muted" style={{ fontSize: 13 }}>{d.total ? t("drv.sub") : t("drv.none")}</div>
        </div>
      </div>
      {d.total > 0 && (
        <ul style={{ listStyle: "none", margin: "12px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          {d.members.filter((m) => m.count > 0).map((m) => (
            <li key={m.user_id} style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 14 }} data-testid={`drv-${m.user_id}`}>
              <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{m.name}</b>
              <span style={{ flex: "0 0 auto" }}>{t("drv.row", { n: m.count, top: m.top_kmh })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
