// Shown above "You pay" on every checkout: the referral discount (when the
// customer joined with a friend's code) and the choice to use wallet balance.
import { useEffect, useState } from "react";
import api from "@/lib/api";
import { inr } from "@/lib/money";
import { useT } from "@/lib/i18n";
import { Gift, Wallet } from "lucide-react";

// Ask the server what this plan will cost this customer, before they pay.
export function useQuote({ product_type, plan_id, vehicle_id, tag_id }) {
  const [quote, setQuote] = useState(null);
  useEffect(() => {
    if (!plan_id) { setQuote(null); return undefined; }
    let live = true;
    const p = new URLSearchParams({ product_type, plan_id });
    if (vehicle_id) p.set("vehicle_id", vehicle_id);
    if (tag_id) p.set("tag_id", tag_id);
    api.get(`/me/checkout/quote?${p.toString()}`).then((r) => { if (live) setQuote(r.data); }).catch(() => { if (live) setQuote(null); });
    return () => { live = false; };
  }, [product_type, plan_id, vehicle_id, tag_id]);
  return quote;
}

// Rupee amounts for the page: what is taken off and what is left to pay.
export function quoteMath(quote, planRs, useWallet) {
  const refDiscRs = (quote?.referral_discount_paise || 0) / 100;
  const walletRs = (quote?.wallet_usable_paise || 0) / 100;
  const payRs = Math.max(0, Math.round((planRs - refDiscRs - (useWallet ? walletRs : 0)) * 100) / 100);
  return { refDiscRs, walletRs, payRs };
}

export default function CheckoutExtras({ quote, useWallet, setUseWallet, compact = false }) {
  const { t } = useT();
  if (!quote || (!quote.referral_discount_paise && !quote.wallet_usable_paise)) return null;
  const pad = compact ? "8px 0" : 12;
  return (
    <div style={{ margin: compact ? "10px 0 0" : "6px 0 10px", display: "grid", gap: 8 }} data-testid="checkout-extras">
      {quote.referral_discount_paise > 0 && (
        <div className={compact ? "" : "glass"} style={{ padding: pad, borderRadius: 12, display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", fontSize: 13.5 }} data-testid="referral-discount">
          <span className="nk-inline"><Gift size={15} color="#10b981" /> {t("pay.referralDiscount")} ({quote.friend_discount_pct}%)</span>
          <b style={{ color: "var(--ok)" }}>−{inr(quote.referral_discount_paise)}</b>
        </div>
      )}
      {quote.wallet_usable_paise > 0 && (
        <label className={compact ? "" : "glass"} style={{ padding: pad, borderRadius: 12, display: "flex", alignItems: "center", gap: 10, cursor: "pointer", fontSize: 13.5, borderColor: useWallet ? "var(--accent)" : "var(--panel-brd)" }} data-testid="use-wallet-toggle">
          <input type="checkbox" checked={useWallet} onChange={(e) => setUseWallet(e.target.checked)} />
          <span className="nk-inline" style={{ flex: 1 }}><Wallet size={15} /> {t("pay.useWallet")}</span>
          <b>−{inr(quote.wallet_usable_paise)}</b>
        </label>
      )}
    </div>
  );
}
