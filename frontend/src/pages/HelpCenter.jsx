// Help in the app: WhatsApp / call / write to us, help with a recent order,
// quick answers, and the customer's own questions (support tickets).
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { MessageCircle, Phone, PenLine, ChevronDown } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";
import { waNumber } from "@/lib/whatsapp";
import { COMPANY, POLICY } from "@/lib/company";
import { TopBar } from "@/components/ShopBits";

const FAQ = ["activate", "arrive", "renew", "refund", "private"];
const ORDER_DONE = new Set(["delivered", "cancelled", "refunded"]);

export default function HelpCenter() {
  const { t } = useT();
  const { user } = useAuth();
  const [chat, setChat] = useState("");
  const [orders, setOrders] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [open, setOpen] = useState(0);

  useEffect(() => {
    api.get("/public/app-config").then((r) => setChat(waNumber(r.data?.whatsapp_chat))).catch(() => {});
    api.get("/me/orders").then((r) => setOrders((r.data?.items || []).filter((o) => o.status !== "pending_payment").slice(0, 3))).catch(() => {});
    api.get("/support/tickets/me").then((r) => setTickets(Array.isArray(r.data) ? r.data.slice(0, 3) : [])).catch(() => {});
  }, []);

  const fullName = (user?.name || "").trim().replace(/\s+/g, " ");
  const call = String(COMPANY.supportPhone || "").replace(/[^\d+]/g, "") || (chat ? `+${chat}` : "");
  const wa = (text) => `https://wa.me/${chat}?text=${encodeURIComponent(text)}`;
  const vars = { min: POLICY.deliveryDaysMin, max: POLICY.deliveryDaysMax, grace: POLICY.graceDays };

  return (
    <div className="ns-page" data-testid="help-page">
      <TopBar title={t("help.title")} />

      <section style={{ background: "#167a43", color: "#fff", borderRadius: 20, padding: 18, display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="ns-h2" style={{ fontSize: 21 }}>{fullName ? t("help.hiName", { name: fullName }) : t("help.hi")}</div>
        <div style={{ fontSize: 13.5, opacity: 0.92, lineHeight: 1.45 }}>{t("help.heroSub")}</div>
        {chat && (
          <a href={wa(t("help.waText"))} target="_blank" rel="noopener noreferrer" className="ns-btn ns-btn-white" style={{ minHeight: 52 }} data-testid="help-whatsapp">
            <MessageCircle size={19} /> {t("help.chatWa")}
          </a>
        )}
        <div className="ns-grid2">
          {call && <a href={`tel:${call}`} className="ns-btn" style={{ background: "transparent", border: "1px solid rgba(255,255,255,.6)", minHeight: 46 }} data-testid="help-call"><Phone size={16} /> {t("help.call")}</a>}
          <Link to="/support" className="ns-btn" style={{ background: "transparent", border: "1px solid rgba(255,255,255,.6)", minHeight: 46, gridColumn: call ? undefined : "1 / -1" }} data-testid="help-write"><PenLine size={16} /> {t("help.write")}</Link>
        </div>
      </section>

      {orders.length > 0 && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} aria-labelledby="help-ord-h">
          <h2 id="help-ord-h" className="ns-h3">{t("help.orderHelp")}</h2>
          {orders.map((o) => {
            const ref = `#${String(o.id).slice(0, 6).toUpperCase()}`;
            const what = `${o.number_plate || ""} · ${o.plan_name || ""}`.replace(/^ · | · $/g, "");
            return (
              <div key={o.id} className="ns-row" style={{ padding: 10, borderRadius: 14, border: "1px solid var(--panel-brd)" }} data-testid={`help-order-${o.id}`}>
                <Link to={`/orders/${o.id}`} style={{ flex: 1, minWidth: 0, color: "var(--text)", textDecoration: "none" }}>
                  <div style={{ fontWeight: 800, fontSize: 14 }}>{t("help.orderRef", { ref })} · {what}</div>
                  <div className="ns-sub" style={{ fontSize: 12.5 }}>{t(`help.os.${ORDER_DONE.has(o.status) ? o.status : ["shipped", "out_for_delivery"].includes(o.status) ? "shipped" : "printing"}`)}</div>
                </Link>
                {chat
                  ? <a href={wa(t("help.waOrder", { ref, what }))} target="_blank" rel="noopener noreferrer" className="ns-pill ns-ok" style={{ padding: "8px 12px", textDecoration: "none" }}>{t("help.ask")}</a>
                  : <Link to={`/orders/${o.id}`} className="ns-pill ns-ok" style={{ padding: "8px 12px", textDecoration: "none" }}>{t("help.open")}</Link>}
              </div>
            );
          })}
          {chat && <div className="ns-sub" style={{ fontSize: 12 }}>{t("help.refNote")}</div>}
        </section>
      )}

      <section className="ns-card" style={{ paddingTop: 6, paddingBottom: 6 }} aria-labelledby="help-faq-h">
        <h2 id="help-faq-h" className="ns-h3" style={{ margin: "8px 0 4px" }}>{t("help.quick")}</h2>
        {FAQ.map((k, i) => (
          <div key={k} style={{ borderTop: "1px solid var(--panel-brd)" }}>
            <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)} data-testid={`help-faq-${k}`}
              style={{ width: "100%", minHeight: 52, display: "flex", alignItems: "center", gap: 10, border: "none", background: "none", font: "inherit", fontWeight: 700, fontSize: 14.5, color: "var(--text)", textAlign: "left", padding: "6px 0", cursor: "pointer" }}>
              <span style={{ flex: 1 }}>{t(`help.q.${k}`)}</span>
              <ChevronDown size={16} style={{ transform: open === i ? "rotate(180deg)" : "none", flex: "0 0 auto" }} />
            </button>
            {open === i && <p className="ns-sub" style={{ margin: "0 0 12px", fontSize: 13.5, lineHeight: 1.5 }}>{t(`help.a.${k}`, vars)}</p>}
          </div>
        ))}
      </section>

      <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} aria-labelledby="help-mine-h">
        <div className="ns-row" style={{ justifyContent: "space-between" }}>
          <h2 id="help-mine-h" className="ns-h3">{t("help.mine")}</h2>
          <Link to="/support" className="ns-link" data-testid="help-all-tickets">{t(tickets.length ? "help.seeAll" : "help.askNew")}</Link>
        </div>
        {!tickets.length && <div className="ns-sub" style={{ fontSize: 13 }}>{t("help.noTickets")}</div>}
        {tickets.map((k) => (
          <Link key={k.id} to="/support" className="ns-row" style={{ color: "var(--text)", textDecoration: "none" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{k.subject}</div>
              <div className="ns-sub" style={{ fontSize: 12.5 }}>{k.created_at ? new Date(k.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : ""}</div>
            </div>
            <span className={`ns-pill ${["resolved", "closed"].includes(k.status) ? "ns-ok" : "ns-warn"}`}>{t(`help.ts.${["resolved", "closed"].includes(k.status) ? "done" : k.status === "in_progress" ? "working" : "open"}`)}</span>
          </Link>
        ))}
      </section>
    </div>
  );
}
