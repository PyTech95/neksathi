// "Activate my QR": for a customer who got a sticker from a shop or a
// distributor. Scan it (or type the 6-digit code), say what it is for, and it is
// set up. If it came without a plan, choose one and pay on the same screen.
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ScanLine, Search, BadgeCheck, Loader2, CheckCircle2, MessageCircle } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";
import { rupee } from "@/lib/pay";
import { renewPlan } from "@/lib/recharge";
import { PRODUCTS, plansOf, defaultPlan, planFeatures, validityDays } from "@/lib/catalog";
import { isValidPlate } from "@/lib/vehicleData";
import { waNumber } from "@/lib/whatsapp";
import PlateInput from "@/components/PlateInput";
import { ProductIcon, TopBar, BuyActivateTabs, FeatureList } from "@/components/ShopBits";
import { useShopPlans, daysText } from "@/pages/Shop";

const QrSerialScanner = lazy(() => import("@/components/QrSerialScanner"));
const mobile10 = (s) => String(s || "").replace(/\D/g, "").slice(-10);

export default function Activate() {
  const { t } = useT();
  const nav = useNavigate();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const plans = useShopPlans();
  const [code, setCode] = useState(params.get("serial") || "");
  const [scan, setScan] = useState(false);
  const [finding, setFinding] = useState(false);
  const [found, setFound] = useState(null);         // the /qr/find answer
  const [key, setKey] = useState("");               // product picked
  const [value, setValue] = useState("");           // number plate or tag name
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(null);           // { id, kind, product }
  const [planId, setPlanId] = useState("");
  const [paid, setPaid] = useState(false);
  const [chat, setChat] = useState("");

  useEffect(() => { api.get("/public/app-config").then((r) => setChat(waNumber(r.data?.whatsapp_chat))).catch(() => {}); }, []);

  const find = async (raw) => {
    const v = String(raw ?? code).trim();
    setErr(""); setFound(null); setDone(null);
    if (!v) { setErr(t("act.typeCode")); return; }
    setFinding(true);
    try {
      const r = (await api.get(`/qr/find?value=${encodeURIComponent(v)}`)).data;
      if (!r.ok) { setErr(r.message || t("act.notFound")); return; }
      setFound(r);
      const kind = r.intended_type === "tag" ? "tag" : "vehicle";
      const sub = PRODUCTS.find((p) => p.kind === kind && p.type === r.intended_subtype);
      setKey(sub ? sub.key : kind === "tag" ? "" : "car");
      setValue("");
    } catch (e) { setErr(e?.response?.data?.detail || t("act.notFound")); }
    finally { setFinding(false); }
  };
  // /activate?serial=NS-… finds it straight away.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (params.get("serial")) find(params.get("serial")); }, []);

  const isCard = found?.intended_type === "card";
  const kind = found?.intended_type === "tag" ? "tag" : "vehicle";
  const options = PRODUCTS.filter((p) => p.kind === kind);
  const product = PRODUCTS.find((p) => p.key === key);
  const productPlans = useMemo(() => plansOf(done?.product || product, plans.vehicle, plans.tag), [done, product, plans]);
  useEffect(() => { if (done && !planId && productPlans.length) setPlanId(defaultPlan(productPlans).id); }, [done, planId, productPlans]);
  const plan = productPlans.find((p) => p.id === planId);

  const activate = async () => {
    setErr("");
    if (!product) { setErr(t("act.pickType")); return; }
    if (product.kind === "vehicle" ? !isValidPlate(value) : !value.trim()) { setErr(t(product.kind === "vehicle" ? "co.needNumber" : "act.needName")); return; }
    setBusy(true);
    try {
      const payload = product.kind === "vehicle"
        ? { number_plate: value.toUpperCase(), vehicle_type: product.type, speed_limit_kmh: 80 }
        : { name: value.trim(), tag_type: product.type };
      const r = (await api.post("/qr/claim", { serial_no: found.serial_no, product_type: product.kind, payload })).data;
      setDone({ id: r.id, kind: product.kind, product });
    } catch (e) { setErr(e?.response?.data?.detail || t("act.failed")); }
    finally { setBusy(false); }
  };

  const payPlan = async () => {
    setErr(""); setBusy(true);
    try {
      await renewPlan({ productType: done.kind, vehicleId: done.kind === "vehicle" ? done.id : undefined, tagId: done.kind === "tag" ? done.id : undefined, planId });
      setPaid(true);
    } catch (e) {
      setErr(e?.message === "Payment cancelled" ? t("co.cancelled") : (e?.response?.data?.detail || t("co.failed")));
    } finally { setBusy(false); }
  };
  const itemLink = done ? (done.kind === "tag" ? `/tag/${done.id}` : `/vehicle/${done.id}`) : "/dashboard";

  return (
    <div className="ns-page" data-testid="activate-page">
      <TopBar title={t("shop.getProtected")} right={<Link to="/get-help" className="ns-link" style={{ padding: "0 8px" }}>{t("shop.help")}</Link>} />
      <BuyActivateTabs active="activate" />

      {!done && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} aria-labelledby="act-scan-h">
          <h2 id="act-scan-h" className="ns-h3">{t("act.step1")}</h2>
          <button type="button" className="ns-btn ns-btn-dark ns-btn-block" onClick={() => setScan(true)} data-testid="act-scan">
            <ScanLine size={19} /> {t("act.scan")}
          </button>
          <div className="ns-field">
            <label htmlFor="act-code">{t("act.orType")}</label>
            <div className="ns-row" style={{ gap: 8 }}>
              <input id="act-code" className="input" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") find(); }}
                inputMode="text" autoCapitalize="characters" placeholder="482913" maxLength={60} style={{ flex: 1, minWidth: 0, fontSize: 18, letterSpacing: 1 }} data-testid="act-code" />
              <button type="button" className="ns-btn" style={{ minHeight: 48 }} onClick={() => find()} disabled={finding} data-testid="act-find">
                {finding ? <Loader2 size={17} className="spin" /> : <Search size={17} />} {t("act.find")}
              </button>
            </div>
          </div>
        </section>
      )}

      {err && <div className="ns-card ns-bad" style={{ fontWeight: 700, fontSize: 13.5 }} role="alert" data-testid="act-error">{err}</div>}

      {found && !done && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12, border: "2px solid #1f8a52" }} aria-labelledby="act-found-h" data-testid="act-found">
          <div className="ns-row" style={{ alignItems: "flex-start" }}>
            <span className="ns-tile tone-green"><BadgeCheck size={22} /></span>
            <div style={{ flex: 1 }}>
              <h2 id="act-found-h" className="ns-h3">{t("act.found")}</h2>
              <div className="ns-sub">{found.serial_no}{found.shop ? ` · ${t("act.fromShop", { shop: found.shop })}` : ""}{found.org_name ? ` · ${found.org_name}` : ""}</div>
            </div>
          </div>
          {isCard ? (
            <Link to={`/claim/${found.serial_no}`} className="ns-btn ns-btn-block" data-testid="act-card">{t("act.continue")}</Link>
          ) : (
            <>
              <h3 className="ns-h3" style={{ fontSize: 15 }}>{t(kind === "tag" ? "act.step2tag" : "act.step2")}</h3>
              <div className="ns-grid4" role="radiogroup" aria-label={t("act.whatFor")}>
                {options.map((p) => (
                  <button key={p.key} type="button" role="radio" aria-checked={key === p.key} onClick={() => setKey(p.key)} data-testid={`act-type-${p.key}`}
                    style={{ border: key === p.key ? "2px solid #d01c3f" : "1px solid var(--panel-brd)", background: "var(--bg-2)", color: "var(--text)", borderRadius: 14, padding: "10px 4px", display: "flex", flexDirection: "column", alignItems: "center", gap: 6, font: "inherit", fontSize: 12, fontWeight: 700, cursor: "pointer", minHeight: 86 }}>
                    <ProductIcon product={p} size={20} />
                    <span style={{ textAlign: "center", lineHeight: 1.2 }}>{t(`act.t.${p.key}`)}</span>
                  </button>
                ))}
              </div>
              {product && (product.kind === "vehicle" ? (
                <PlateInput value={value} onChange={setValue} label={t("act.vehicleNumber")} testid="act-plate" scan />
              ) : (
                <div className="ns-field">
                  <label htmlFor="act-name">{t(`co.tagName.${product.type}`)}</label>
                  <input id="act-name" className="input" value={value} maxLength={80} placeholder={t(`co.tagHint.${product.type}`)} onChange={(e) => setValue(e.target.value)} data-testid="act-name" />
                </div>
              ))}
              {user && <div className="ns-sub" style={{ fontSize: 13 }}>{t("act.alertsTo")} <b style={{ color: "var(--text)" }}>{user.name}{user.phone ? ` · ${mobile10(user.phone)}` : ""}</b></div>}
              <button type="button" className="ns-btn ns-btn-block" disabled={busy || !product} onClick={activate} data-testid="act-activate">
                {busy ? <Loader2 size={18} className="spin" /> : <CheckCircle2 size={18} />} {t("act.activateNow")}
              </button>
            </>
          )}
        </section>
      )}

      {done && !paid && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="act-done">
          <div className="ns-row"><CheckCircle2 size={30} color="#1f8a52" /><div><b style={{ fontSize: 17 }}>{t("act.activated")}</b><div className="ns-sub">{t("act.choosePlan")}</div></div></div>
          {productPlans.length === 0 && <div className="ns-sub">{t("act.noPlans")}</div>}
          <div role="radiogroup" aria-label={t("shop.plans")} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {productPlans.map((pl) => (
              <div key={pl.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <button type="button" className="ns-radio" role="radio" aria-checked={planId === pl.id} onClick={() => setPlanId(pl.id)} data-testid={`act-plan-${pl.code || pl.id}`}>
                  <span className="ns-dot" />
                  <span style={{ flex: 1 }}><b>{pl.name}</b><span className="ns-sub" style={{ display: "block", fontSize: 12.5 }}>{daysText(t, validityDays(pl))}</span></span>
                  <span className="ns-price" style={{ fontSize: 18 }}>{rupee(pl.price_cents)}</span>
                </button>
                {planId === pl.id && <FeatureList items={planFeatures(done.product, pl)} />}
              </div>
            ))}
          </div>
          {plan && (
            <button type="button" className="ns-btn ns-btn-block" disabled={busy || plans.paused} onClick={payPlan} data-testid="act-pay">
              {busy ? <Loader2 size={18} className="spin" /> : null} {t("co.payBtn", { amount: rupee(plan.price_cents) })}
            </button>
          )}
          <button type="button" className="ns-btn ns-btn-ghost ns-btn-block" onClick={() => nav(itemLink)} data-testid="act-later">{t("act.payLater")}</button>
        </section>
      )}

      {paid && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "center", textAlign: "center", padding: 22 }} data-testid="act-paid">
          <CheckCircle2 size={46} color="#1f8a52" />
          <b style={{ fontSize: 19 }}>{t("act.allSet")}</b>
          <div className="ns-sub">{t("act.allSetSub")}</div>
          <Link to={itemLink} className="ns-btn ns-btn-block" data-testid="act-open-item">{t("act.openItem")}</Link>
          <Link to="/dashboard" className="ns-btn ns-btn-ghost ns-btn-block">{t("paid.home")}</Link>
        </section>
      )}

      {!done && (
        <p className="ns-sub" style={{ margin: 0, fontSize: 13 }}>
          {t("act.noPlanNote")}{" "}
          {chat && <a href={`https://wa.me/${chat}?text=${encodeURIComponent(t("act.waText"))}`} target="_blank" rel="noopener noreferrer" className="ns-link"><MessageCircle size={14} /> {t("act.whatsappUs")}</a>}
        </p>
      )}

      {scan && (
        <Suspense fallback={null}>
          <QrSerialScanner onDetected={(v) => { setScan(false); setCode(v); find(v); }} onCancel={() => setScan(false)} />
        </Suspense>
      )}
    </div>
  );
}
