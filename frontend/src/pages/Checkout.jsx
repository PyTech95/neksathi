// Checkout for everything in the "Buy a QR" basket: one page, one payment.
// Name and mobile come from the profile, the address from the last order.
// The vehicles and tags are created here (or reused), then /cart/checkout makes
// one payment for all of them and the plans start as soon as it is paid.
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Lock, X, Plus, ShieldAlert, ShieldCheck, Loader2, MapPin, PenLine } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";
import { runCheckout, rupee } from "@/lib/pay";
import { PRODUCTS, plansOf, validityDays, serviceProducts, productName, isService } from "@/lib/catalog";
import { useCart, newUid, clearCart } from "@/lib/cart";
import { usePacks, packSavings } from "@/lib/packs";
import { isValidPlate, formatPlate } from "@/lib/vehicleData";
import PlateInput from "@/components/PlateInput";
import CheckoutExtras, { useQuote } from "@/components/CheckoutExtras";
import StickyBar from "@/components/StickyBar";
import { ProductIcon, TopBar, Steps } from "@/components/ShopBits";
import { useShopPlans, daysText } from "@/pages/Shop";

const digits = (s) => String(s || "").replace(/\D/g, "");
const mobile10 = (s) => digits(s).slice(-10);
const EMPTY_ADDR = { name: "", phone: "", line1: "", line2: "", city: "", pincode: "", landmark: "" };

