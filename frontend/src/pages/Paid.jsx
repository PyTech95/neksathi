// After paying for the basket: "Paid. You are protected" — the plans are
// already running, the stickers are on their way.
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CheckCircle2, Check, QrCode, Package, Home, Users, MessageCircle, Loader2, RefreshCw } from "lucide-react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";
import { rupee } from "@/lib/pay";
import { productOf } from "@/lib/catalog";
import { waNumber } from "@/lib/whatsapp";
import { refreshServices } from "@/lib/services";
import { ProductIcon } from "@/components/ShopBits";

const STAGES = [
  ["paid", ["paid"]],
  ["printing", ["generating", "printed"]],
  ["shipped", ["shipped", "out_for_delivery"]],
  ["delivered", ["delivered"]],
];

export default function Paid() {
  const { cartId } = useParams();
  const { t } = useT();
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [chat, setChat] = useState("");

  const load = useCallback(() => {
    setErr("");
    api.get(`/me/cart/${cartId}`).then((r) => { setData(r.data); if ((r.data?.services || []).length) refreshServices(); }).catch((e) => setErr(e?.response?.data?.detail || t("paid.loadFail")));
  }, [cartId, t]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get("/public/app-config").then((r) => setChat(waNumber(r.data?.whatsapp_chat))).catch(() => {}); }, []);

  if (err) return <div className="ns-page"><div className="ns-card ns-bad" role="alert">{err}</div><Link to="/dashboard" className="ns-btn">{t("paid.home")}</Link></div>;
  if (!data) return <div className="ns-page"><div className="ns-card ns-row" style={{ justifyContent: "center" }}><Loader2 className="spin" size={18} /> {t("common.loading")}</div></div>;

  const orders = data.orders || [];
  const ref = `#${String(cartId).slice(0, 6).toUpperCase()}`;
  const items = orders.map((o) => ({ ...o, product: productOf(o.product_type === "tag" ? "tag" : "vehicle", o.product_type === "tag" ? o.tag_type : o.vehicle_type) || productOf("vehicle", "car") }));
  const services = (data.services || []).map((s) => ({ ...s, product: { kind: "service", services: s.services, tone: (s.services || []).length > 1 ? "green" : "blue" } }));
  const names = [...new Set([...items.map((o) => t(`shop.p.${o.product.key}`)), ...services.map((s) => s.plan_name)])].join(", ");
  // The whole basket moves together: show the least advanced order.
  const at = orders.length ? Math.min(...orders.map((o) => Math.max(0, STAGES.findIndex(([, list]) => list.includes(o.status))))) : 0;
  const first = orders[0];
  const svcLeft = (s) => (s.expires_at ? Math.max(0, Math.ceil((new Date(s.expires_at) - Date.now()) / 86400000)) : 0);

  if (!data.paid) {
    return (
      <div className="ns-page" data-testid="paid-waiting">
        <div className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "center", textAlign: "center", padding: 24 }}>
          <Loader2 size={34} className="spin" />
          <b style={{ fontSize: 17 }}>{t("paid.waiting")}</b>
          <div className="ns-sub">{t("paid.waitingSub")}</div>
          <button type="button" className="ns-btn" onClick={load} data-testid="paid-refresh"><RefreshCw size={16} /> {t("paid.check")}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="ns-page" data-testid="paid-page">
      <section style={{ background: "#167a43", color: "#fff", borderRadius: 22, padding: 20, display: "flex", flexDirection: "column", gap: 8 }}>
        <CheckCircle2 size={44} />
        <h1 className="ns-h1" style={{ fontSize: 25 }}>{t("paid.title")}</h1>
        <div style={{ fontSize: 14, opacity: 0.92 }}>{t("paid.amount", { amount: rupee(data.amount_paise), ref })}</div>
        <div style={{ fontSize: 14, lineHeight: 1.5 }}>{t(orders.length ? "paid.activeNow" : "paid.activeNowSvc", { names })}</div>
      </section>

      <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} aria-labelledby="paid-items-h">
        <h2 id="paid-items-h" className="ns-h3">{t("paid.services")}</h2>
        {items.map((o) => (
          <div key={o.id} className="ns-row" data-testid={`paid-item-${o.id}`}>
            <ProductIcon product={o.product} size={20} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800 }}>{o.number_plate || t(`shop.p.${o.product.key}`)}</div>
              <div className="ns-sub" style={{ fontSize: 12.5 }}>{o.plan_name}{o.plan?.days_left ? ` · ${t("plans.daysLeft", { n: o.plan.days_left })}` : ""}</div>
            </div>
            <span className={`ns-pill ${o.plan?.status === "active" ? "ns-ok" : "ns-warn"}`}>{o.plan?.status === "active" ? t("plans.active") : t("plans.starting")}</span>
          </div>
        ))}
        {services.map((s) => (
          <div key={s.id} className="ns-row" data-testid={`paid-svc-${s.id}`}>
            <ProductIcon product={s.product} size={20} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800 }}>{s.plan_name}</div>
              <div className="ns-sub" style={{ fontSize: 12.5 }}>{(s.services || []).map((k) => t(`svcn.${k}`)).join(" · ")}{svcLeft(s) ? ` · ${t("plans.daysLeft", { n: svcLeft(s) })}` : ""}</div>
            </div>
            <span className={`ns-pill ${s.status === "active" ? "ns-ok" : "ns-warn"}`}>{s.status === "active" ? t("plans.active") : t("plans.starting")}</span>
          </div>
        ))}
      </section>

      {orders.length > 0 && <section className="ns-card" aria-labelledby="paid-track-h">
        <h2 id="paid-track-h" className="ns-h3" style={{ marginBottom: 10 }}>{t("paid.status")}</h2>
        <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          {STAGES.map(([key], i) => {
            const done = i <= at;
            return (
              <li key={key} className="ns-row" style={{ alignItems: "flex-start" }}>
                <span style={{ width: 26, height: 26, borderRadius: "50%", flex: "0 0 auto", display: "grid", placeItems: "center", background: done ? "#1f8a52" : "transparent", border: done ? "none" : "2px solid var(--panel-brd)", color: "#fff" }}>
                  {done ? <Check size={15} strokeWidth={3} /> : null}
                </span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 800, fontSize: 14, color: i === at + 1 ? "var(--accent)" : undefined }}>{t(`paid.st.${key}`)}</div>
                  <div className="ns-sub" style={{ fontSize: 12.5 }}>{t(`paid.st.${key}.sub`)}</div>
                </div>
              </li>
            );
          })}
        </ol>
      </section>}

      <Link to="/family" className="ns-card ns-row" style={{ textDecoration: "none", color: "var(--text)" }} data-testid="paid-family">
        <span className="ns-tile tone-green"><Users size={20} /></span>
        <div style={{ flex: 1 }}><b>{t("paid.familyTitle")}</b><div className="ns-sub" style={{ fontSize: 12.5 }}>{t("paid.familySub")}</div></div>
        <span className="ns-link">{t("paid.invite")}</span>
      </Link>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {first && (
          <Link to={first.product_type === "tag" ? `/tag/${first.tag_id}` : `/vehicle/${first.vehicle_id}`} className="ns-btn ns-btn-block" data-testid="paid-show-qr">
            <QrCode size={18} /> {t("paid.showQr")}
          </Link>
        )}
        <div className="ns-grid2">
          {first && <Link to={`/orders/${first.id}`} className="ns-btn ns-btn-ghost" data-testid="paid-track"><Package size={17} /> {t("paid.track")}</Link>}
          <Link to="/dashboard" className="ns-btn ns-btn-ghost" data-testid="paid-home"><Home size={17} /> {t("paid.home")}</Link>
        </div>
        {chat && (
          <a href={`https://wa.me/${chat}?text=${encodeURIComponent(t("paid.waText", { ref }))}`} target="_blank" rel="noopener noreferrer" className="ns-link" style={{ alignSelf: "center" }} data-testid="paid-whatsapp">
            <MessageCircle size={15} /> {t("paid.question")}
          </a>
        )}
      </div>
    </div>
  );
}
