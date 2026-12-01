// Withdraw requests from distributors: pay by bank / UPI, then mark as paid
// with the transaction number, or reject with a reason (the money goes back).
import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { inr, dt, errText } from "@/lib/money";
import AdminModal from "@/components/AdminModal";
import CsvButton from "@/components/CsvButton";
import { Banknote, Check, X, Copy, Info } from "lucide-react";

const TABS = [["pending", "Waiting"], ["paid", "Paid"], ["rejected", "Rejected"], ["", "All"]];
const PILL = { pending: "pill-warn", paid: "pill-ok", rejected: "pill-danger", cancelled: "pill-muted" };
const TEXT = { pending: "Waiting", paid: "Paid", rejected: "Rejected", cancelled: "Cancelled by distributor" };

export default function AdminWithdrawals() {
  const [tab, setTab] = useState("pending");
  const [d, setD] = useState(null);
  const [modal, setModal] = useState(null);     // {kind: "pay"|"reject", w}
  const [val, setVal] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try { setD((await api.get(`/admin/withdrawals${tab ? `?status=${tab}` : ""}`)).data); } catch (e) { setD({ items: [] }); setErr(errText(e, "Could not load.")); }
  }, [tab]);
  useEffect(() => { load(); }, [load]);

  const copy = (t) => { try { navigator.clipboard.writeText(t); setMsg("Copied."); } catch { /* ignore */ } };
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      if (modal.kind === "pay") await api.post(`/admin/withdrawals/${modal.w.id}/pay`, { reference_no: val });
      else await api.post(`/admin/withdrawals/${modal.w.id}/reject`, { reason: val });
      setMsg(modal.kind === "pay" ? "Marked as paid." : "Rejected. The amount is back in the distributor's wallet."); setModal(null); load();
    } catch (e2) { setErr(errText(e2, "Could not save.")); }
    finally { setBusy(false); }
  };

  return (
    <div className="page" data-testid="admin-withdrawals-page">
      <div className="container-nk" style={{ maxWidth: 900 }}>
        <h1 className="nk-title" style={{ marginBottom: 6 }}><Banknote size={26} /> <span>Withdraw <span className="neon">requests</span></span></h1>
        <p className="muted" style={{ marginBottom: 14 }}>A distributor asks to take out earned commission. Send the money, then mark it as paid.</p>
        {msg && <div className="nk-banner ok" data-testid="wd-msg"><Info size={18} /> <span>{msg}</span></div>}
        <div style={{ float: "right" }}><CsvButton url="/admin/withdrawals/export.csv" filename="neksathi-withdrawals.csv" testid="wd-csv" /></div>
        <div className="admin-seg" style={{ marginBottom: 14, display: "inline-flex" }}>
          {TABS.map(([k, label]) => <button key={k} type="button" className={tab === k ? "on" : ""} onClick={() => setTab(k)} data-testid={`wd-tab-${k || "all"}`}>{label}{k === "pending" && d?.pending ? ` (${d.pending})` : ""}</button>)}
        </div>
        {!d ? <div className="spinner" /> : d.items.length === 0 ? (
          <div className="glass card-pad" style={{ textAlign: "center", padding: 30 }} data-testid="wd-empty"><p className="muted">{tab === "pending" ? "No requests waiting. All clear." : "Nothing here."}</p></div>
        ) : d.items.map((w) => (
          <div key={w.id} className="glass card-pad" style={{ padding: 18, marginBottom: 12 }} data-testid={`wd-card-${w.id}`}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div><h3 style={{ fontSize: 17 }}>{w.vendor_name}</h3><p className="muted" style={{ fontSize: 12.5 }}>Asked on {dt(w.created_at)}</p></div>
              <div style={{ textAlign: "right" }}><div className="stat-num" style={{ fontSize: 24 }}>{inr(w.amount_paise)}</div><span className={`pill ${PILL[w.status]}`}>{TEXT[w.status] || w.status}</span>
                {w.tds_paise > 0 && <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }} data-testid={`wd-tds-${w.id}`}>TDS {w.tds_pct}%: {inr(w.tds_paise)} · <b style={{ color: "var(--text)" }}>pay {inr(w.net_paise)}</b>{w.pan ? ` · PAN ${w.pan}` : ""}</div>}</div>
            </div>
            <div className="nk-kv" style={{ marginTop: 12 }}>
              {w.method === "upi" ? (
                <div><b style={{ fontSize: 15, overflowWrap: "anywhere" }}>{w.upi_id}</b><small>UPI ID <button type="button" className="nk-toggle" style={{ fontWeight: 500, fontSize: 12 }} onClick={() => copy(w.upi_id)}><Copy size={12} /> copy</button></small></div>
              ) : (<>
                <div><b style={{ fontSize: 15 }}>{w.account_name}</b><small>Account holder</small></div>
                <div><b style={{ fontSize: 15 }}>{w.account_no || w.account_no_masked}</b><small>Account number <button type="button" className="nk-toggle" style={{ fontWeight: 500, fontSize: 12 }} onClick={() => copy(w.account_no)}><Copy size={12} /> copy</button></small></div>
                <div><b style={{ fontSize: 15 }}>{w.ifsc}</b><small>IFSC</small></div>
              </>)}
            </div>
            {w.status === "pending" ? (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
                <button className="btn btn-primary btn-sm" onClick={() => { setErr(""); setVal(""); setModal({ kind: "pay", w }); }} data-testid={`wd-pay-${w.id}`}><Check size={14} /> Mark as paid</button>
                <button className="btn btn-ghost btn-sm" onClick={() => { setErr(""); setVal(""); setModal({ kind: "reject", w }); }} data-testid={`wd-reject-${w.id}`}><X size={14} /> Reject</button>
              </div>
            ) : (
              <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>{w.reference_no ? `Ref ${w.reference_no} · ` : ""}{w.reason ? `${w.reason} · ` : ""}{w.closed_by_name ? `by ${w.closed_by_name} · ` : ""}{dt(w.closed_at)}</p>
            )}
          </div>
        ))}
      </div>

      {modal && (
        <AdminModal title={modal.kind === "pay" ? "Mark as paid" : "Reject request"} sub={`${modal.w.vendor_name} · ${modal.w.tds_paise > 0 ? `send ${inr(modal.w.net_paise)} (asked ${inr(modal.w.amount_paise)}, TDS ${inr(modal.w.tds_paise)})` : inr(modal.w.amount_paise)}`} onClose={() => setModal(null)} testid="wd-modal" width={420}>
          <form onSubmit={submit}>
            <div className="field"><label>{modal.kind === "pay" ? "Transaction number (UTR) of the payment you sent" : "Reason (the distributor sees this)"}</label>
              <input className="input" value={val} onChange={(e) => setVal(e.target.value)} required minLength={3} placeholder={modal.kind === "pay" ? "UTR / reference number" : "Account number is wrong"} data-testid="wd-modal-input" /></div>
            <p className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>{modal.kind === "pay" ? "Send the money first. This only records that it was paid." : "The amount goes back into the distributor's wallet."}</p>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }}>{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="wd-modal-save">{busy ? "Saving…" : modal.kind === "pay" ? "Mark as paid" : "Reject and return money"}</button>
          </form>
        </AdminModal>
      )}
    </div>
  );
}
