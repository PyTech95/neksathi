// Money helpers shared by the wallet screens. Amounts travel as whole paise.
export const inr = (paise) => {
  const v = (paise || 0) / 100;
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
};
export const signed = (paise) => `${paise < 0 ? "−" : "+"}${inr(Math.abs(paise || 0))}`;
export const dt = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
export const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");
export const errText = (e, fallback) => {
  const d = e?.response?.data?.detail;
  if (Array.isArray(d)) return d.map((x) => x.msg).join(". ");
  return d || fallback;
};

export const ENTRY_LABEL = {
  admin_credit: "Added by admin", admin_debit: "Removed by admin", online_recharge: "Online recharge",
  plan_activation: "Plan activation", commission: "Commission", referral: "Referral reward", refund: "Refund",
  adjustment: "Adjustment", transfer_in: "Received from distributor", transfer_out: "Given to sub-distributor",
  withdrawal: "Withdrawal", withdrawal_refund: "Withdrawal returned", reversal: "Reversal",
  online_payment: "Paid online", cash_payment: "Paid in cash", token_conversion: "Earlier reward points converted",
  wallet_payment: "Paid from wallet",
};

// Save a CSV that needs the login token (a plain link cannot send it).
export async function downloadCsv(api, url, filename) {
  const res = await api.get(url, { responseType: "blob" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(res.data); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
