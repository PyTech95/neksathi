// The customer's wallet in rupees: balance, how to use it, and every entry.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { inr } from "@/lib/money";
import LedgerTable from "@/components/LedgerTable";
import { ArrowLeft, Wallet as WalletIcon, Gift, ShieldCheck } from "lucide-react";

const PAGE = 20;

export default function Wallet() {
  const [w, setW] = useState(null);
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { const r = (await api.get(`/me/wallet?limit=${PAGE}`)).data; setW(r); setItems(r.entries || []); }
    catch { setW({ balance_paise: 0, total: 0 }); setItems([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const more = async () => {
    setBusy(true);
    try { const r = (await api.get(`/me/wallet?limit=${PAGE}&skip=${items.length}`)).data; setItems([...items, ...(r.entries || [])]); }
    finally { setBusy(false); }
  };

  if (!w) return <div className="page"><div className="spinner" /></div>;

  return (
    <div className="page" data-testid="wallet-page">
      <div className="container-nk" style={{ maxWidth: 620 }}>
        <Link to="/settings" className="nav-link" style={{ display: "inline-flex", marginBottom: 12 }}><ArrowLeft size={16} /> Settings</Link>
        <h1 className="nk-title" style={{ marginBottom: 4 }}><WalletIcon size={26} /> <span>My <span className="neon">wallet</span></span></h1>
        <p className="muted" style={{ marginBottom: 18 }}>Money you earn by referring friends. Use it to pay for any plan or renewal.</p>

        <div className="glass card-pad" style={{ padding: 22, marginBottom: 16 }} data-testid="wallet-balance-card">
          <div className="muted" style={{ fontSize: 13, fontWeight: 600 }}>Wallet balance</div>
          <div className="nk-balance" data-testid="wallet-balance">{inr(w.balance_paise)}</div>
          <p className="muted" style={{ fontSize: 13, marginTop: 8, display: "flex", gap: 6, alignItems: "flex-start" }}>
            <ShieldCheck size={15} style={{ flex: "0 0 auto", marginTop: 2 }} />
            <span>When you buy or renew a plan, tick <b>Use my wallet balance</b> and this amount is taken off the price.</span>
          </p>
          <Link to="/referral" className="btn btn-primary" style={{ marginTop: 14 }} data-testid="wallet-refer-btn"><Gift size={16} /> Refer a friend and earn</Link>
        </div>

        <div className="glass card-pad" style={{ padding: 20 }}>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>History <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>({w.total || 0})</span></h2>
          <LedgerTable items={items} empty="Nothing yet. Your payments and referral rewards will show here." />
          {items && items.length < (w.total || 0) && <button className="btn btn-ghost btn-block" style={{ marginTop: 10 }} disabled={busy} onClick={more} data-testid="wallet-more">{busy ? "Loading…" : "Show more"}</button>}
        </div>
      </div>
    </div>
  );
}