export default function Checkout() {
  const { t } = useT();
  const nav = useNavigate();
  const { user } = useAuth();
  const plans = useShopPlans();
  const packs = usePacks();
  const [lines, saveCart] = useCart();
  const [mine, setMine] = useState({ vehicles: [], tags: [] });
  const [addr, setAddr] = useState(EMPTY_ADDR);
  const [savedAddr, setSavedAddr] = useState(false);     // filled from the last order: shown as a card
  const [editAddr, setEditAddr] = useState(false);
  const [useWallet, setUseWallet] = useState(false);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [bad, setBad] = useState({});
  const verified = !!user?.phone_verified;

  useEffect(() => {
    api.get("/vehicles").then((r) => setMine((m) => ({ ...m, vehicles: Array.isArray(r.data) ? r.data : [] }))).catch(() => {});
    api.get("/tags").then((r) => setMine((m) => ({ ...m, tags: Array.isArray(r.data) ? r.data : [] }))).catch(() => {});
    api.get("/me/orders").then((r) => {
      const last = (r.data?.items || []).find((o) => o.address?.line1);
      if (last) {
        const a = last.address;
        setAddr((cur) => ({ ...EMPTY_ADDR, ...a, line2: a.line2 || "", landmark: a.landmark || "", name: cur.name || a.name, phone: cur.phone || mobile10(a.phone) }));
        setSavedAddr(true);
      }
    }).catch(() => {});
  }, []);
  // Name and mobile from the profile.
  useEffect(() => {
    if (!user) return;
    setAddr((a) => ({ ...a, name: a.name || user.name || "", phone: a.phone || mobile10(user.phone) }));
  }, [user]);

  const rows = useMemo(() => {
    const svc = serviceProducts(plans.service);
    return lines.map((l) => {
      const product = PRODUCTS.find((p) => p.key === l.key) || svc.find((p) => p.key === l.key)
        || (String(l.key).startsWith("svc_") ? { key: l.key, kind: "service", services: [], plans: [], plan: null } : null);
      const list = isService(product) ? product.plans : plansOf(product, plans.vehicle, plans.tag);
      return { ...l, product, plan: list.find((p) => p.id === l.plan_id) };
    }).filter((r) => r.product);
  }, [lines, plans]);
  const ready = rows.filter((r) => r.plan);
  // Safety services are not shipped: no address needed unless a sticker is in the basket.
  const needsAddress = ready.some((r) => !isService(r.product));
  const gone = plans.loading ? [] : rows.filter((r) => !r.plan);
  const base = ready.reduce((s, r) => s + (r.plan.price_cents || 0), 0);
  // Packs (combos): a pack that is whole in the basket takes its saving off its own lines.
  const packed = useMemo(() => packSavings(ready.map((r) => ({ uid: r.uid, key: r.key, plan_id: r.plan_id, pack: r.pack, price: r.plan.price_cents || 0 })), packs || []),
    [ready, packs]); // eslint-disable-line react-hooks/exhaustive-deps
  const packWait = packs === null && ready.some((r) => r.pack);
  const eff = (r) => (r.plan.price_cents || 0) - (packed.save[r.uid] || 0);
  const packDisc = Object.values(packed.save).reduce((s, v) => s + v, 0);
  const top = [...ready].sort((a, b) => eff(b) - eff(a))[0];
  const quote = useQuote({
    product_type: top?.product.kind || "vehicle", plan_id: top?.plan.id,
    vehicle_id: top?.product.kind === "vehicle" ? top?.ref_id : undefined,
    tag_id: top?.product.kind === "tag" ? top?.ref_id : undefined,
    price_paise: top && packed.save[top.uid] ? eff(top) : undefined,
  });
  const refDisc = quote?.referral_discount_paise || 0;
  // a percent code (50% off, free) also comes off every other item of the cart, exactly as the server does it
  const couponRest = quote?.coupon_code && quote?.coupon_percent
    ? ready.filter((r) => r !== top).reduce((s, r) => s + Math.min(eff(r), Math.round((eff(r) * quote.coupon_percent) / 100)), 0) : 0;
  const coupon = (quote?.coupon_discount_paise || 0) + couponRest;
  const topPrice = top ? eff(top) : 0;
  const wallet = useWallet ? Math.min(quote?.wallet_usable_paise || 0, Math.max(0, topPrice - refDisc - (quote?.coupon_discount_paise || 0))) : 0;
  const pay = Math.max(0, base - packDisc - refDisc - coupon - wallet);

  const setLine = (uid, patch) => saveCart((ls) => ls.map((l) => (l.uid === uid ? { ...l, ...patch } : l)));
  const removeLine = (uid) => saveCart((ls) => ls.filter((l) => l.uid !== uid));
  const addAnother = (r) => saveCart((ls) => {
    const at = ls.map((l) => l.key).lastIndexOf(r.key);
    const next = [...ls]; next.splice(at + 1, 0, { uid: newUid(), key: r.key, plan_id: r.plan_id }); return next;
  });

  // The user's vehicles / tags of this kind that have no sticker yet: one tap to use them.
  const choices = (r) => {
    const taken = new Set(lines.filter((l) => l.uid !== r.uid).map((l) => l.ref_id).filter(Boolean));
    const list = r.product.kind === "vehicle"
      ? mine.vehicles.filter((v) => (v.vehicle_type || "car") === r.product.type || (r.product.key === "car" && v.vehicle_type === "other"))
      : mine.tags.filter((g) => g.tag_type === r.product.type);
    return list.filter((d) => !d.qr_ordered && d.plan_status !== "active" && !taken.has(d.id)).slice(0, 4);
  };

  const check = () => {
    const b = {};
    ready.forEach((r) => {
      if (isService(r.product)) return;
      const v = (r.value || "").trim();
      if (r.product.kind === "vehicle" ? !isValidPlate(v) : !v) b[r.uid] = true;
    });
    if (!needsAddress) { setBad(b); return !Object.keys(b).length; }
    if (!addr.name.trim()) b.name = true;
    if (mobile10(addr.phone).length !== 10) b.phone = true;
    if (!addr.line1.trim()) b.line1 = true;
    if (!addr.city.trim()) b.city = true;
    if (!/^\d{6}$/.test(digits(addr.pincode))) b.pincode = true;
    setBad(b);
    if (b.line1 || b.city || b.pincode) setEditAddr(true);
    return !Object.keys(b).length;
  };

  // Make (or find) the vehicle or tag for each line, so the order can point at it.
  const ensureItems = async () => {
    const out = [];
    for (const r of ready) {
      // Only a pack that is whole keeps its mark (and its price).
      const pack_id = r.pack && packed.complete[r.pack] ? r.pack : undefined;
      if (isService(r.product)) { out.push({ kind: "service", id: r.plan.id, plan_id: r.plan.id, pack_id }); continue; }
      const value = (r.value || "").trim();
      let id = r.ref_id;
      if (r.product.kind === "vehicle") {
        const plate = value.toUpperCase().replace(/\s+/g, "");
        const own = mine.vehicles.find((v) => v.id === id) || mine.vehicles.find((v) => (v.number_plate || "").replace(/\s+/g, "") === plate);
        if (own) id = own.id;
        else {
          const made = (await api.post("/vehicles", { number_plate: plate, vehicle_type: r.product.type, speed_limit_kmh: 80 })).data;
          id = made.id; setMine((m) => ({ ...m, vehicles: [made, ...m.vehicles] }));
        }
      } else {
        const own = mine.tags.find((g) => g.id === id && g.name === value);
        if (own) id = own.id;
        else {
          const made = (await api.post("/tags", { name: value, tag_type: r.product.type })).data;
          id = made.id; setMine((m) => ({ ...m, tags: [made, ...m.tags] }));
        }
      }
      if (id !== r.ref_id) setLine(r.uid, { ref_id: id });
      out.push({ kind: r.product.kind, id, plan_id: r.plan.id, pack_id });
    }
    return out;
  };

  const submit = async () => {
    setErr("");
    if (!check()) {
      setErr(t("co.fixFields"));
      setTimeout(() => { try { document.querySelector('[data-bad="1"]')?.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* ignore */ } }, 60);
      return;
    }
    setBusy("items");
    try {
      const items = await ensureItems();
      setBusy("pay");
      const address = needsAddress ? {
        name: addr.name.trim(), phone: mobile10(addr.phone), line1: addr.line1.trim(), line2: addr.line2.trim() || null,
        city: addr.city.trim(), pincode: digits(addr.pincode), landmark: addr.landmark.trim() || null,
      } : undefined;
      const create = (await api.post("/cart/checkout", { items, address, use_wallet: useWallet, coupon_code: quote?.coupon_code || undefined })).data;
      const res = await runCheckout(create);
      setBusy("confirm");
      await api.post("/cart/verify", { cart_id: create.cart_id, ...(res.dry ? {} : res) });
      clearCart();
      nav(`/paid/${create.cart_id}`, { replace: true });
    } catch (e) {
      const d = e?.response?.data?.detail;
      setErr(e?.message === "Payment cancelled" ? t("co.cancelled") : (typeof d === "string" ? d : t("co.failed")));
      setBusy("");
    }
  };

  if (!plans.loading && !rows.length) {
    return (
      <div className="ns-page" data-testid="checkout-empty">
        <TopBar title={t("co.title")} back="/shop" />
        <div className="ns-card" style={{ textAlign: "center", display: "flex", flexDirection: "column", gap: 12, alignItems: "center", padding: 24 }}>
          <b>{t("co.empty")}</b>
          <Link to="/shop" className="ns-btn" data-testid="checkout-go-shop">{t("shop.buyQr")}</Link>
        </div>
      </div>
    );
  }

  const fld = (k, label, props = {}) => (
    <div className="ns-field">
      <label htmlFor={`co-${k}`}>{label}</label>
      <input id={`co-${k}`} className="input" value={addr[k]} onChange={(e) => setAddr({ ...addr, [k]: e.target.value })}
        style={bad[k] ? { borderColor: "var(--danger)", borderWidth: 2 } : undefined} aria-invalid={bad[k] ? true : undefined} data-bad={bad[k] ? "1" : undefined} data-testid={`co-${k}`} {...props} />
    </div>
  );

  return (
    <div className="ns-page" data-testid="checkout-page">
      <TopBar title={t("co.title")} back="/shop" right={<span className="ns-sub ns-row" style={{ gap: 4, fontWeight: 700, paddingRight: 6 }}><Lock size={14} /> {t("co.secure")}</span>} />
      <Steps now={1} />

      {!verified && (
        <div className="ns-card ns-row" style={{ borderColor: "rgba(245,165,36,.55)", flexWrap: "wrap" }} data-testid="co-verify-gate">
          <ShieldAlert size={22} color="#f5a524" />
          <div style={{ flex: 1, minWidth: 180 }}><b>{t("co.verifyTitle")}</b><div className="ns-sub">{t("co.verifySub")}</div></div>
          <Link to="/settings" className="ns-btn" style={{ minHeight: 42 }} data-testid="co-verify-link"><ShieldCheck size={16} /> {t("co.verifyNow")}</Link>
        </div>
      )}

      <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} aria-labelledby="co-order-h">
        <div className="ns-row" style={{ justifyContent: "space-between" }}>
          <h2 id="co-order-h" className="ns-h3">{t(ready.length === 1 ? "co.order1" : "co.orderN", { n: ready.length })}</h2>
          <Link to="/shop" className="ns-link" data-testid="co-add-more"><Plus size={15} /> {t("co.addMore")}</Link>
        </div>
        {gone.length > 0 && <div className="ns-sub ns-warn" style={{ padding: 10, borderRadius: 12 }}>{t("co.planGone")}</div>}
        {ready.map((r, i) => {
          const name = productName(t, r.product);
          const same = ready.filter((x) => x.key === r.key);
          const n = same.findIndex((x) => x.uid === r.uid);
          const svc = isService(r.product);
          const opts = svc ? [] : choices(r);
          const isVehicle = r.product.kind === "vehicle";
          return (
            <div key={r.uid} style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: i ? 12 : 0, borderTop: i ? "1px solid var(--panel-brd)" : "none" }} data-bad={bad[r.uid] ? "1" : undefined} data-testid={`co-line-${r.key}-${n}`}>
              <div className="ns-row">
                <ProductIcon product={r.product} size={40} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800 }}>{svc ? name : `${name}${same.length > 1 ? ` ${n + 1}` : ""} · ${r.plan.name}`}</div>
                  {r.pack && packed.complete[r.pack] && <span className="ns-pill ns-ok" style={{ marginBottom: 2 }} data-testid={`co-pack-${r.uid}`}>{t("co.inPack", { name: packed.complete[r.pack].pack.name })}</span>}
                  <div className="ns-sub" style={{ fontSize: 12.5 }}>{daysText(t, validityDays(r.plan))}{svc ? ` · ${t("shop.svcNoSticker")}` : ""}</div>
                </div>
                <span className="ns-price" style={{ fontSize: 17 }}>{rupee(r.plan.price_cents)}</span>
                <button type="button" className="ns-iconbtn" style={{ width: 36, height: 36 }} onClick={() => removeLine(r.uid)} aria-label={t("co.remove", { name })} data-testid={`co-remove-${r.key}-${n}`}><X size={18} /></button>
              </div>
              {svc ? null : isVehicle ? (
                <PlateInput value={r.value || ""} onChange={(v) => setLine(r.uid, { value: v, ref_id: null })} label={t("co.vehicleNumber", { name })} testid={`co-plate-${r.key}-${n}`} scan />
              ) : (
                <div className="ns-field">
                  <label htmlFor={`co-tag-${r.uid}`}>{t(`co.tagName.${r.product.type}`)}</label>
                  <input id={`co-tag-${r.uid}`} className="input" value={r.value || ""} maxLength={80} placeholder={t(`co.tagHint.${r.product.type}`)}
                    onChange={(e) => setLine(r.uid, { value: e.target.value, ref_id: null })} style={bad[r.uid] ? { borderColor: "var(--danger)", borderWidth: 2 } : undefined} aria-invalid={bad[r.uid] ? true : undefined} data-testid={`co-tagname-${r.key}-${n}`} />
                </div>
              )}
              {bad[r.uid] && isVehicle && !(r.value || "") && <div style={{ color: "var(--danger)", fontSize: 12.5 }}>{t("co.needNumber")}</div>}
              {opts.length > 0 && (
                <div className="ns-chips" aria-label={t("co.useMine")}>
                  {opts.map((d) => (
                    <button key={d.id} type="button" className="ns-chip" style={{ minHeight: 34, fontSize: 12.5 }} aria-pressed={r.ref_id === d.id}
                      onClick={() => setLine(r.uid, { ref_id: d.id, value: isVehicle ? d.number_plate : d.name })} data-testid={`co-use-${d.id}`}>
                      {isVehicle ? formatPlate(d.number_plate) : d.name}
                    </button>
                  ))}
                </div>
              )}
              {!svc && !r.pack && n === same.length - 1 && (
                <button type="button" className="ns-link" style={{ alignSelf: "flex-start" }} onClick={() => addAnother(r)} data-testid={`co-another-${r.key}`}><Plus size={15} /> {t("co.another", { name })}</button>
              )}
            </div>
          );
        })}
      </section>

      {needsAddress && (
        <>
      <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} aria-labelledby="co-det-h">
        <div className="ns-row" style={{ justifyContent: "space-between" }}>
          <h2 id="co-det-h" className="ns-h3">{t("co.details")}</h2>
          {user?.name && <span className="ns-pill ns-ok">{t("co.fromProfile")}</span>}
        </div>
        <div className="ns-grid2 ns-stack-xs">
          {fld("name", t("co.fullName"), { autoComplete: "name", maxLength: 80 })}
          {fld("phone", t("co.mobile"), { type: "tel", inputMode: "numeric", autoComplete: "tel", maxLength: 14, placeholder: "98xxxxxxxx" })}
        </div>
      </section>

      <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} aria-labelledby="co-addr-h">
        <h2 id="co-addr-h" className="ns-h3">{t("co.deliverTo")}</h2>
        {savedAddr && !editAddr ? (
          <div className="ns-row" style={{ alignItems: "flex-start", padding: 12, borderRadius: 14, border: "2px solid #1f8a52" }} data-testid="co-saved-addr">
            <MapPin size={18} style={{ flex: "0 0 auto", marginTop: 2, color: "#1f8a52" }} />
            <div style={{ flex: 1, fontSize: 13.5, lineHeight: 1.5 }}>
              {addr.line1}{addr.line2 ? `, ${addr.line2}` : ""}<br />{addr.city} {addr.pincode}{addr.landmark ? <><br /><span className="ns-sub">{addr.landmark}</span></> : null}
            </div>
            <button type="button" className="ns-link" onClick={() => setEditAddr(true)} data-testid="co-edit-addr"><PenLine size={14} /> {t("common.edit")}</button>
          </div>
        ) : (
          <>
            {fld("line1", t("co.line1"), { autoComplete: "address-line1", maxLength: 160, placeholder: t("co.line1Hint") })}
            {fld("line2", t("co.line2"), { autoComplete: "address-line2", maxLength: 160 })}
            <div className="ns-grid2">
              {fld("city", t("co.city"), { autoComplete: "address-level2", maxLength: 80 })}
              {fld("pincode", t("co.pincode"), { inputMode: "numeric", autoComplete: "postal-code", maxLength: 6 })}
            </div>
            {fld("landmark", t("co.landmark"), { maxLength: 120 })}
          </>
        )}
        <div className="ns-sub" style={{ fontSize: 12.5 }}>{t("co.deliveryNote")}</div>
      </section>

        </>
      )}

      {quote && (
        <section className="ns-card" aria-labelledby="co-off-h" data-testid="co-offers">
          <h2 id="co-off-h" className="ns-h3">{t("co.offers")}</h2>
          <CheckoutExtras quote={quote} useWallet={useWallet} setUseWallet={setUseWallet} compact couponTotal={coupon} />
        </section>
      )}

      {!(pay === 0 && coupon > 0) && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 8 }} aria-labelledby="co-pay-h">
          <h2 id="co-pay-h" className="ns-h3">{t("co.payWith")}</h2>
          <div className="ns-chips">{["UPI", "PhonePe", "Google Pay", "Paytm", t("co.m.card"), t("co.m.net")].map((m) => <span key={m} className="ns-pill ns-info">{m}</span>)}</div>
          <div className="ns-sub" style={{ fontSize: 12.5 }}>{t("co.payNote")}</div>
        </section>
      )}

      <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 14 }} aria-label={t("co.price")} data-testid="co-price">
        {ready.map((r) => (
          <div key={r.uid} className="ns-row" style={{ justifyContent: "space-between" }}><span>{isService(r.product) ? r.plan.name : `${productName(t, r.product)} · ${r.plan.name}`}</span><span>{rupee(r.plan.price_cents)}</span></div>
        ))}
        {needsAddress && <div className="ns-row" style={{ justifyContent: "space-between" }}><span>{t("co.delivery")}</span><span style={{ color: "var(--ok)", fontWeight: 700 }}>{t("co.free")}</span></div>}
        {packDisc > 0 && <div className="ns-row" style={{ justifyContent: "space-between", color: "var(--ok)" }} data-testid="co-pack-saving"><span>{t("co.packSaving")}</span><span>−{rupee(packDisc)}</span></div>}
        {packed.broken.length > 0 && packs !== null && <div className="ns-warn" style={{ padding: "8px 10px", borderRadius: 10, fontSize: 12.5 }} data-testid="co-pack-broken">{t("co.packBroken")}</div>}
        {refDisc > 0 && <div className="ns-row" style={{ justifyContent: "space-between", color: "var(--ok)" }}><span>{t("pay.referralDiscount")}</span><span>−{rupee(refDisc)}</span></div>}
        {coupon > 0 && <div className="ns-row" style={{ justifyContent: "space-between", color: "var(--ok)" }}><span>{t("pay.coupon")} {quote?.coupon_code}</span><span>−{rupee(coupon)}</span></div>}
        {wallet > 0 && <div className="ns-row" style={{ justifyContent: "space-between", color: "var(--ok)" }}><span>{t("co.wallet")}</span><span>−{rupee(wallet)}</span></div>}
        <div className="ns-row" style={{ justifyContent: "space-between", borderTop: "1px solid var(--panel-brd)", paddingTop: 8, marginTop: 2 }}>
          <b>{t("co.toPay")}</b><b className="ns-price" style={{ fontSize: 22 }} data-testid="co-total">{rupee(pay)}</b>
        </div>
        {pay === 0 && coupon > 0 && <div style={{ color: "var(--ok)", fontWeight: 800, fontSize: 13.5 }} data-testid="co-free">{t("pay.free")}</div>}
        {!(pay === 0 && coupon > 0) && <div className="ns-sub" style={{ fontSize: 12.5 }}>{t("co.startsNow")}</div>}
      </section>

      {err && <div className="ns-card ns-bad" style={{ fontWeight: 700, fontSize: 13.5 }} role="alert" data-testid="co-error">{err}</div>}
      <StickyBar style={{ background: "var(--bg-2)", borderTop: "1px solid var(--panel-brd)" }} testid="co-paybar">
          {verified ? (
            <button type="button" className="ns-btn ns-btn-block" disabled={!!busy || !ready.length || plans.paused || packWait} onClick={submit} data-testid="co-pay">
              {busy ? <><Loader2 size={18} className="spin" /> {t(busy === "confirm" ? "co.confirming" : "co.working")}</> : <><Lock size={17} /> {pay === 0 && coupon > 0 ? t("pay.freeBtn") : t("co.payBtn", { amount: rupee(pay) })}</>}
            </button>
          ) : (
            <Link to="/settings" className="ns-btn ns-btn-block" data-testid="co-pay-locked"><ShieldCheck size={17} /> {t("co.verifyToPay")}</Link>
          )}
      </StickyBar>
    </div>
  );
}
