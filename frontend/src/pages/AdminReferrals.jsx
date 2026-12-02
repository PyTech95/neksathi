// Referral report: referrals made, plans bought through referral, discount
// given, rewards paid and the top referrers.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { isSuper } from "@/lib/adminPerms";
import { inr, day, errText } from "@/lib/money";
import { Gift, Info, Trophy } from "lucide-react";

export default function AdminReferrals() {
  const { user } = useAuth();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.get("/admin/referrals/report").then((r) => setD(r.data)).catch((e) => setErr(errText(e, "Could not load the report."))); }, []);
  if (!d) return <div className="page"><div className="container-nk">{err ? <p className="muted">{err}</p> : <div className="spinner" />}</div></div>;

  return (
    <div className="page" data-testid="admin-referrals-page">
      <div className="container-nk" style={{ maxWidth: 980 }}>
        <h1 className="nk-title" style={{ marginBottom: 6 }}><Gift size={26} /> <span>Referral <span className="neon">report</span></span></h1>
        <p className="muted" style={{ marginBottom: 14 }}>Customers who bring friends. Only plans bought online count, not distributor activations.</p>
        <div className={`nk-banner ${d.enabled ? "ok" : ""}`} data-testid="referrals-offer"><Info size={18} />
          <span>{d.enabled
            ? <>The program is <b>ON</b>: a friend gets <b>{d.friend_discount_pct}% off</b> their first plan, and the referrer gets <b>{d.referrer_reward_pct}%</b> of the plan price in their wallet.</>
            : <>The program is <b>OFF</b>. No discount or reward is given now.</>}
            {isSuper(user) && <> <Link to="/admin/settings" style={{ color: "var(--accent)", fontWeight: 700 }} data-testid="referrals-settings-link">Change</Link></>}</span></div>

        <div className="nk-kv" style={{ marginBottom: 16 }}>
          <div><b>{d.referrals_made}</b><small>Friends joined with a code</small></div>
          <div><b>{d.plans_bought}</b><small>Bought a plan</small></div>
          <div><b>{inr(d.discount_given_paise)}</b><small>Discount given to friends</small></div>
          <div><b style={{ color: "var(--ok)" }}>{inr(d.rewards_paid_paise)}</b><small>Rewards paid to referrers</small></div>
        </div>

        <div className="admin-grid2" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: 16 }}>
          <div className="glass card-pad" style={{ padding: 20 }} data-testid="referrals-top">
            <h2 style={{ fontSize: 18, marginBottom: 6, display: "flex", gap: 8, alignItems: "center" }}><Trophy size={18} /> Top referrers</h2>
            {d.top_referrers.length === 0 ? <p className="muted" style={{ fontSize: 13.5 }}>No referrals yet.</p> : d.top_referrers.map((t, i) => (
              <div className="nk-ledger-row" key={t.id}>
                <div className="what"><b>{i + 1}. {t.name}</b><small>{t.phone || "—"}{t.code ? ` · code ${t.code}` : ""}</small></div>
                <div className="amt"><b>{t.count} friend{t.count === 1 ? "" : "s"}</b><small style={{ color: "var(--ok)" }}>{inr(t.earned_paise)} earned</small></div>
              </div>
            ))}
          </div>
          <div className="glass card-pad" style={{ padding: 20 }} data-testid="referrals-recent">
            <h2 style={{ fontSize: 18, marginBottom: 6 }}>Latest referrals</h2>
            {d.recent.length === 0 ? <p className="muted" style={{ fontSize: 13.5 }}>Nothing yet.</p> : d.recent.map((f) => (
              <div className="nk-ledger-row" key={f.id}>
                <div className="what"><b>{f.name}</b><small>Referred by {f.referrer_name || "—"} · {day(f.joined_at)}</small></div>
                <div className="amt"><span className={`pill ${f.reward_paise > 0 ? "pill-ok" : f.bought ? "pill-info" : "pill-muted"}`}>{f.reward_paise > 0 ? `Reward ${inr(f.reward_paise)}` : f.bought ? "Plan bought" : "Joined"}</span></div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
