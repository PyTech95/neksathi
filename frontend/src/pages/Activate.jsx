// "Activate my QR": for a customer who has stickers in hand, from a shop, a
// distributor or straight from Nek Sathi. Every sticker has its own QR and
// nothing is printed to type, so they are scanned: a car takes two (front,
// back), a bike may add the helmet, a tag one or two. Then the customer says
// what they are for, picks the plan and sends the request for approval.
//  - Stickers from a shop's box: the shop that sold them accepts it.
//  - Stickers straight from Nek Sathi: Nek Sathi (the admin) accepts it. If the
//    plan is not paid yet, the customer pays here after the approval.
// Either way the customer sees "Waiting for approval from Nek Sathi".
//  - A sticker made for an organisation's members is set up at once, as before.
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ScanLine, BadgeCheck, Loader2, CheckCircle2, MessageCircle, Clock, XCircle } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";
import { rupee } from "@/lib/pay";
import { renewPlan } from "@/lib/recharge";
import { PlanPromo } from "@/components/CheckoutExtras";
import { PRODUCTS, plansOf, defaultPlan, planFeatures, validityDays } from "@/lib/catalog";
import { isValidPlate } from "@/lib/vehicleData";
import { waNumber } from "@/lib/whatsapp";
import PlateInput from "@/components/PlateInput";
import StickerSlots from "@/components/StickerSlots";
import { stickerSlots, slotsReady, slotSerials } from "@/lib/stickerSlots";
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
  const [quote, setQuote] = useState(null);      // what is left to pay once a promo code is in
  const [paid, setPaid] = useState(false);
  const [chat, setChat] = useState("");
  const [stickers, setStickers] = useState([]);     // one per place (front, back, helmet…): see StickerSlots
  const [sent, setSent] = useState(null);           // the request that now waits for approval
  const [mine, setMine] = useState([]);             // my requests (waiting, or answered lately)
  const [paying, setPaying] = useState("");         // id of the approved request being paid for
  const [paidFor, setPaidFor] = useState(null);     // the approved request whose plan was just paid
  const loadMine = () => api.get("/me/activations").then((r) => setMine(r.data?.items || [])).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadMine(); }, []);

  useEffect(() => { api.get("/public/app-config").then((r) => setChat(waNumber(r.data?.whatsapp_chat))).catch(() => {}); }, []);

  const find = async (raw) => {
    const v = String(raw ?? code).trim();
    setErr(""); setFound(null); setDone(null); setSent(null); setStickers([]); setPlanId("");
    if (!v) { setErr(t("act.typeCode")); return; }
    setFinding(true);
    try {
      const r = (await api.get(`/qr/find?value=${encodeURIComponent(v)}`)).data;
      if (!r.ok) { setErr(r.message || t("act.notFound")); return; }
      setFound(r);
      setStickers([{ value: v, serial: r.serial_no, state: "ok", text: t("act.scanned") }]);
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
  const approval = !!found?.needs_approval;          // activated after approval (a shop's box, or Nek Sathi's own stock)
  const direct = found?.source === "direct";         // straight from Nek Sathi: Nek Sathi approves, and its price is shown
  useEffect(() => { if ((done || approval) && !planId && productPlans.length) setPlanId(defaultPlan(productPlans).id); }, [done, approval, planId, productPlans]);
  const plan = productPlans.find((p) => p.id === planId);
  const slots = useMemo(() => (product ? stickerSlots(product.kind, product.type) : []), [product]);
  const slotCount = slots.length;
  useEffect(() => { setStickers((x) => (x.length > slotCount && slotCount ? x.slice(0, slotCount) : x)); }, [slotCount]);
  const pick = (k) => { setKey(k); setPlanId(""); };
  // Ask about one more scanned sticker: it must be free and from the same place as the first.
  const checkSticker = async (value) => {
    const r = (await api.get(`/qr/find?value=${encodeURIComponent(value)}`)).data;
    if (!r.ok) return { ok: false, text: r.message || t("act.notFound") };
    if (!!r.needs_approval !== approval || (r.org_name || "") !== (found?.org_name || "") || (r.shop || "") !== (found?.shop || "")) return { ok: false, serial: r.serial_no, text: t("act.otherStock") };
    return { ok: true, serial: r.serial_no, text: t("act.scanned") };
  };
  const checkForm = () => {
    if (!product) { setErr(t("act.pickType")); return false; }
    if (product.kind === "vehicle" ? !isValidPlate(value) : !value.trim()) { setErr(t(product.kind === "vehicle" ? "co.needNumber" : "act.needName")); return false; }
    if (!slotsReady(slots, stickers)) { setErr(t(product.kind === "vehicle" ? "act.needAll" : "act.needOne")); return false; }
    return true;
  };
  // Send the request: the shop that sold the stickers accepts it, or Nek Sathi for its own stickers.
  const askApproval = async () => {
    setErr("");
    if (!checkForm()) return;
    if (!plan) { setErr(t("act.pickPlan")); return; }
    setBusy(true);
    try {
      const body = product.kind === "vehicle"
        ? { kind: "vehicle", number_plate: value.toUpperCase(), vehicle_type: product.type }
        : { kind: "tag", tag_type: product.type, item_name: value.trim() };
      const r = (await api.post("/me/activations", { ...body, serials: slotSerials(stickers), plan_id: plan.id })).data;
      setSent(r); setFound(null); loadMine();
    } catch (e) { setErr(e?.response?.data?.detail || t("act.failed")); }
    finally { setBusy(false); }
  };
  const cancelAsk = async (r) => {
    try { await api.delete(`/me/activations/${r.id}`); } catch { /* already answered: the list says so */ }
    if (sent?.id === r.id) setSent(null);
    loadMine();
  };
  // Approved by Nek Sathi with "the customer pays in the app": pay for the plan that was chosen.
  const payApproved = async (r) => {
    setErr(""); setPaying(r.id);
    try {
      await renewPlan({ productType: r.kind, vehicleId: r.kind === "vehicle" ? r.vehicle_id : undefined, tagId: r.kind === "tag" ? r.tag_id : undefined, planId: r.plan_id });
      setPaidFor(r);
    } catch (e) {
      setErr(e?.message === "Payment cancelled" ? t("co.cancelled") : (e?.response?.data?.detail || t("co.failed")));
    } finally { setPaying(""); loadMine(); }
  };

  const activate = async () => {
    setErr("");
    if (!checkForm()) return;
    setBusy(true);
    try {
      const payload = product.kind === "vehicle"
        ? { number_plate: value.toUpperCase(), vehicle_type: product.type, speed_limit_kmh: 80 }
        : { name: value.trim(), tag_type: product.type };
      const serials = slotSerials(stickers);
      const r = (await api.post("/qr/claim", { serial_no: serials[0] || found.serial_no, product_type: product.kind, payload, extra_serials: serials.slice(1) })).data;
      setDone({ id: r.id, kind: product.kind, product });
    } catch (e) { setErr(e?.response?.data?.detail || t("act.failed")); }
    finally { setBusy(false); }
  };

  const payPlan = async () => {
    setErr(""); setBusy(true);
    try {
      await renewPlan({ productType: done.kind, vehicleId: done.kind === "vehicle" ? done.id : undefined, tagId: done.kind === "tag" ? done.id : undefined, planId, couponCode: quote?.coupon_code || undefined });
      setPaid(true);
    } catch (e) {
      setErr(e?.message === "Payment cancelled" ? t("co.cancelled") : (e?.response?.data?.detail || t("co.failed")));
    } finally { setBusy(false); }
  };
  const itemLink = done ? (done.kind === "tag" ? `/tag/${done.id}` : `/vehicle/${done.id}`)
    : paidFor ? (paidFor.kind === "tag" ? `/tag/${paidFor.tag_id}` : `/vehicle/${paidFor.vehicle_id}`) : "/dashboard";

  return (
    <div className="ns-page" data-testid="activate-page">
      <TopBar title={t("shop.getProtected")} right={<Link to="/get-help" className="ns-link" style={{ padding: "0 8px" }}>{t("shop.help")}</Link>} />
      <BuyActivateTabs active="activate" />

      {/* my requests that wait for approval, and one that was not approved lately */}
      {!sent && mine.filter((r) => r.status === "pending").map((r) => (
        <section key={r.id} className="ns-card" style={{ display: "flex", gap: 12, alignItems: "flex-start", border: "2px solid #f59e0b" }} data-testid={`act-waiting-${r.label}`}>
          <Clock size={24} color="#b45309" style={{ flex: "0 0 auto", marginTop: 2 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <b>{r.label}</b>
            <div className="ns-sub" style={{ fontSize: 13 }}>{t("act.waitTitle")}</div>
            <div className="ns-sub" style={{ fontSize: 12.5 }}>{chat ? t("act.wait24", { number: `+${chat}` }) : t("act.wait24None")}</div>
            <button type="button" className="ns-link" style={{ background: "none", border: 0, padding: "6px 0 0", cursor: "pointer", font: "inherit", fontSize: 13 }} onClick={() => cancelAsk(r)} data-testid={`act-cancel-${r.label}`}>{t("act.cancelReq")}</button>
          </div>
        </section>
      ))}
      {/* approved by Nek Sathi, the plan is still to be paid */}
      {!sent && !paidFor && mine.filter((r) => r.status === "approved" && r.needs_payment).map((r) => (
        <section key={r.id} className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10, border: "2px solid #1f8a52" }} data-testid={`act-topay-${r.label}`}>
          <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
            <CheckCircle2 size={24} color="#1f8a52" style={{ flex: "0 0 auto", marginTop: 2 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <b style={{ overflowWrap: "anywhere" }}>{t("act.payTitle", { label: r.label })}</b>
              <div className="ns-sub" style={{ fontSize: 13 }}>{t("act.paySub", { plan: r.plan_name || "", amount: rupee(r.plan_price_paise) })}</div>
            </div>
          </div>
          <button type="button" className="ns-btn ns-btn-block" disabled={!!paying || plans.paused} onClick={() => payApproved(r)} data-testid={`act-topay-btn-${r.label}`}>
            {paying === r.id ? <Loader2 size={18} className="spin" /> : null} {t("co.payBtn", { amount: rupee(r.plan_price_paise) })}
          </button>
        </section>
      ))}
      {!sent && mine.filter((r) => r.status === "rejected").slice(0, 1).map((r) => (
        <section key={r.id} className="ns-card ns-bad" style={{ display: "flex", gap: 12, alignItems: "flex-start" }} data-testid={`act-rejected-${r.label}`}>
          <XCircle size={22} style={{ flex: "0 0 auto", marginTop: 2 }} />
          <div style={{ flex: 1, minWidth: 0 }}><b>{t("act.notApproved")}</b><div style={{ fontSize: 13 }}>{t("act.notApprovedSub", { label: r.label })}</div></div>
        </section>
      ))}

      {sent && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "center", textAlign: "center", padding: 22 }} data-testid="act-sent">
          <Clock size={46} color="#b45309" />
          <b style={{ fontSize: 19 }} data-testid="act-sent-title">{t("act.waitTitle")}</b>
          <div className="ns-sub">{t("act.waitSub", { label: sent.label })}</div>
          <div className="ns-sub" style={{ fontSize: 13.5, fontWeight: 600 }} data-testid="act-sent-contact">
            {chat ? <>{t("act.wait24", { number: `+${chat}` })} <a href={`https://wa.me/${chat}`} target="_blank" rel="noopener noreferrer" className="ns-link"><MessageCircle size={14} /> {t("act.whatsappUs")}</a></> : t("act.wait24None")}
          </div>
          <Link to="/dashboard" className="ns-btn ns-btn-block" data-testid="act-sent-home">{t("paid.home")}</Link>
          <button type="button" className="ns-btn ns-btn-ghost ns-btn-block" onClick={() => cancelAsk(sent)} data-testid="act-sent-cancel">{t("act.cancelReq")}</button>
        </section>
      )}

      {!done && !sent && !paidFor && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} aria-labelledby="act-scan-h">
          <h2 id="act-scan-h" className="ns-h3">{t("act.step1")}</h2>
          <button type="button" className="ns-btn ns-btn-dark ns-btn-block" onClick={() => setScan(true)} disabled={finding} data-testid="act-scan">
            {finding ? <Loader2 size={19} className="spin" /> : <ScanLine size={19} />} {t("act.scan")}
          </button>
          <div className="ns-sub" style={{ fontSize: 13 }}>{t("act.scanHint")}</div>
        </section>
      )}

      {err && <div className="ns-card ns-bad" style={{ fontWeight: 700, fontSize: 13.5 }} role="alert" data-testid="act-error">{err}</div>}

      {found && !done && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12, border: "2px solid #1f8a52" }} aria-labelledby="act-found-h" data-testid="act-found">
          <div className="ns-row" style={{ alignItems: "flex-start" }}>
            <span className="ns-tile tone-green"><BadgeCheck size={22} /></span>
            <div style={{ flex: 1 }}>
              <h2 id="act-found-h" className="ns-h3">{t("act.found")}</h2>
              {(found.shop || found.org_name) && <div className="ns-sub">{[found.shop ? t("act.fromShop", { shop: found.shop }) : "", found.org_name || ""].filter(Boolean).join(" · ")}</div>}
            </div>
          </div>
          {isCard ? (
            <Link to={`/claim/${found.serial_no}`} className="ns-btn ns-btn-block" data-testid="act-card">{t("act.continue")}</Link>
          ) : (
            <>
              <h3 className="ns-h3" style={{ fontSize: 15 }}>{t(kind === "tag" ? "act.step2tag" : "act.step2")}</h3>
              <div className="ns-grid4" role="radiogroup" aria-label={t("act.whatFor")}>
                {options.map((p) => (
                  <button key={p.key} type="button" role="radio" aria-checked={key === p.key} onClick={() => pick(p.key)} data-testid={`act-type-${p.key}`}
                    style={{ border: key === p.key ? "2px solid #d01c3f" : "1px solid var(--panel-brd)", background: "var(--bg-2)", color: "var(--text)", borderRadius: 14, padding: "10px 4px", display: "flex", flexDirection: "column", alignItems: "center", gap: 6, font: "inherit", fontSize: 12, fontWeight: 700, cursor: "pointer", minHeight: 86 }}>
                    <ProductIcon product={p} size={40} />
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
              {product && (
                <>
                  <h3 className="ns-h3" style={{ fontSize: 15 }}>{t("act.step3")}</h3>
                  <StickerSlots slots={slots} items={stickers} onChange={(x) => { setErr(""); setStickers(x); }} check={checkSticker} locked={[0]} testid="act-sticker"
                    slotLabel={(k) => t(`act.slot.${k}`)} labels={{ scan: t("act.scanBtn"), again: t("act.scanAgain"), checking: t("act.checking"), ok: t("act.scanned"), same: t("act.same"), remove: t("act.remove") }} />
                  <div className="ns-sub" style={{ fontSize: 13 }}>{t(product.kind === "tag" ? "act.step3hint.tag" : product.type === "bike" ? "act.step3hint.bike" : "act.step3hint.vehicle")}</div>
                </>
              )}
              {product && approval && (
                <>
                  <h3 className="ns-h3" style={{ fontSize: 15 }}>{t(direct ? "act.step4.direct" : "act.step4")}</h3>
                  {productPlans.length === 0 && <div className="ns-sub">{t("act.noPlans")}</div>}
                  <div role="radiogroup" aria-label={t("shop.plans")} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {productPlans.map((pl) => (
                      <button key={pl.id} type="button" className="ns-radio" role="radio" aria-checked={planId === pl.id} onClick={() => setPlanId(pl.id)} data-testid={`act-ask-plan-${pl.code || pl.id}`}>
                        <span className="ns-dot" />
                        <span style={{ flex: 1 }}><b>{pl.name}</b><span className="ns-sub" style={{ display: "block", fontSize: 12.5 }}>{daysText(t, validityDays(pl))}</span></span>
                        {direct && <span className="ns-price" style={{ fontSize: 18 }}>{rupee(pl.price_cents)}</span>}
                      </button>
                    ))}
                  </div>
                  <div className="ns-sub" style={{ fontSize: 13 }} data-testid="act-approval-note">{t(direct ? "act.approvalNote.direct" : "act.approvalNote")}</div>
                </>
              )}
              {user && <div className="ns-sub" style={{ fontSize: 13 }}>{t("act.alertsTo")} <b style={{ color: "var(--text)" }}>{user.name}{user.phone ? ` · ${mobile10(user.phone)}` : ""}</b></div>}
              {approval ? (
                <button type="button" className="ns-btn ns-btn-block" disabled={busy || !product} onClick={askApproval} data-testid="act-ask">
                  {busy ? <Loader2 size={18} className="spin" /> : <CheckCircle2 size={18} />} {t("act.sendApproval")}
                </button>
              ) : (
                <button type="button" className="ns-btn ns-btn-block" disabled={busy || !product} onClick={activate} data-testid="act-activate">
                  {busy ? <Loader2 size={18} className="spin" /> : <CheckCircle2 size={18} />} {t("act.activateNow")}
                </button>
              )}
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
          {plan && <PlanPromo productType={done.kind} planId={plan.id} vehicleId={done.kind === "vehicle" ? done.id : undefined} tagId={done.kind === "tag" ? done.id : undefined} onQuote={setQuote} />}
          {plan && (
            <button type="button" className="ns-btn ns-btn-block" disabled={busy || plans.paused} onClick={payPlan} data-testid="act-pay">
              {busy ? <Loader2 size={18} className="spin" /> : null} {quote?.coupon_code && quote.pay_paise === 0 ? t("pay.freeBtn") : t("co.payBtn", { amount: rupee(quote?.coupon_code ? quote.pay_paise : plan.price_cents) })}
            </button>
          )}
          <button type="button" className="ns-btn ns-btn-ghost ns-btn-block" onClick={() => nav(itemLink)} data-testid="act-later">{t("act.payLater")}</button>
        </section>
      )}

      {(paid || paidFor) && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "center", textAlign: "center", padding: 22 }} data-testid="act-paid">
          <CheckCircle2 size={46} color="#1f8a52" />
          <b style={{ fontSize: 19 }}>{t("act.allSet")}</b>
          <div className="ns-sub">{t("act.allSetSub")}</div>
          <Link to={itemLink} className="ns-btn ns-btn-block" data-testid="act-open-item">{t("act.openItem")}</Link>
          <Link to="/dashboard" className="ns-btn ns-btn-ghost ns-btn-block">{t("paid.home")}</Link>
        </section>
      )}

      {!done && !sent && !paidFor && (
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
