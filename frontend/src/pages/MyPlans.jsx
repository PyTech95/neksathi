// "My plans": everything the customer protects, how many days each plan has
// left, and one tap to renew. Buy a QR and Activate my QR sit on top.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ShoppingBag, ScanLine, RefreshCw, Loader2, ChevronRight } from "lucide-react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";
import { rupee } from "@/lib/pay";
import { renewPlan } from "@/lib/recharge";
import { formatPlate } from "@/lib/vehicleData";
import { productOf, plansOf, defaultPlan, planFeatures, validityDays, SERVICE_KEYS } from "@/lib/catalog";
import { useNavigate } from "react-router-dom";
import { useServices, offersFor, addServiceToCart } from "@/lib/services";
import BottomSheet from "@/components/BottomSheet";
import { ProductIcon, TopBar, FeatureList } from "@/components/ShopBits";
import { useShopPlans, daysText } from "@/pages/Shop";
import { PlanPromo } from "@/components/CheckoutExtras";

const SOON = 15;

export function planBadge(t, item) {
  const s = item.plan_status || "none";
  const d = item.plan_days_left || 0;
  if (s === "active" && d <= SOON) return { cls: "ns-warn", text: t("plans.endsIn", { n: d }) };
  if (s === "active") return { cls: "ns-ok", text: t("plans.daysLeft", { n: d }) };
  if (s === "grace") return { cls: "ns-bad", text: t("plans.ended") };
  if (s === "expired") return { cls: "ns-bad", text: t("plans.expired") };
  return { cls: "ns-info", text: t("plans.noPlan") };
}

