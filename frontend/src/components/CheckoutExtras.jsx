// Shown above "You pay" on every checkout: the referral discount (when the
// customer joined with a friend's code) and the choice to use wallet balance.
import { useEffect, useState } from "react";
import api from "@/lib/api";
import { inr } from "@/lib/money";
import { useT } from "@/lib/i18n";
import { Gift, Wallet, TicketPercent } from "lucide-react";
import LegalLine from "@/components/LegalLine";

// Ask the server what this plan will cost this customer, before they pay.
// `kind` is "new" (a QR order) or "renewal". The coupon the customer typed
// lives here too: the pages only send `quote.coupon_code` when they pay.
export function useQuote({ product_type, plan_id, vehicle_id, tag_id, kind = "new", price_paise }) {
  const [quote, setQuote] = useState(null);
  const [coupon, setCoupon] = useState("");
  useEffect(() => {
    if (!plan_id) { setQuote(null); return undefined; }
    let live = true;
    const p = new URLSearchParams({ product_type, plan_id, kind });
    if (coupon) p.set("coupon", coupon);
    if (vehicle_id) p.set("vehicle_id", vehicle_id);
    if (tag_id) p.set("tag_id", tag_id);
    if (price_paise != null) p.set("price_paise", String(price_paise));     // part of a pack: quote on what is left
    api.get(`/me/checkout/quote?${p.toString()}`).then((r) => { if (live) setQuote({ ...r.data, setCoupon, coupon_tried: coupon }); }).catch(() => { if (live) setQuote(null); });
    return () => { live = false; };
  }, [product_type, plan_id, vehicle_id, tag_id, kind, coupon, price_paise]);
  return quote;
}

// Rupee amounts for the page: what is taken off and what is left to pay.
export function quoteMath(quote, planRs, useWallet) {
  const refDiscRs = (quote?.referral_discount_paise || 0) / 100;
  const walletRs = (quote?.wallet_usable_paise || 0) / 100;
  const couponRs = (quote?.coupon_discount_paise || 0) / 100;
  const payRs = Math.max(0, Math.round((planRs - refDiscRs - couponRs - (useWallet ? walletRs : 0)) * 100) / 100);
  return { refDiscRs, walletRs, couponRs, payRs };
}

// `couponTotal` (paise) is what the code takes off the whole purchase when that
// is more than `quote.coupon_discount_paise` (a percent code on a cart of several items).
// The promo code box for paying ONE plan (a renewal in My plans, the first plan
// of a sticker just activated). It asks the server what is left to pay and
// tells the page through onQuote(quote): the page sends quote.coupon_code when
// it pays and shows quote.pay_paise on its button.
export function PlanPromo({ productType, planId, vehicleId, tagId, onQuote }) {
  const quote = useQuote({ kind: "renewal", product_type: productType === "tag" ? "tag" : "vehicle", plan_id: planId, vehicle_id: vehicleId, tag_id: tagId });
  useEffect(() => { if (onQuote) onQuote(quote); }, [quote]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <CheckoutExtras quote={quote} compact noWallet />
      {quote?.coupon_code && quote.pay_paise === 0 && <PlanFree />}
    </>
  );
}
function PlanFree() {
  const { t } = useT();
  return <div style={{ color: "var(--ok)", fontWeight: 800, fontSize: 13.5 }} data-testid="plan-free">{t("pay.free")}</div>;
}

export default function CheckoutExtras({ quote, useWallet, setUseWallet, compact = false, couponTotal, noWallet = false }) {
  const { t } = useT();
  const [code, setCode] = useState("");
  if (!quote) return null;
  const pad = compact ? "8px 0" : 12;
  const apply = () => quote.setCoupon && quote.setCoupon(code.trim().toUpperCase());
  return (
    <div style={{ margin: compact ? "10px 0 0" : "6px 0 10px", display: "grid", gap: 8 }} data-testid="checkout-extras">
      {quote.referral_discount_paise > 0 && (
        <div className={compact ? "" : "glass"} style={{ padding: pad, borderRadius: 12, display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", fontSize: 13.5 }} data-testid="referral-discount">
          <span className="nk-inline"><Gift size={15} color="#10b981" /> {t("pay.referralDiscount")} ({quote.friend_discount_pct}%)</span>
          <b style={{ color: "var(--ok)" }}>−{inr(quote.referral_discount_paise)}</b>
        </div>
      )}
      {(quote.coupon_code ? (
        <div className={compact ? "" : "glass"} style={{ padding: pad, borderRadius: 12, display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", fontSize: 13.5 }} data-testid="coupon-applied">
          <span className="nk-inline"><TicketPercent size={15} color="#10b981" /> {t("pay.coupon")} {quote.coupon_code}
            <button type="button" onClick={() => { setCode(""); quote.setCoupon(""); }} style={{ border: 0, background: "none", color: "var(--muted)", textDecoration: "underline", cursor: "pointer", font: "inherit", fontSize: 12.5, marginLeft: 6 }} data-testid="coupon-remove">{t("pay.couponRemove")}</button></span>
          <b style={{ color: "var(--ok)" }}>−{inr(couponTotal ?? quote.coupon_discount_paise)}</b>
        </div>
      ) : (
        <div data-testid="coupon-box">
          <label htmlFor="coupon-input" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13.5, fontWeight: 700, marginBottom: 6 }}><TicketPercent size={15} color="#10b981" /> {t("pay.coupon")}</label>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="input" style={{ flex: "1 1 auto", minWidth: 0 }} value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20))} placeholder={t("pay.couponPlaceholder")} id="coupon-input" autoCapitalize="characters" autoComplete="off" data-testid="coupon-input"
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } }} />
            <button type="button" className="btn btn-ghost" style={{ flex: "0 0 auto", whiteSpace: "nowrap" }} onClick={apply} disabled={code.trim().length < 3} data-testid="coupon-apply">{t("pay.couponApply")}</button>
          </div>
          {quote.coupon_error && quote.coupon_tried && <p style={{ color: "var(--danger)", fontSize: 12.5, marginTop: 6 }} data-testid="coupon-error">{quote.coupon_error}</p>}
        </div>
      ))}
      {!noWallet && quote.wallet_usable_paise > 0 && (
        <label className={compact ? "" : "glass"} style={{ padding: pad, borderRadius: 12, display: "flex", alignItems: "center", gap: 10, cursor: "pointer", fontSize: 13.5, borderColor: useWallet ? "var(--accent)" : "var(--panel-brd)" }} data-testid="use-wallet-toggle">
          <input type="checkbox" checked={useWallet} onChange={(e) => setUseWallet(e.target.checked)} />
          <span className="nk-inline" style={{ flex: 1 }}><Wallet size={15} /> {t("pay.useWallet")}</span>
          <b>−{inr(quote.wallet_usable_paise)}</b>
        </label>
      )}
      <LegalLine kind="pay" style={{ margin: 0 }} />
    </div>
  );
}
