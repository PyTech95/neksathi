// Customer home: stickers the customer scanned that still wait for approval.
// Tapping it opens "Activate my QR", where the request can be seen or cancelled.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Clock, ChevronRight } from "lucide-react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";

export default function WaitingActivations() {
  const { t } = useT();
  const [items, setItems] = useState([]);
  useEffect(() => {
    let live = true;
    api.get("/me/activations").then((r) => { if (live) setItems((r.data?.items || []).filter((x) => x.status === "pending")); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!items.length) return null;
  return (
    <Link to="/activate" className="ns-card" data-testid="dashboard-waiting" style={{ textDecoration: "none", color: "inherit", display: "flex", gap: 12, alignItems: "center", border: "2px solid #f59e0b" }}>
      <Clock size={22} color="#b45309" style={{ flex: "0 0 auto" }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <b style={{ display: "block", overflowWrap: "anywhere" }}>{items.map((x) => x.label).join(", ")}</b>
        <span className="ns-sub" style={{ fontSize: 13 }}>{t("act.waitTitle")}</span>
      </div>
      <ChevronRight size={18} style={{ flex: "0 0 auto", opacity: 0.6 }} />
    </Link>
  );
}