export default function MyPlans() {
  const { t } = useT();
  const plans = useShopPlans();
  const svcState = useServices();
  const anyService = Object.values(svcState.services || {}).some((s) => s?.active);
  const [items, setItems] = useState(null);
  const [sheet, setSheet] = useState(null);     // item being renewed
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ ok: "", err: "" });

  const load = useCallback(async () => {
    const [v, g] = await Promise.all([
      api.get("/vehicles").then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
      api.get("/tags").then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
    ]);
    setItems([
      ...v.map((x) => ({ ...x, kind: "vehicle", product: productOf("vehicle", x.vehicle_type), title: formatPlate(x.number_plate), link: `/vehicle/${x.id}` })),
      ...g.map((x) => ({ ...x, kind: "tag", product: productOf("tag", x.tag_type) || productOf("tag", "bag"), title: x.name, link: `/tag/${x.id}` })),
    ]);
  }, []);
  useEffect(() => { load(); }, [load]);

  const order = { grace: 0, expired: 1, active: 2, none: 3 };
  const list = useMemo(() => (items || []).slice().sort((a, b) =>
    (order[a.plan_status] ?? 3) - (order[b.plan_status] ?? 3) || (a.plan_days_left || 0) - (b.plan_days_left || 0)), [items]); // eslint-disable-line react-hooks/exhaustive-deps

  const sheetPlans = sheet ? plansOf(sheet.product, plans.vehicle, plans.tag) : [];
  const openRenew = (it) => {
    const ps = plansOf(it.product, plans.vehicle, plans.tag);
    const same = ps.find((p) => p.name === it.plan_name);
    setPick((same || defaultPlan(ps) || {}).id || ""); setSheet(it); setMsg({ ok: "", err: "" });
  };
  const pay = async () => {
    setBusy(true); setMsg({ ok: "", err: "" });
    try {
      await renewPlan({ productType: sheet.kind, vehicleId: sheet.kind === "vehicle" ? sheet.id : undefined, tagId: sheet.kind === "tag" ? sheet.id : undefined, planId: pick || undefined, couponCode: quote?.coupon_code || undefined });
      setSheet(null); setMsg({ ok: t("plans.renewed"), err: "" }); load();
    } catch (e) {
      setMsg({ ok: "", err: e?.message === "Payment cancelled" ? t("co.cancelled") : (e?.response?.data?.detail || t("co.failed")) });
    } finally { setBusy(false); }
  };
  const chosen = sheetPlans.find((p) => p.id === pick);
  const [quote, setQuote] = useState(null);      // what is left to pay once a promo code is in

  return (
    <div className="ns-page" data-testid="myplans-page">
      <TopBar title={t("plans.title")} />
      <div className="ns-grid2">
        <Link to="/shop" className="ns-btn" style={{ borderRadius: 16, minHeight: 56 }} data-testid="myplans-buy"><ShoppingBag size={18} /> {t("shop.buyQr")}</Link>
        <Link to="/activate" className="ns-btn ns-btn-dark" style={{ borderRadius: 16, minHeight: 56 }} data-testid="myplans-activate"><ScanLine size={18} /> {t("shop.activateQr")}</Link>
      </div>

      {msg.ok && <div className="ns-card ns-ok" style={{ fontWeight: 700 }} role="status" data-testid="myplans-ok">{msg.ok}</div>}
      {msg.err && !sheet && <div className="ns-card ns-bad" style={{ fontWeight: 700 }} role="alert">{msg.err}</div>}

      <ServicesCard />

      {items === null && <div className="ns-card ns-row" style={{ justifyContent: "center" }}><Loader2 size={18} className="spin" /> {t("common.loading")}</div>}
      {items && !items.length && !anyService && (
        <div className="ns-card" style={{ textAlign: "center", display: "flex", flexDirection: "column", gap: 8 }} data-testid="myplans-empty">
          <b>{t("plans.emptyTitle")}</b><span className="ns-sub">{t("plans.emptySub")}</span>
        </div>
      )}

      {list.map((it) => {
        const b = planBadge(t, it);
        const s = it.plan_status || "none";
        return (
          <article key={`${it.kind}-${it.id}`} className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid={`myplans-item-${it.id}`}>
            <Link to={it.link} className="ns-row" style={{ color: "var(--text)", textDecoration: "none" }}>
              <ProductIcon product={it.product} item={it} size={42} />
              <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3, alignItems: "flex-start" }}>
                <div style={{ fontWeight: 800, fontSize: 15.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>{it.title}</div>
                <div className="ns-sub" style={{ fontSize: 12.5 }}>{t(`shop.p.${it.product.key}`)}{it.plan_name ? ` · ${it.plan_name}` : ""}</div>
                <span className={`ns-pill ${b.cls}`}>{b.text}</span>
              </div>
              <ChevronRight size={18} className="ns-sub" />
            </Link>
            {(s !== "active" || (it.plan_days_left || 0) <= SOON) && (
              <div className="ns-row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="ns-btn" style={{ flex: 1, minHeight: 44 }} onClick={() => openRenew(it)} data-testid={`myplans-renew-${it.id}`}>
                  <RefreshCw size={16} /> {t(s === "none" ? "plans.getPlan" : "plans.renewNow")}
                </button>
                {s === "none" && !it.qr_ordered && <Link to={`/shop?add=${it.product.key}`} className="ns-link">{t("plans.orderSticker")}</Link>}
              </div>
            )}
          </article>
        );
      })}

      <BottomSheet open={!!sheet} onClose={() => !busy && setSheet(null)} title={sheet ? t("plans.renewFor", { name: sheet.title }) : ""}>
        {sheet && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingBottom: 8 }}>
            {sheet.plan_status === "active" && <div className="ns-sub" style={{ fontSize: 13 }}>{t("plans.noDaysLost")}</div>}
            {!sheetPlans.length && <div className="ns-sub">{t("act.noPlans")}</div>}
            <div role="radiogroup" aria-label={t("shop.plans")} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {sheetPlans.map((pl) => (
                <div key={pl.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <button type="button" className="ns-radio" role="radio" aria-checked={pick === pl.id} onClick={() => setPick(pl.id)} data-testid={`renew-plan-${pl.code || pl.id}`}>
                    <span className="ns-dot" />
                    <span style={{ flex: 1 }}><b>{pl.name}</b>{pl.name === sheet.plan_name ? <span className="ns-pill ns-ok" style={{ marginLeft: 6 }}>{t("plans.current")}</span> : null}<span className="ns-sub" style={{ display: "block", fontSize: 12.5 }}>{daysText(t, validityDays(pl))}</span></span>
                    <span className="ns-price" style={{ fontSize: 18 }}>{rupee(pl.price_cents)}</span>
                  </button>
                  {pick === pl.id && <FeatureList items={planFeatures(sheet.product, pl)} />}
                </div>
              ))}
            </div>
            {msg.err && <div className="ns-bad" style={{ padding: 10, borderRadius: 12, fontWeight: 700, fontSize: 13 }} role="alert">{msg.err}</div>}
            {chosen && <PlanPromo productType={sheet.kind} planId={chosen.id} vehicleId={sheet.kind === "vehicle" ? sheet.id : undefined} tagId={sheet.kind === "tag" ? sheet.id : undefined} onQuote={setQuote} />}
            {chosen && (
              <button type="button" className="ns-btn ns-btn-block" disabled={busy || plans.paused} onClick={pay} data-testid="renew-pay">
                {busy ? <Loader2 size={18} className="spin" /> : null} {quote?.coupon_code && quote.pay_paise === 0 ? t("pay.freeBtn") : t("co.payBtn", { amount: rupee(quote?.coupon_code ? quote.pay_paise : chosen.price_cents) })}
              </button>
            )}
          </div>
        )}
      </BottomSheet>
    </div>
  );
}

