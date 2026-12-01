// Commission, wallet and referral settings (Super Admin). Every percentage and
// amount used by the money system is set here, nothing is fixed in code.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { errText } from "@/lib/money";
import { SlidersHorizontal, Wallet, Percent, Gift, Save, Info } from "lucide-react";

const num = (v) => (v === "" || v == null ? null : Number(v));

function Toggle({ on, onChange, label, testid }) {
  return <button type="button" className={`nk-toggle${on ? " on" : ""}`} onClick={() => onChange(!on)} aria-pressed={on} data-testid={testid}><span className="tr" /> {label}</button>;
}
function Num({ label, hint, value, onChange, prefix, suffix, testid }) {
  return (
    <div className="field"><label>{label}</label>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {prefix && <b>{prefix}</b>}
        <input className="input" inputMode="decimal" style={{ maxWidth: 180 }} value={value ?? ""} onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))} data-testid={testid} />
        {suffix && <b>{suffix}</b>}
      </div>
      {hint && <small className="muted" style={{ display: "block", marginTop: 6, fontSize: 12.5 }}>{hint}</small>}
    </div>
  );
}

export default function AdminMoneySettings() {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => { api.get("/admin/settings/money").then((r) => setS(r.data)).catch((e) => setErr(errText(e, "Could not load settings."))); }, []);
  const set = (k) => (v) => { setMsg(""); setS((x) => ({ ...x, [k]: v })); };

  const save = async (e) => {
    e.preventDefault(); setBusy(true); setErr(""); setMsg("");
    try {
      const body = { ...s };
      ["min_first_recharge_rupees", "low_balance_rupees", "default_commission_pct", "min_withdraw_rupees", "max_subs_per_dealer", "friend_discount_pct", "referrer_reward_pct", "max_reward_rupees", "tds_pct"].forEach((k) => { body[k] = num(body[k]); });
      setS((await api.put("/admin/settings/money", body)).data); setMsg("Saved. New values apply from now.");
    } catch (e2) { setErr(errText(e2, "Could not save.")); }
    finally { setBusy(false); }
  };

  if (!s) return <div className="page"><div className="container-nk">{err ? <p className="muted">{err}</p> : <div className="spinner" />}</div></div>;
  const fd = Number(s.friend_discount_pct) || 0, rr = Number(s.referrer_reward_pct) || 0, cap = Number(s.max_reward_rupees) || 0;
  const reward = cap ? Math.min(499 * rr / 100, cap) : 499 * rr / 100;
  const cp = Number(s.default_commission_pct) || 0;

  return (
    <div className="page" data-testid="admin-money-settings-page">
      <form className="container-nk" style={{ maxWidth: 760 }} onSubmit={save}>
        <h1 className="nk-title" style={{ marginBottom: 6 }}><SlidersHorizontal size={26} /> <span>Commission and <span className="neon">referral</span></span></h1>
        <p className="muted" style={{ marginBottom: 16 }}>Set every percentage and amount here. Plan prices are set in <Link to="/admin/plans" style={{ color: "var(--accent)" }}>Vehicle plans</Link> and <Link to="/admin/tag-plans" style={{ color: "var(--accent)" }}>Tag plans</Link>.</p>

        <div className="glass card-pad" style={{ padding: 22, marginBottom: 16 }}>
          <h2 style={{ fontSize: 19, marginBottom: 12, display: "flex", gap: 8, alignItems: "center" }}><Wallet size={19} /> Distributor wallet</h2>
          <Toggle on={s.wallet_enforced} onChange={set("wallet_enforced")} label={s.wallet_enforced ? "Wallet system is ON" : "Wallet system is OFF"} testid="set-wallet-enforced" />
          <div className={`nk-banner ${s.wallet_enforced ? "ok" : ""}`} style={{ marginTop: 12 }}><Info size={18} />
            <span>{s.wallet_enforced
              ? "A distributor can activate a cash plan only when their wallet has the plan price. Commission is credited on every sale."
              : "Distributors activate plans without balance, and no commission is paid. Add each distributor's advance in Distributor wallets first, then switch this on."}</span></div>
          <Num label="Minimum first recharge" prefix="₹" value={s.min_first_recharge_rupees} onChange={set("min_first_recharge_rupees")} hint="A distributor's first online recharge cannot be less than this. You can set a different amount for one distributor on their wallet page." testid="set-min-recharge" />
          <Num label="Low balance warning" prefix="₹" value={s.low_balance_rupees} onChange={set("low_balance_rupees")} hint="The distributor sees a red warning when the wallet goes below this." testid="set-low-balance" />
        </div>

        <div className="glass card-pad" style={{ padding: 22, marginBottom: 16 }}>
          <h2 style={{ fontSize: 19, marginBottom: 12, display: "flex", gap: 8, alignItems: "center" }}><Percent size={19} /> Distributor commission</h2>
          <Num label="Default commission" suffix="%" value={s.default_commission_pct} onChange={set("default_commission_pct")} hint={`For every distributor who has no own percentage. Example: a ₹999 plan pays ₹${(999 * cp / 100).toFixed(2)}. Change one distributor's percentage on their wallet page.`} testid="set-commission" />
          <div className="field"><Toggle on={s.commission_on_renewal} onChange={set("commission_on_renewal")} label="Pay commission on yearly renewals too" testid="set-renewal" />
            <small className="muted" style={{ display: "block", marginTop: 6, fontSize: 12.5 }}>The first sale and an upgrade to a higher plan always pay commission.</small></div>
          <Num label="Minimum withdrawal" prefix="₹" value={s.min_withdraw_rupees} onChange={set("min_withdraw_rupees")} hint="A distributor can ask to withdraw earned commission from this amount." testid="set-min-withdraw" />
          <Num label="Tax kept back from a withdrawal (TDS)" suffix="%" value={s.tds_pct} onChange={set("tds_pct")} hint="0 means nothing is kept back. If you set a number, the distributor sees it before asking, and you send the amount minus this tax. Ask your CA which rate applies to you." testid="set-tds" />
          <Num label="Sub-distributors allowed per distributor" value={s.max_subs_per_dealer} onChange={set("max_subs_per_dealer")} hint="A distributor shares their own commission with each sub-distributor and keeps the rest." testid="set-max-subs" />
        </div>

        <div className="glass card-pad" style={{ padding: 22, marginBottom: 16 }}>
          <h2 style={{ fontSize: 19, marginBottom: 12, display: "flex", gap: 8, alignItems: "center" }}><Gift size={19} /> Referral program</h2>
          <Toggle on={s.referral_enabled} onChange={set("referral_enabled")} label={s.referral_enabled ? "Referral program is ON" : "Referral program is OFF"} testid="set-referral-enabled" />
          <div style={{ height: 12 }} />
          <Num label="Friend's discount on their first plan" suffix="%" value={s.friend_discount_pct} onChange={set("friend_discount_pct")} testid="set-friend-pct" />
          <Num label="Referrer's reward (of the plan price)" suffix="%" value={s.referrer_reward_pct} onChange={set("referrer_reward_pct")} testid="set-referrer-pct" />
          <Num label="Maximum reward for one referral" prefix="₹" value={s.max_reward_rupees} onChange={set("max_reward_rupees")} hint="0 means no limit." testid="set-max-reward" />
          <div className="nk-banner ok" data-testid="set-referral-example"><Info size={18} />
            <span>Example on a ₹499 plan: the friend pays <b>₹{(499 - 499 * fd / 100).toFixed(2)}</b> and the referrer's wallet gets <b>₹{reward.toFixed(2)}</b>. Only for customers who buy online. Not for distributor activations.</span></div>
        </div>

        {err && <p style={{ color: "var(--danger)", marginBottom: 10 }} data-testid="set-error">{err}</p>}
        {msg && <p style={{ color: "var(--ok)", marginBottom: 10, fontWeight: 700 }} data-testid="set-msg">{msg}</p>}
        <button className="btn btn-primary" disabled={busy} data-testid="set-save"><Save size={16} /> {busy ? "Saving…" : "Save settings"}</button>
      </form>
    </div>
  );
}
