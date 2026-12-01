// One distributor's wallet: balance, add / remove money (Super Admin), their
// commission %, and the ledger.
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { isSuper } from "@/lib/adminPerms";
import { inr, errText, downloadCsv } from "@/lib/money";
import AdminModal from "@/components/AdminModal";
import LedgerTable from "@/components/LedgerTable";
import { ArrowLeft, Plus, Minus, Percent, Download, Info } from "lucide-react";

export default function AdminWalletDealer() {
  const { id } = useParams();
  const { user } = useAuth();
  const superAdmin = isSuper(user);
  const [d, setD] = useState(null);
  const [modal, setModal] = useState(null);       // "credit" | "debit" | "terms"
  const [form, setForm] = useState({ amount: "", note: "", reference_no: "" });
  const [terms, setTerms] = useState({ pct: "", min: "", subs: "" });
  const [move, setMove] = useState(null);         // {vendors: [...], parent_id}: move this (sub-)distributor
  const openMove = async () => {
    setErr(""); setMove({ vendors: null, parent_id: "" });
    try { const r = (await api.get("/admin/vendors")).data; setMove({ vendors: (r.items || []).filter((v) => !v.parent_vendor_id && v.id !== id && v.active !== false), parent_id: "" }); }
    catch (e) { setMove(null); setMsg(""); setErr(errText(e, "Could not load the distributors.")); }
  };
  const saveMove = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const r = (await api.patch(`/admin/vendors/${id}/parent`, { parent_id: move.parent_id || null })).data;
      setMsg(r.parent_name ? `Moved under ${r.parent_name}. Commission from the next sale follows the new distributor.` : "This is now an independent distributor."); setMove(null); load();
    } catch (e2) { setErr(errText(e2, "Could not move.")); }
    finally { setBusy(false); }
  };
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try { setD((await api.get(`/admin/wallets/dealer/${id}?limit=100`)).data); } catch (e) { setErr(errText(e, "Could not load this wallet.")); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const open = (kind) => {
    setErr(""); setForm({ amount: "", note: "", reference_no: "" });
    if (kind === "terms") setTerms({ pct: String(d.wallet.commission_pct), min: d.vendor.min_recharge_custom_paise != null ? String(d.vendor.min_recharge_custom_paise / 100) : "", subs: d.wallet.max_subs_own != null ? String(d.wallet.max_subs_own) : "" });
    setModal(kind);
  };
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      await api.post(`/admin/wallets/dealer/${id}/${modal}`, { amount_rupees: Number(form.amount), note: form.note, reference_no: form.reference_no || null });
      setMsg(modal === "credit" ? `${inr(Number(form.amount) * 100)} added.` : `${inr(Number(form.amount) * 100)} removed.`);
      setModal(null); load();
    } catch (e2) { setErr(errText(e2, "Could not save.")); }
    finally { setBusy(false); }
  };
  const saveTerms = async (e, reset = false) => {
    e?.preventDefault(); setBusy(true); setErr("");
    try {
      const body = reset ? { use_default_commission: true, use_default_min_recharge: true, use_default_max_subs: true }
        : { commission_pct: d.vendor.is_sub ? null : Number(terms.pct), ...(terms.min === "" ? { use_default_min_recharge: true } : { min_first_recharge_rupees: Number(terms.min) }),
          ...(d.vendor.is_sub ? {} : terms.subs === "" ? { use_default_max_subs: true } : { max_subs: Number(terms.subs) }) };
      await api.patch(`/admin/wallets/dealer/${id}/terms`, body);
      setMsg("Saved."); setModal(null); load();
    } catch (e2) { setErr(errText(e2, "Could not save.")); }
    finally { setBusy(false); }
  };

  if (!d) return <div className="page"><div className="container-nk">{err ? <p className="muted">{err}</p> : <div className="spinner" />}</div></div>;
  const w = d.wallet;

  return (
    <div className="page" data-testid="admin-wallet-dealer-page">
      <div className="container-nk" style={{ maxWidth: 900 }}>
        <Link to="/admin/wallets" className="nav-link" style={{ display: "inline-flex", gap: 6, marginBottom: 10 }}><ArrowLeft size={16} /> All wallets</Link>
        <h1 style={{ fontSize: 28 }}>{d.vendor.name}</h1>
        <p className="muted" style={{ marginBottom: 14 }}>{d.vendor.is_sub ? `Sub-distributor of ${w.parent_name}` : "Distributor"}{d.vendor.city ? ` · ${d.vendor.city}` : ""}{d.vendor.phone ? ` · ${d.vendor.phone}` : ""}</p>
        {msg && <div className="nk-banner ok" data-testid="wallet-dealer-msg"><Info size={18} /> <span>{msg}</span></div>}

        <div className="glass card-pad" style={{ padding: 22, marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 14, flexWrap: "wrap", alignItems: "flex-start" }}>
            <div>
              <div className="muted" style={{ fontSize: 13, fontWeight: 600 }}>Wallet balance</div>
              <div className="nk-balance" data-testid="wallet-dealer-balance">{inr(w.balance_paise)}</div>
              <span className="pill pill-info" style={{ marginTop: 8 }}><Percent size={12} /> Commission {w.commission_pct}%{!d.vendor.is_sub && !d.vendor.commission_custom ? " (default)" : ""}</span>
              <div className="muted" style={{ fontSize: 13, marginTop: 8 }} data-testid="wallet-dealer-subs">
                {d.vendor.is_sub ? <>Sub-distributor of <b style={{ color: "var(--text)" }}>{w.parent_name}</b></> : <>Sub-distributors: <b style={{ color: "var(--text)" }}>{w.subs_count}</b>{w.max_subs ? ` of ${w.max_subs} allowed` : " (no limit)"}</>}
                {(d.vendor.is_sub || w.subs_count === 0) && <> · <button type="button" className="nk-toggle" style={{ fontSize: 13 }} onClick={openMove} data-testid="wallet-move-btn">{d.vendor.is_sub ? "Move to another distributor" : "Place under a distributor"}</button></>}
              </div>
            </div>
            {superAdmin && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn btn-primary" onClick={() => open("credit")} data-testid="wallet-credit-btn"><Plus size={16} /> Add money</button>
                <button className="btn btn-ghost" onClick={() => open("debit")} data-testid="wallet-debit-btn"><Minus size={16} /> Remove</button>
                <button className="btn btn-ghost" onClick={() => open("terms")} data-testid="wallet-terms-btn"><Percent size={16} /> Commission</button>
              </div>
            )}
          </div>
          <div className="nk-kv" style={{ marginTop: 16 }}>
            <div><b>{inr(w.recharged_paise)}</b><small>Added so far</small></div>
            <div><b>{inr(w.sales_paise)}</b><small>Total sales value</small></div>
            <div><b>{inr(w.spent_paise)}</b><small>Used for activations</small></div>
            <div><b style={{ color: "var(--ok)" }}>{inr(w.commission_paise)}</b><small>Commission earned</small></div>
            <div><b>{inr(w.withdrawn_paise)}</b><small>Withdrawn</small></div>
          </div>
          {!superAdmin && <p className="muted" style={{ fontSize: 12.5, marginTop: 12 }}>Only the Super Admin can add or remove money by hand.</p>}
        </div>

        <div className="glass card-pad" style={{ padding: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
            <h2 style={{ fontSize: 18 }}>Ledger <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>({d.total})</span></h2>
            <button className="btn btn-ghost btn-sm" onClick={() => downloadCsv(api, `/admin/wallets/dealer/${id}/ledger.csv`, `wallet-${d.vendor.name}.csv`)} data-testid="wallet-dealer-csv"><Download size={14} /> Export CSV</button>
          </div>
          <LedgerTable items={d.items} />
        </div>
      </div>

      {(modal === "credit" || modal === "debit") && (
        <AdminModal title={modal === "credit" ? "Add money to wallet" : "Remove money from wallet"} sub={`${d.vendor.name} · balance ${inr(w.balance_paise)}`} onClose={() => setModal(null)} testid="wallet-entry-modal" width={440}>
          <form onSubmit={submit}>
            <div className="field"><label>Amount (₹)</label><input className="input" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^0-9.]/g, "") })} required placeholder="10000" data-testid="wallet-entry-amount" /></div>
            <div className="field"><label>{modal === "credit" ? "Note (how did they pay?)" : "Reason"}</label><input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} required minLength={3} maxLength={200} placeholder={modal === "credit" ? "Advance received by UPI" : "Wrong entry on 1 Dec"} data-testid="wallet-entry-note" /></div>
            <div className="field"><label>Reference number (optional)</label><input className="input" value={form.reference_no} onChange={(e) => setForm({ ...form, reference_no: e.target.value })} maxLength={60} placeholder="UTR / receipt number" data-testid="wallet-entry-ref" /></div>
            <p className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>This is saved in the ledger with your name. It cannot be edited later; a mistake is fixed with an opposite entry.</p>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="wallet-entry-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy || !Number(form.amount)} data-testid="wallet-entry-save">{busy ? "Saving…" : modal === "credit" ? `Add ${Number(form.amount) ? inr(Number(form.amount) * 100) : ""}` : `Remove ${Number(form.amount) ? inr(Number(form.amount) * 100) : ""}`}</button>
          </form>
        </AdminModal>
      )}

      {modal === "terms" && (
        <AdminModal title="Commission and first recharge" sub={d.vendor.name} onClose={() => setModal(null)} testid="wallet-terms-modal" width={440}>
          <form onSubmit={saveTerms}>
            {d.vendor.is_sub
              ? <p className="muted" style={{ marginBottom: 12 }}>A sub-distributor's commission ({w.commission_pct}%) is set by their distributor.</p>
              : <div className="field"><label>Commission % on every sale and renewal</label><input className="input" inputMode="decimal" value={terms.pct} onChange={(e) => setTerms({ ...terms, pct: e.target.value.replace(/[^0-9.]/g, "") })} required data-testid="terms-pct" /></div>}
            <div className="field"><label>Minimum first recharge (₹), leave empty for the default</label><input className="input" inputMode="decimal" value={terms.min} onChange={(e) => setTerms({ ...terms, min: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="Default from settings" data-testid="terms-min" /></div>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }}>{err}</p>}
            {!d.vendor.is_sub && <div className="field"><label>Most sub-distributors this distributor can add, leave empty for the default</label><input className="input" inputMode="numeric" value={terms.subs} onChange={(e) => setTerms({ ...terms, subs: e.target.value.replace(/[^0-9]/g, "") })} placeholder="Default" data-testid="terms-subs" /></div>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="terms-save">{busy ? "Saving…" : "Save"}</button>
            <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} disabled={busy} onClick={() => saveTerms(null, true)} data-testid="terms-default">Use the defaults</button>
          </form>
        </AdminModal>
      )}
      {move && (
        <AdminModal title={d.vendor.is_sub ? "Move to another distributor" : "Place under a distributor"} sub={`${d.vendor.name}. QR stock and wallet balance stay with it.`} onClose={() => setMove(null)} testid="move-modal" width={440}>
          {!move.vendors ? <div className="spinner" /> : (
            <form onSubmit={saveMove}>
              <div className="field"><label>New distributor</label>
                <select className="input" value={move.parent_id} onChange={(e) => setMove({ ...move, parent_id: e.target.value })} data-testid="move-parent">
                  {d.vendor.is_sub && <option value="">No one — make it an independent distributor</option>}
                  {!d.vendor.is_sub && <option value="" disabled>Choose a distributor…</option>}
                  {move.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}{v.city ? ` · ${v.city}` : ""}</option>)}
                </select></div>
              <p className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>From the next sale, the commission share goes to the new distributor. If this one's commission is higher than the new distributor's, it is lowered to match.</p>
              {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="move-error">{err}</p>}
              <button className="btn btn-primary btn-block" disabled={busy || (!d.vendor.is_sub && !move.parent_id)} data-testid="move-save">{busy ? "Saving…" : "Move"}</button>
            </form>
          )}
        </AdminModal>
      )}
    </div>
  );
}
