// Customer home: stickers the customer scanned that still wait for approval, and
// stickers Nek Sathi approved whose plan is still to be paid in the app.
// Tapping a card opens "Activate my QR", where the request can be seen, cancelled or paid.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Clock, ChevronRight, CheckCircle2 } from "lucide-react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";

export default function WaitingActivations() {
  const { t } = useT();
  const [items, setItems] = useState([]);
  useEffect(() => {
    let live = true;
    // waiting for a yes, or approved by Nek Sathi with the plan still to be paid in the app
    api.get("/me/activations").then((r) => { if (live) setItems((r.data?.items || []).filter((x) => x.status === "pending" || (x.status === "approved" && x.needs_payment))); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const waiting = items.filter((x) => x.status === "pending");
  const toPay = items.filter((x) => x.status !== "pending");
  if (!items.length) return null;
  const card = (list, line, green, testid) => (
    <Link to="/activate" className="ns-card" data-testid={testid} style={{ textDecoration: "none", color: "inherit", display: "flex", gap: 12, alignItems: "center", border: `2px solid ${green ? "#1f8a52" : "#f59e0b"}` }}>
      {green ? <CheckCircle2 size={22} color="#1f8a52" style={{ flex: "0 0 auto" }} /> : <Clock size={22} color="#b45309" style={{ flex: "0 0 auto" }} />}
      <div style={{ flex: 1, minWidth: 0 }}>
        <b style={{ display: "block", overflowWrap: "anywhere" }}>{list.map((x) => x.label).join(", ")}</b>
        <span className="ns-sub" style={{ fontSize: 13 }}>{line}</span>
      </div>
      <ChevronRight size={18} style={{ flex: "0 0 auto", opacity: 0.6 }} />
    </Link>
  );
  return (
    <>
      {toPay.length > 0 && card(toPay, t("act.payHome"), true, "dashboard-topay")}
      {waiting.length > 0 && card(waiting, t("act.waitTitle"), false, "dashboard-waiting")}
    </>
  );
}
