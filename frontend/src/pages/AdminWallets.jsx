// Distributor wallets: one row per distributor with balance, sales and commission.
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { isSuper } from "@/lib/adminPerms";
import { inr, day, errText } from "@/lib/money";
import { Wallet, AlertTriangle, Info, Search } from "lucide-react";

export default function AdminWallets() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [d, setD] = useState(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => { api.get("/admin/wallets/dealers").then((r) => setD(r.data)).catch((e) => { setD({ items: [], totals: {} }); setErr(errText(e, "Could not load wallets.")); }); }, []);
  if (!d) return <div className="page"><div className="container-nk"><div className="spinner" /></div></div>;
  const rows = d.items.filter((r) => !q || `${r.name} ${r.city || ""} ${r.parent_name || ""}`.toLowerCase().includes(q.toLowerCase()));
  const t = d.totals || {};

  return (
    <div className="page" data-testid="admin-wallets-page">
      <div className="container-nk">
        <h1 className="nk-title" style={{ marginBottom: 6 }}><Wallet size={26} /> <span>Distributor <span className="neon">wallets</span></span></h1>
        <p className="muted" style={{ marginBottom: 16 }}>How much each distributor has paid in advance, sold and earned. Open a distributor to add money or see the ledger.</p>
        {err && <p style={{ color: "var(--danger)" }}>{err}</p>}
        {d.enabled === false && (
          <div className="nk-banner" data-testid="wallets-off"><Info size={18} />
            <span><b>The wallet system is OFF.</b> Distributors can activate plans without balance and no commission is paid. Add each distributor's advance first, then switch it on.
              {isSuper(user) && <div><Link to="/admin/settings" className="btn btn-primary btn-sm" style={{ marginTop: 8 }} data-testid="wallets-open-settings">Open settings</Link></div>}</span></div>
        )}
        {d.pending_withdrawals > 0 && (
          <Link to="/admin/withdrawals" className="nk-banner danger" style={{ textDecoration: "none", color: "inherit" }} data-testid="wallets-pending"><AlertTriangle size={18} />
            <span><b>{d.pending_withdrawals} withdraw request{d.pending_withdrawals > 1 ? "s" : ""} waiting.</b> Open to pay or reject.</span></Link>
        )}

        <div className="nk-kv" style={{ marginBottom: 16 }}>
          <div><b>{inr(t.balance_paise)}</b><small>Total in wallets</small></div>
          <div><b>{inr(t.recharged_paise)}</b><small>Added so far</small></div>
          <div><b>{inr(t.sales_paise)}</b><small>Total sales value</small></div>
          <div><b>{inr(t.commission_paise)}</b><small>Commission paid</small></div>
        </div>

        <div className="glass card-pad" style={{ padding: 18 }}>
          <div style={{ position: "relative", maxWidth: 360, marginBottom: 10 }}>
            <Search size={16} style={{ position: "absolute", left: 14, top: 14 }} className="muted" />
            <input className="input" style={{ paddingLeft: 40 }} placeholder="Search distributor or city" value={q} onChange={(e) => setQ(e.target.value)} data-testid="wallets-search" />
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="nk-table" data-testid="wallets-table">
              <thead><tr><th>Distributor</th><th>Balance</th><th>Commission</th><th>Active customers</th><th>Added</th><th>Sales value</th><th>Earned</th><th>Last recharge</th></tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={8} className="muted">No distributors found.</td></tr>}
                {rows.map((r) => (
                  <tr key={r.vendor_id} className="click" onClick={() => nav(`/admin/wallets/${r.vendor_id}`)} data-testid={`wallet-row-${r.vendor_id}`}>
                    <td><b>{r.name}</b>{!r.active && <span className="pill pill-muted" style={{ marginLeft: 6 }}>Off</span>}
                      <div className="muted" style={{ fontSize: 12 }}>{r.is_sub ? `Sub-distributor of ${r.parent_name || "—"}` : (r.city || "Distributor")}</div></td>
                    <td><b style={{ color: r.low_balance ? "var(--danger)" : undefined }}>{inr(r.balance_paise)}</b>{r.low_balance && <div style={{ fontSize: 11.5, color: "var(--danger)" }}>Low</div>}</td>
                    <td>{r.commission_pct}%{!r.is_sub && !r.commission_custom && <div className="muted" style={{ fontSize: 11.5 }}>default</div>}</td>
                    <td>{r.active_customers ?? r.customers}<span className="muted" style={{ fontSize: 11.5 }}> of {r.customers}</span></td>
                    <td>{inr(r.recharged_paise)}</td>
                    <td>{inr(r.sales_paise)}</td>
                    <td style={{ color: "var(--ok)" }}>{inr(r.commission_paise)}</td>
                    <td className="muted">{day(r.last_recharge_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
