// Refer and earn: the customer's code, the current offer in words, a WhatsApp
// share button, and the friends who joined with their status.
import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { inr, day } from "@/lib/money";
import { shareText } from "@/lib/files";
import { ArrowLeft, Gift, Copy, Share2, Users, Check, Ticket, Wallet, MessageCircle } from "lucide-react";

const STATUS = {
  joined: { text: "Joined", pill: "pill-muted" },
  plan_bought: { text: "Plan bought", pill: "pill-info" },
  reward_credited: { text: "Reward credited", pill: "pill-ok" },
};

export default function Referral() {
  const [r, setR] = useState(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState("");
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setR((await api.get("/me/referral")).data); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const copy = async (text, what) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(""), 1800); }
    catch { window.prompt("Copy:", text); }
  };
  const fd = r?.friend_discount_pct ?? 0, rr = r?.referrer_reward_pct ?? 0;
  const shareMsg = r ? `Join me on Nek Sathi, the safety QR for your vehicle and family. Use my code ${r.code} and get ${fd}% off your first plan. ${r.link}` : "";
  const whatsapp = () => window.open(`https://wa.me/?text=${encodeURIComponent(shareMsg)}`, "_blank");
  // The phone's share sheet (WhatsApp, Telegram, SMS, email…). Only a browser
  // without one gets the link copied instead.
  const nativeShare = async () => {
    try {
      const res = await shareText({ title: "Nek Sathi", text: shareMsg });
      if (res === "copied") { setCopied("link"); setTimeout(() => setCopied(""), 1800); }
    } catch { /* closed */ }
  };

  const apply = async (e) => {
    e.preventDefault(); setMsg(""); setBusy(true);
    try {
      const res = await api.post("/me/referral/apply", { code: code.trim() });
      setMsg(`✓ ${res.data.note || "Referral applied!"}`); setCode(""); load();
    } catch (e2) { setMsg(e2?.response?.data?.detail || "Could not apply code"); }
    finally { setBusy(false); }
  };

  if (loading) return <div className="page"><div className="spinner" /></div>;

  return (
    <div className="page" data-testid="referral-page">
      <div className="container-nk" style={{ maxWidth: 620 }}>
        <Link to="/settings" className="nav-link" style={{ display: "inline-flex", marginBottom: 12 }}><ArrowLeft size={16} /> Settings</Link>
        <h1 className="nk-title" style={{ marginBottom: 4 }}><Gift size={26} /> <span>Refer &amp; <span className="neon">earn</span></span></h1>
        {r?.enabled
          ? <p className="muted" style={{ marginBottom: 18 }} data-testid="referral-offer">Your friend gets <b>{fd}% off</b> their first plan. You get <b>{rr}%</b> of the plan price in your wallet as soon as they pay.</p>
          : <p className="muted" style={{ marginBottom: 18 }} data-testid="referral-off">The referral offer is paused right now. You can still share your code.</p>}

        <div className="glass card-pad" style={{ padding: 20, marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }} data-testid="referral-earned">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div className="brand-badge" style={{ borderRadius: 12, width: 44, height: 44 }}><Wallet size={22} /></div>
            <div><div className="muted" style={{ fontSize: 12 }}>Earned from referrals</div><div className="stat-num" style={{ fontSize: 28 }}>{inr(r?.earned_paise)}</div></div>
          </div>
          <Link to="/wallet" className="btn btn-ghost btn-sm" data-testid="referral-wallet-link">Wallet {inr(r?.wallet_balance_paise)}</Link>
        </div>

        <div className="glass card-pad" style={{ padding: 22, marginBottom: 16 }}>
          <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>Your referral code</div>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <div className="stat-num" style={{ fontSize: 30, letterSpacing: 3, color: "#e92546" }} data-testid="my-ref-code">{r?.code}</div>
            <button className="btn btn-ghost btn-sm" onClick={() => copy(r.code, "code")} data-testid="copy-code">{copied === "code" ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy code</>}</button>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
            <button className="btn btn-primary" onClick={whatsapp} data-testid="share-whatsapp" style={{ background: "#25D366", borderColor: "#25D366" }}><MessageCircle size={16} /> Share on WhatsApp</button>
            <button className="btn btn-ghost" onClick={() => copy(r.link, "link")} data-testid="copy-link">{copied === "link" ? <><Check size={16} /> Copied</> : <><Copy size={16} /> Copy link</>}</button>
            <button className="btn btn-ghost" onClick={nativeShare} data-testid="share-more"><Share2 size={16} /> Share</button>
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 12, wordBreak: "break-all" }}>{r?.link}</div>
        </div>

        <div className="glass card-pad" style={{ padding: 20, marginBottom: 16 }} data-testid="referral-friends">
          <h2 style={{ fontSize: 18, marginBottom: 6, display: "flex", gap: 8, alignItems: "center" }}><Users size={18} /> Friends who joined ({r?.referred_count ?? 0})</h2>
          {(r?.friends || []).length === 0
            ? <p className="muted" style={{ fontSize: 13.5 }}>Nobody yet. Share your code. The reward comes when your friend pays for their first plan.</p>
            : r.friends.map((f, i) => (
              <div className="nk-ledger-row" key={i} data-testid={`friend-${i}`}>
                <div className="what"><b>{f.name}</b><small>Joined {day(f.joined_at)}</small></div>
                <div className="amt"><span className={`pill ${STATUS[f.status]?.pill || "pill-muted"}`}>{STATUS[f.status]?.text || f.status}</span>
                  {f.reward_paise > 0 && <small style={{ color: "var(--ok)", fontWeight: 700 }}>+{inr(f.reward_paise)}</small>}</div>
              </div>
            ))}
        </div>

        {r?.already_referred ? (
          <div className="glass card-pad" style={{ padding: 18 }} data-testid="referral-applied">
            <span className="pill pill-ok"><Check size={12} /> Referral applied</span>
            <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>You joined with {r?.referrer?.name ? <b>{r.referrer.name}</b> : "a friend"}'s code{r?.referrer?.code ? ` (${r.referrer.code})` : ""}.
              {r?.my_discount_pending ? <> You get <b>{fd}% off</b> your first plan. It is taken off at checkout.</> : null}</p>
          </div>
        ) : r?.can_apply ? (
          <form className="glass card-pad" style={{ padding: 20 }} onSubmit={apply} data-testid="apply-ref-form">
            <div className="muted nk-inline" style={{ fontSize: 13, marginBottom: 8 }}><Ticket size={14} /> Got a code from a friend? Enter it before your first purchase:</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input className="input" style={{ maxWidth: 220, textTransform: "uppercase", letterSpacing: 2, fontWeight: 700 }} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. AB12CD" maxLength={8} data-testid="apply-ref-input" />
              <button className="btn btn-primary" disabled={!code.trim() || busy} data-testid="apply-ref-submit">{busy ? "Applying…" : "Apply code"}</button>
            </div>
            <p className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>One code per account. You cannot use your own code.</p>
            {msg && <p style={{ fontSize: 13, marginTop: 8, color: msg.startsWith("✓") ? "var(--ok)" : "var(--danger)" }} data-testid="apply-ref-msg">{msg}</p>}
          </form>
        ) : null}
        {msg && r?.already_referred && <p style={{ fontSize: 13, marginTop: 8, color: "var(--ok)" }} data-testid="apply-ref-msg">{msg}</p>}
      </div>
    </div>
  );
}