// The five safety services: which are on (and until when), renew or get each.
function ServicesCard() {
  const { t } = useT();
  const nav = useNavigate();
  const svc = useServices();
  if (!svc.ready || !svc.services) return null;
  const planOf = (k) => {
    const sub = (svc.subscriptions || []).find((s) => (s.services || []).includes(k) && s.status !== "expired");
    return sub ? (svc.plans || []).find((p) => p.id === sub.plan_id) : null;
  };
  return (
    <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 4 }} aria-labelledby="mp-svc-h" data-testid="myplans-services">
      <h2 id="mp-svc-h" className="ns-h3">{t("svc.title")}</h2>
      <div className="ns-sub" style={{ fontSize: 12.5, marginBottom: 4 }}>{t("svc.titleSub")}</div>
      {SERVICE_KEYS.map((k) => {
        const s = svc.services[k] || {};
        const renew = s.active && s.days_left <= 15 ? planOf(k) : null;
        const offer = offersFor(svc.plans, k).any;
        return (
          <div key={k} className="ns-row" style={{ padding: "8px 0", borderTop: "1px solid var(--panel-brd)", flexWrap: "wrap" }} data-testid={`myplans-svc-${k}`}>
            <div style={{ flex: "1 1 160px", minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 14.5 }}>{t(`svcn.${k}`)}</div>
              <div className="ns-sub" style={{ fontSize: 12.5 }}>{s.active ? `${t("plans.daysLeft", { n: s.days_left })}${s.source && s.source !== s.name && s.source !== t(`svcn.${k}`) ? ` · ${s.source}` : ""}` : t(`svcn.${k}.line`)}</div>
            </div>
            {s.active && !renew && <span className="ns-pill ns-ok">{t("plans.active")}</span>}
            {renew && <button type="button" className="ns-btn" style={{ minHeight: 38, fontSize: 13, padding: "0 12px" }} onClick={() => nav(addServiceToCart(renew))} data-testid={`myplans-svc-renew-${k}`}>{t("plans.renewNow")}</button>}
            {!s.active && offer && <button type="button" className="ns-btn ns-btn-ghost" style={{ minHeight: 38, fontSize: 13, padding: "0 12px" }} onClick={() => nav(`/shop?add=svc_${(offersFor(svc.plans, k).single || offer).id}`)} data-testid={`myplans-svc-get-${k}`}>{t("svc.getFrom", { price: rupee((offersFor(svc.plans, k).single || offer).price_cents) })}</button>}
          </div>
        );
      })}
    </section>
  );
}
