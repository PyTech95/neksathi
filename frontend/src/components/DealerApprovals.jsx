// Distributor home: customers who scanned stickers from this distributor's
// boxes in the app and wait for a yes or a no.
//
// Accept = "I sold these stickers": the vehicle is activated for the customer
// and the plan price leaves the distributor's wallet, as in any sale of theirs.
// Reject = "not sold by me": nothing is charged and the stickers are free again.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BellRing, CheckCircle2, Ban, Loader2, Phone } from "lucide-react";
import api from "@/lib/api";
import { inr } from "@/lib/money";

const when = (d) => (d ? new Date(d).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const errText = (e) => { const d = e?.response?.data?.detail; return typeof d === "string" ? d : "That did not work. Please try again."; };

export default function DealerApprovals({ onChange }) {
  const [data, setData] = useState(null);       // {items, pending}
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState(null);       // {ok, text, low}

  const load = useCallback(() => api.get("/dealer/activations?status=pending").then((r) => setData(r.data)).catch(() => {}), []);
  useEffect(() => {
    load();
    const id = setInterval(load, 30000);        // a new request shows without reopening the page
    return () => clearInterval(id);
  }, [load]);

  const answer = async (r, yes) => {
    if (yes && !window.confirm(`Accept ${r.label}?\n\nDo this only if you sold these stickers to ${r.customer_name || "this customer"}. ${r.plan_name} (${inr(r.plan_price_paise)}) is taken from your wallet.`)) return;
    if (!yes && !window.confirm(`Reject ${r.label}?\n\nDo this if you did not sell these stickers to ${r.customer_name || "this customer"}. Nothing is charged.`)) return;
    setBusy(r.id); setNote(null);
    try {
      const out = (await api.post(`/dealer/activations/${r.id}/${yes ? "accept" : "reject"}`, {})).data;
      setNote({ ok: true, text: yes ? `${r.label} is activated for ${r.customer_name || "the customer"}.${out.wallet_balance_paise != null ? ` Wallet balance: ${inr(out.wallet_balance_paise)}.` : ""}` : `${r.label} is rejected. The stickers are back in your stock.` });
      if (onChange) onChange();
    } catch (e) { setNote({ ok: false, text: errText(e), low: e?.response?.status === 402 }); }
    finally { setBusy(""); load(); }
  };

  if (!data || (!data.pending && !note)) return null;
  return (
    <div className="glass card-pad" style={{ padding: 20, marginBottom: 16, borderColor: data.pending ? "rgba(233,37,70,.55)" : undefined }} data-testid="dealer-approvals">
      <h2 style={{ fontSize: 19, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}><BellRing size={18} color="#e92546" /> Waiting for your approval {data.pending > 0 && <span className="pill pill-danger" data-testid="dealer-approvals-count">{data.pending}</span>}</h2>
      <p className="muted" style={{ fontSize: 13, margin: "4px 0 12px" }}>A customer scanned stickers from your box in the app. Accept if you sold them: the plan price is taken from your wallet. Reject if you did not.</p>
      {note && (
        <div className="nk-banner" style={{ marginBottom: 12, borderColor: note.ok ? "rgba(16,185,129,.5)" : "rgba(255,59,92,.5)" }} role="status" data-testid="dealer-approvals-note">
          <span>{note.text} {note.low && <Link to="/dealer/wallet" className="neon" style={{ fontWeight: 700 }}>Recharge wallet</Link>}</span>
        </div>
      )}
      <div style={{ display: "grid", gap: 8 }}>
        {data.items.map((r) => (
          <div key={r.id} className="glass" style={{ padding: "12px 14px", borderRadius: 14 }} data-testid={`dealer-ask-${r.label}`}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "flex-start" }}>
              <div style={{ minWidth: 0 }}>
                <b style={{ fontSize: 16 }}>{r.label}</b>
                <div className="muted" style={{ fontSize: 12.5 }}>{r.kind === "tag" ? (r.tag_type || "tag") : (r.vehicle_type || "vehicle")} · {r.stickers} {r.stickers === 1 ? "sticker" : "stickers"} · {when(r.created_at)}</div>
                <div style={{ fontSize: 13.5, marginTop: 4 }}>{r.customer_name || "Customer"}{r.customer_phone && <a href={`tel:${r.customer_phone}`} className="muted" style={{ marginLeft: 8, display: "inline-flex", alignItems: "center", gap: 4 }}><Phone size={12} /> {r.customer_phone}</a>}</div>
              </div>
              <div style={{ textAlign: "right", fontSize: 13.5 }}><b>{inr(r.plan_price_paise)}</b><div className="muted" style={{ fontSize: 12.5 }}>{r.plan_name}</div></div>
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-primary btn-sm" style={{ flex: "1 1 130px" }} disabled={busy === r.id} onClick={() => answer(r, true)} data-testid={`dealer-accept-${r.label}`}>{busy === r.id ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />} Accept</button>
              <button type="button" className="btn btn-ghost btn-sm" style={{ flex: "1 1 110px" }} disabled={busy === r.id} onClick={() => answer(r, false)} data-testid={`dealer-reject-${r.label}`}><Ban size={14} color="#ff3b5c" /> Reject</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
