// Distributor wallet: balance, recharge, withdraw commission and the full ledger.
import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { runCheckout } from "@/lib/pay";
import { inr, dt, errText, ENTRY_LABEL, downloadCsv } from "@/lib/money";
import AdminModal from "@/components/AdminModal";
import LedgerTable from "@/components/LedgerTable";
import { Wallet, Plus, Banknote, Download, AlertTriangle, Info, Percent } from "lucide-react";

const QUICK = [10000, 20000, 50000];
const FILTERS = ["", "plan_activation", "commission", "online_recharge", "admin_credit", "transfer_in", "transfer_out", "withdrawal"];
const WD_PILL = { pending: "pill-warn", paid: "pill-ok", rejected: "pill-danger", cancelled: "pill-muted" };
const WD_TEXT = { pending: "Waiting for approval", paid: "Paid", rejected: "Rejected", cancelled: "Cancelled" };

export default function DealerWallet() {
  const [w, setW] = useState(null);
  const [items, setItems] = useState(null);
  const [total, setTotal] = useState(0);
  const [f, setF] = useState({ type: "", date_from: "", date_to: "" });
  const [wds, setWds] = useState([]);
  const [modal, setModal] = useState(null);       // "recharge" | "withdraw"
  const [amount, setAmount] = useState("");
  const [pay, setPay] = useState({ method: "upi", upi_id: "", account_name: "", account_no: "", ifsc: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const qs = (extra = {}) => {
    const p = new URLSearchParams();
    Object.entries({ ...f, ...extra }).forEach(([k, v]) => { if (v !== "" && v != null) p.set(k, v); });
    return p.toString();
  };
  const load = useCallback(async () => {
    try {
      const [a, b, c] = await Promise.all([
        api.get("/dealer/wallet"), api.get(`/dealer/wallet/ledger?${qs({ limit: 50 })}`), api.get("/dealer/wallet/withdrawals")]);
      setW(a.data); setItems(b.data.items); setTotal(b.data.total); setWds(c.data.items || []);
    } catch (e) { setItems([]); setErr(errText(e, "Could not load your wallet.")); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f]);
  useEffect(() => { load(); }, [load]);

  const more = async () => {
    const r = await api.get(`/dealer/wallet/ledger?${qs({ limit: 50, skip: items.length })}`);
    setItems([...items, ...r.data.items]);
  };

  const openRecharge = () => { setErr(""); setAmount(w?.min_recharge_paise ? String(w.min_recharge_paise / 100) : ""); setModal("recharge"); };
  const openWithdraw = () => {
    setErr(""); setAmount(w?.withdrawable_paise ? String(w.withdrawable_paise / 100) : "");
    const p = w?.payout;
    if (p) setPay((x) => ({ ...x, method: p.method || "upi", upi_id: p.upi_id || "", account_name: p.account_name || "", ifsc: p.ifsc || "" }));
    if (w?.pan) setPay((x) => ({ ...x, pan: w.pan }));
    setModal("withdraw");
  };

  const recharge = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const created = (await api.post("/dealer/wallet/recharge/create", { amount_rupees: Number(amount) })).data;
      const paid = await runCheckout(created);
      await api.post("/dealer/wallet/recharge/verify", { recharge_id: created.recharge_id, ...paid });
      setModal(null); setMsg(`${inr(created.amount_paise)} added to your wallet.`); load();
    } catch (e2) { setErr(errText(e2, e2?.message || "Recharge did not complete.")); }
    finally { setBusy(false); }
  };

  const withdraw = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      await api.post("/dealer/wallet/withdraw", { amount_rupees: Number(amount), ...pay });
      setModal(null); setMsg("Withdraw request sent. The admin will pay it to your account."); load();
    } catch (e2) { setErr(errText(e2, "Could not send the request.")); }
    finally { setBusy(false); }
  };
  const cancelWd = async (id) => {
    try { await api.post(`/dealer/wallet/withdrawals/${id}/cancel`); setMsg("Request cancelled. The amount is back in your wallet."); load(); }
    catch (e) { setMsg(errText(e, "Could not cancel.")); }
  };

  if (!w) return <div className="page"><div className="container-nk">{err ? <p className="muted">{err}</p> : <div className="spinner" />}</div></div>;
  const minR = w.min_recharge_paise / 100;

  return (
    <div className="page" data-testid="dealer-wallet-page">
      <div className="container-nk" style={{ maxWidth: 860 }}>
        <h1 className="nk-title" style={{ marginBottom: 6 }}><Wallet size={26} /> <span>My <span className="neon">wallet</span></span></h1>
        <p className="muted" style={{ marginBottom: 16 }}>Every activation, commission and recharge is listed here.</p>

        {msg && <div className="nk-banner ok" data-testid="wallet-msg"><Info size={18} /> <span>{msg}</span></div>}
        {!w.enabled && (
          <div className="nk-banner" data-testid="wallet-off"><Info size={18} />
            <span><b>The wallet is not switched on yet.</b> You can activate plans as before. When the company switches it on, each cash activation will use your wallet balance.</span></div>
        )}
        {w.low_balance && (
          <div className="nk-banner danger" data-testid="wallet-low"><AlertTriangle size={18} />
            <span><b>Low wallet balance.</b> {w.is_sub ? `Ask ${w.parent_name || "your distributor"} to add balance.` : "Recharge your wallet to keep activating plans."}</span></div>
        )}

        <div className="glass card-pad" style={{ padding: 22, marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 14, flexWrap: "wrap" }}>
            <div>
              <div className="muted" style={{ fontSize: 13, fontWeight: 600 }}>Wallet balance</div>
              <div className="nk-balance" data-testid="wallet-balance">{inr(w.balance_paise)}</div>
              <span className="pill pill-info" style={{ marginTop: 8 }}><Percent size={12} /> Your commission {w.commission_pct}%</span>
            </div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {w.can_recharge_online && <button className="btn btn-primary" onClick={openRecharge} data-testid="wallet-recharge-btn"><Plus size={16} /> Recharge</button>}
              {!w.is_sub && <button className="btn btn-ghost" onClick={openWithdraw} disabled={w.withdrawable_paise <= 0} data-testid="wallet-withdraw-btn"><Banknote size={16} /> Withdraw</button>}
            </div>
          </div>
          {w.is_sub && <p className="muted" style={{ fontSize: 13, marginTop: 12 }}>Your distributor <b>{w.parent_name}</b> adds balance to this wallet.</p>}
          <div className="nk-kv" style={{ marginTop: 16 }}>
            <div><b>{inr(w.recharged_paise)}</b><small>Added so far</small></div>
            <div><b>{inr(w.spent_paise)}</b><small>Used for activations</small></div>
            <div><b style={{ color: "var(--ok)" }}>{inr(w.commission_paise)}</b><small>Commission earned</small></div>
            {!w.is_sub && <div><b>{inr(w.withdrawable_paise)}</b><small>Can withdraw now</small></div>}
          </div>
        </div>

        {wds.length > 0 && (
          <div className="glass card-pad" style={{ padding: 20, marginBottom: 16 }} data-testid="wallet-withdrawals">
            <h2 style={{ fontSize: 18, marginBottom: 8 }}>Withdraw requests</h2>
            {wds.slice(0, 5).map((x) => (
              <div className="nk-ledger-row" key={x.id}>
                <div className="what"><b>{inr(x.amount_paise)}</b>
                  <small>{x.method === "upi" ? `UPI ${x.upi_id}` : `Bank ${x.account_no_masked} · ${x.ifsc}`}</small>{x.tds_paise > 0 && <small>TDS {x.tds_pct}%: {inr(x.tds_paise)} kept back · you receive {inr(x.net_paise)}</small>}
                  <small>{dt(x.created_at)}{x.reference_no ? ` · Ref ${x.reference_no}` : ""}{x.reason ? ` · ${x.reason}` : ""}</small></div>
                <div className="amt"><span className={`pill ${WD_PILL[x.status]}`}>{WD_TEXT[x.status] || x.status}</span>
                  {x.status === "pending" && <div><button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => cancelWd(x.id)} data-testid={`wd-cancel-${x.id}`}>Cancel</button></div>}</div>
              </div>
            ))}
          </div>
        )}

        <div className="glass card-pad" style={{ padding: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
            <h2 style={{ fontSize: 18 }}>Ledger <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>({total})</span></h2>
            <button className="btn btn-ghost btn-sm" onClick={() => downloadCsv(api, `/dealer/wallet/ledger.csv?${qs()}`, "wallet-ledger.csv")} data-testid="wallet-csv"><Download size={14} /> Export CSV</button>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
            <select className="input" style={{ maxWidth: 220 }} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} data-testid="wallet-filter-type">
              {FILTERS.map((k) => <option key={k} value={k}>{k ? ENTRY_LABEL[k] : "All entries"}</option>)}
            </select>
            <input className="input" type="date" style={{ maxWidth: 170 }} value={f.date_from} onChange={(e) => setF({ ...f, date_from: e.target.value })} aria-label="From date" data-testid="wallet-filter-from" />
            <input className="input" type="date" style={{ maxWidth: 170 }} value={f.date_to} onChange={(e) => setF({ ...f, date_to: e.target.value })} aria-label="To date" data-testid="wallet-filter-to" />
          </div>
          <LedgerTable items={items} empty="No entries for this filter." />
          {items && items.length < total && <button className="btn btn-ghost btn-block" style={{ marginTop: 10 }} onClick={more} data-testid="wallet-more">Show more</button>}
        </div>
      </div>

      {modal === "recharge" && (
        <AdminModal title="Recharge wallet" sub="Pay online. The amount is added to your wallet right away." onClose={() => setModal(null)} testid="recharge-modal" width={440}>
          <form onSubmit={recharge}>
            <div className="field" style={{ marginBottom: 6 }}><label>Amount (₹)</label>
              <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} required placeholder="10000" data-testid="recharge-amount" />
            </div>
            <div className="nk-quick">{QUICK.map((q) => <button type="button" key={q} className="btn btn-ghost btn-sm" onClick={() => setAmount(String(q))} data-testid={`recharge-quick-${q}`}>₹{q.toLocaleString("en-IN")}</button>)}</div>
            {minR > 0 && <p className="muted" style={{ fontSize: 12.5, margin: "8px 0" }}>Your first recharge must be at least ₹{minR.toLocaleString("en-IN")}.</p>}
            {err && <p style={{ color: "var(--danger)", fontSize: 13, margin: "8px 0" }} data-testid="recharge-error">{err}</p>}
            <button className="btn btn-primary btn-block" style={{ marginTop: 10 }} disabled={busy || !Number(amount)} data-testid="recharge-pay">{busy ? "Please wait…" : `Pay ${Number(amount) ? inr(Number(amount) * 100) : ""}`}</button>
          </form>
        </AdminModal>
      )}

      {modal === "withdraw" && (
        <AdminModal title="Withdraw commission" sub={`You can withdraw up to ${inr(w.withdrawable_paise)} (commission earned). Minimum ${inr(w.min_withdraw_paise)}.`} onClose={() => setModal(null)} testid="withdraw-modal" width={460}>
          <form onSubmit={withdraw}>
            <div className="field"><label>Amount (₹)</label>
              <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} required data-testid="withdraw-amount" /></div>
            {w.tds_pct > 0 && (
              <>
                <div className="nk-banner" style={{ marginBottom: 12 }} data-testid="withdraw-tds"><span>{w.tds_pct}% tax (TDS) is kept back from every withdrawal. {Number(amount) > 0 ? <>You will receive <b>{inr(Math.round(Number(amount) * 100) - Math.round(Number(amount) * w.tds_pct))}</b>.</> : null}</span></div>
                <div className="field"><label>PAN (for the tax record)</label><input className="input" value={pay.pan || ""} onChange={(e) => setPay({ ...pay, pan: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) })} placeholder="ABCDE1234F" data-testid="withdraw-pan" /></div>
              </>
            )}
            <div className="field"><label>Send the money to</label>
              <div className="nk-seg2">
                <button type="button" className={pay.method === "upi" ? "on" : ""} onClick={() => setPay({ ...pay, method: "upi" })} data-testid="withdraw-upi"><b>UPI</b><small>Fastest. Your UPI ID.</small></button>
                <button type="button" className={pay.method === "bank" ? "on" : ""} onClick={() => setPay({ ...pay, method: "bank" })} data-testid="withdraw-bank"><b>Bank account</b><small>Account number and IFSC.</small></button>
              </div>
            </div>
            {pay.method === "upi" ? (
              <div className="field"><label>UPI ID</label><input className="input" value={pay.upi_id} onChange={(e) => setPay({ ...pay, upi_id: e.target.value.trim() })} required placeholder="name@bank" data-testid="withdraw-upi-id" /></div>
            ) : (
              <>
                <div className="field"><label>Account holder name</label><input className="input" value={pay.account_name} onChange={(e) => setPay({ ...pay, account_name: e.target.value })} required data-testid="withdraw-acc-name" /></div>
                <div className="grid grid-2">
                  <div className="field"><label>Account number</label><input className="input" inputMode="numeric" value={pay.account_no} onChange={(e) => setPay({ ...pay, account_no: e.target.value.replace(/\D/g, "") })} required placeholder={w.payout?.account_no_masked || ""} data-testid="withdraw-acc-no" /></div>
                  <div className="field"><label>IFSC</label><input className="input" value={pay.ifsc} onChange={(e) => setPay({ ...pay, ifsc: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} required maxLength={11} placeholder="HDFC0001234" data-testid="withdraw-ifsc" /></div>
                </div>
              </>
            )}
            {err && <p style={{ color: "var(--danger)", fontSize: 13, margin: "6px 0 10px" }} data-testid="withdraw-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy || !Number(amount)} data-testid="withdraw-send">{busy ? "Sending…" : "Send request"}</button>
          </form>
        </AdminModal>
      )}
    </div>
  );
}
