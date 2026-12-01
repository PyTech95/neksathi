// Small green "Pay" button shown next to an Expired / grace plan badge.
// Renews the item's own plan straight through Razorpay, then calls onDone()
// so the parent can refresh and flip the badge back to Active.
import { useState } from "react";
import { CreditCard, Loader2 } from "lucide-react";
import { renewPlan } from "@/lib/recharge";

export default function PayButton({ productType = "vehicle", vehicleId, tagId, onDone }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const pay = async (e) => {
    // The badge often sits inside a card <Link> — don't navigate on Pay.
    if (e) { e.preventDefault(); e.stopPropagation(); }
    setErr(""); setBusy(true);
    try {
      await renewPlan({ productType, vehicleId, tagId });
      if (onDone) onDone();
    } catch (ex) {
      if (ex?.message !== "Payment cancelled") setErr(ex?.response?.data?.detail || "Payment failed");
    } finally { setBusy(false); }
  };

  return (
    <span className="nk-pay-wrap">
      <button type="button" className="nk-pay-btn" onClick={pay} disabled={busy} data-testid="pay-btn" title="Pay / Recharge">
        {busy ? <Loader2 size={14} className="spin" /> : <CreditCard size={14} />} Pay
      </button>
      {err && <span className="nk-pay-err">{err}</span>}
    </span>
  );
}
