// Sub-distributors: a distributor adds people under them, gives them QR
// stickers and wallet balance from their own, and shares the commission.
import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { inr, day, errText } from "@/lib/money";
import AdminModal from "@/components/AdminModal";
import { Network, Plus, QrCode, Wallet, Percent, Power, Users, KeyRound, Info, MapPin, Phone } from "lucide-react";

// Plan words for a customer row. "none" = paid for or assigned, but the plan has not started yet.
const SUB_PLAN = { active: { cls: "pill-ok" }, grace: { cls: "pill-warn", text: "Expired (grace period)" }, expired: { cls: "pill-danger", text: "Expired" }, none: { cls: "pill-muted", text: "Not started" } };

const EMPTY = { name: "", contact_name: "", phone: "", city: "", email: "", password: "", commission_pct: "" };

export default function DealerSubs() {
  const [data, setData] = useState(null);
  const [modal, setModal] = useState(null);     // {kind, sub}
  const [form, setForm] = useState(EMPTY);
  const [val, setVal] = useState("");
  const [note, setNote] = useState("");
  const [custs, setCusts] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try { setData((await api.get("/dealer/subs")).data); } catch (e) { setData({ can_manage: false, items: [] }); setErr(errText(e, "Could not load.")); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const open = (kind, sub = null) => {
    setErr(""); setVal(kind === "pct" ? String(sub.commission_pct) : ""); setNote(""); setModal({ kind, sub });
    if (kind === "add") setForm(EMPTY);
    if (kind === "customers") { setCusts(null); api.get(`/dealer/subs/${sub.id}/customers`).then((r) => setCusts(r.data.items)).catch(() => setCusts([])); }
  };
  const run = async (fn, okMsg) => {
    setBusy(true); setErr("");
    try { const r = await fn(); setModal(null); setMsg(typeof okMsg === "function" ? okMsg(r.data) : okMsg); load(); }
    catch (e) { setErr(errText(e, "Could not save. Please try again.")); }
    finally { setBusy(false); }
  };
  const s = modal?.sub;
  const add = (e) => { e.preventDefault(); run(() => api.post("/dealer/subs", { ...form, commission_pct: Number(form.commission_pct) }), "Sub-distributor added. Share the email and password with them."); };
  const giveStock = (e) => { e.preventDefault(); run(() => api.post(`/dealer/subs/${s.id}/stock`, { count: Number(val) }), (d) => `${d.moved} QR given to ${s.name} (${d.serial_from} to ${d.serial_to}).`); };
  const takeStock = () => run(() => api.post(`/dealer/subs/${s.id}/stock/return`, { count: Number(val) }), (d) => `${d.moved} unused QR taken back from ${s.name}.`);
  const giveBal = (e) => { e.preventDefault(); run(() => api.post(`/dealer/subs/${s.id}/balance`, { amount_rupees: Number(val), note: note || null }), `${inr(Number(val) * 100)} given to ${s.name}.`); };
  const setPct = (e) => { e.preventDefault(); run(() => api.patch(`/dealer/subs/${s.id}`, { commission_pct: Number(val) }), "Commission updated."); };
  const setPw = (e) => { e.preventDefault(); run(() => api.patch(`/dealer/subs/${s.id}`, { password: val }), "Password changed. Share the new password with them."); };
  const setActive = async (sub) => {
    try { await api.patch(`/dealer/subs/${sub.id}`, { active: !sub.active }); setMsg(sub.active ? `${sub.name} is switched off.` : `${sub.name} is switched on.`); load(); }
    catch (e) { setMsg(errText(e, "Could not change.")); }
  };

  if (!data) return <div className="page"><div className="container-nk"><div className="spinner" /></div></div>;
  if (!data.can_manage) return (
    <div className="page"><div className="container-nk" style={{ maxWidth: 560 }}>
      <div className="glass card-pad" style={{ textAlign: "center", marginTop: 30 }} data-testid="subs-not-allowed">
        <Network size={30} style={{ color: "var(--accent)" }} />
        <h2 style={{ fontSize: 21, margin: "10px 0 6px" }}>Only a distributor can add sub-distributors</h2>
        <p className="muted">{err || "You are a sub-distributor. Your distributor gives you QR stickers and wallet balance."}</p>
      </div>
    </div></div>
  );
  const keep = (pct) => Math.max(0, Math.round((data.my_pct - (Number(pct) || 0)) * 100) / 100);

  return (
    <div className="page" data-testid="dealer-subs-page">
      <div className="container-nk">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
          <div>
            <h1 className="nk-title"><Network size={26} /> <span>Sub-<span className="neon">distributors</span></span></h1>
            <p className="muted">People who sell under you. You give them stickers and balance, and you earn on their sales.</p>
          </div>
          <button className="btn btn-primary" onClick={() => open("add")} disabled={data.items.length >= data.max} data-testid="subs-add-btn"><Plus size={18} /> Add sub-distributor</button>
        </div>
        {msg && <div className="nk-banner ok" data-testid="subs-msg"><Info size={18} /> <span>{msg}</span></div>}

        <div className="nk-kv" style={{ marginBottom: 16 }}>
          <div><b>{data.items.length} <span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>of {data.max}</span></b><small>Sub-distributors</small></div>
          <div><b>{data.my_stock?.available ?? 0}</b><small>Unused QR with you</small></div>
          <div><b>{inr(data.my_balance_paise)}</b><small>Your wallet</small></div>
          <div><b>{data.my_pct}%</b><small>Your commission</small></div>
        </div>

        {data.items.length === 0 ? (
          <div className="glass card-pad" style={{ textAlign: "center", padding: 34 }} data-testid="subs-empty">
            <Network size={34} className="muted" />
            <h3 style={{ fontSize: 18, margin: "10px 0 6px" }}>No sub-distributors yet</h3>
            <p className="muted" style={{ maxWidth: 420, margin: "0 auto 14px" }}>Add a shop or a person who will sell Nek Sathi QR for you. Three steps: add them, give QR stickers, give wallet balance.</p>
            <button className="btn btn-primary" onClick={() => open("add")} data-testid="subs-empty-add"><Plus size={16} /> Add your first sub-distributor</button>
          </div>
        ) : (
          <div className="nk-cardgrid">
            {data.items.map((x) => (
              <div key={x.id} className="glass card-pad" style={{ padding: 18, opacity: x.active ? 1 : 0.62 }} data-testid={`sub-card-${x.id}`}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ fontSize: 17 }}>{x.name}</h3>
                    <p className="muted" style={{ fontSize: 13 }}>{x.contact_name || "—"}</p>
                    <p className="muted" style={{ fontSize: 12.5, display: "flex", gap: 10, flexWrap: "wrap", marginTop: 2 }}>
                      {x.city && <span className="nk-inline"><MapPin size={12} /> {x.city}</span>}
                      {x.phone && <a href={`tel:${x.phone}`} className="nk-inline" style={{ color: "inherit" }}><Phone size={12} /> {x.phone}</a>}
                    </p>
                  </div>
                  <span className={`pill ${x.active ? "pill-ok" : "pill-muted"}`} style={{ height: "fit-content" }}>{x.active ? "Active" : "Off"}</span>
                </div>
                <div className="nk-kv" style={{ margin: "12px 0", gridTemplateColumns: "1fr 1fr" }}>
                  <div><b>{x.stock.available}</b><small>Unused QR · {x.stock.activated} activated</small></div>
                  <div><b>{inr(x.balance_paise)}</b><small>Wallet</small></div>
                  <div><b>{x.commission_pct}%</b><small>Their commission · you keep {keep(x.commission_pct)}%</small></div>
                  <div><b>{x.customers}</b><small>Customers</small></div>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <button className="btn btn-primary btn-sm" onClick={() => open("stock", x)} data-testid={`sub-stock-${x.id}`}><QrCode size={14} /> Give QR</button>
                  <button className="btn btn-primary btn-sm" onClick={() => open("balance", x)} data-testid={`sub-balance-${x.id}`}><Wallet size={14} /> Give balance</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => open("pct", x)} data-testid={`sub-pct-${x.id}`}><Percent size={14} /> Commission</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => open("customers", x)} data-testid={`sub-customers-${x.id}`}><Users size={14} /> Customers</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => open("pw", x)} data-testid={`sub-pw-${x.id}`}><KeyRound size={14} /> Password</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setActive(x)} data-testid={`sub-active-${x.id}`}><Power size={14} /> {x.active ? "Switch off" : "Switch on"}</button>
                </div>
                <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>Login: {x.email} · added {day(x.created_at)}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {modal?.kind === "add" && (
        <AdminModal title="Add sub-distributor" sub="They sign in on the normal login page with this email and password." onClose={() => setModal(null)} testid="sub-add-modal" width={540}>
          <form onSubmit={add}>
            <div className="field"><label>Shop or business name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} placeholder="Ravi Auto Accessories, Rohtak" data-testid="sub-name" /></div>
            <div className="grid grid-2">
              <div className="field"><label>Contact person</label><input className="input" value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} placeholder="Sunil Kumar" data-testid="sub-contact" /></div>
              <div className="field"><label>Mobile</label><input className="input" inputMode="numeric" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })} required minLength={10} placeholder="10-digit number" data-testid="sub-phone" /></div>
            </div>
            <div className="field"><label>City</label><input className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} data-testid="sub-city" /></div>
            <div className="grid grid-2">
              <div className="field"><label>Email (used to sign in)</label><input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required data-testid="sub-email" /></div>
              <div className="field"><label>Password (at least 6 characters)</label><input className="input" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={6} autoComplete="new-password" data-testid="sub-password" /></div>
            </div>
            <div className="field"><label>Their commission % (your own is {data.my_pct}%)</label>
              <input className="input" inputMode="decimal" value={form.commission_pct} onChange={(e) => setForm({ ...form, commission_pct: e.target.value.replace(/[^0-9.]/g, "") })} required placeholder={`0 to ${data.my_pct}`} data-testid="sub-commission" />
              {form.commission_pct !== "" && <small className="muted" style={{ display: "block", marginTop: 6 }}>On each of their sales they get {Number(form.commission_pct)}% and you keep {keep(form.commission_pct)}%.</small>}
            </div>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="sub-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="sub-save">{busy ? "Saving…" : "Add sub-distributor"}</button>
          </form>
        </AdminModal>
      )}

      {modal?.kind === "stock" && (
        <AdminModal title={`QR stickers for ${s.name}`} sub={`You have ${data.my_stock?.available ?? 0} unused QR. They have ${s.stock.available} unused.`} onClose={() => setModal(null)} testid="sub-stock-modal" width={420}>
          <form onSubmit={giveStock}>
            <div className="field"><label>How many QR?</label><input className="input" inputMode="numeric" value={val} onChange={(e) => setVal(e.target.value.replace(/\D/g, ""))} required placeholder="50" data-testid="sub-stock-count" />
              <small className="muted" style={{ display: "block", marginTop: 6 }}>The next serial numbers from your stock are given, lowest first.</small></div>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="sub-stock-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy || !Number(val)} data-testid="sub-stock-give">{busy ? "Please wait…" : `Give ${val || ""} QR`}</button>
            <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} disabled={busy || !Number(val)} onClick={takeStock} data-testid="sub-stock-take">Take back {val || ""} unused QR</button>
          </form>
        </AdminModal>
      )}

      {modal?.kind === "balance" && (
        <AdminModal title={`Give balance to ${s.name}`} sub={`Your wallet: ${inr(data.my_balance_paise)}. Their wallet: ${inr(s.balance_paise)}.`} onClose={() => setModal(null)} testid="sub-balance-modal" width={420}>
          <form onSubmit={giveBal}>
            <div className="field"><label>Amount (₹)</label><input className="input" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value.replace(/[^0-9.]/g, ""))} required placeholder="5000" data-testid="sub-balance-amount" /></div>
            <div className="field"><label>Note (optional)</label><input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={160} placeholder="Cash received on 1 Dec" data-testid="sub-balance-note" /></div>
            <p className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>This amount leaves your wallet and is added to theirs.</p>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="sub-balance-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy || !Number(val)} data-testid="sub-balance-give">{busy ? "Please wait…" : `Give ${Number(val) ? inr(Number(val) * 100) : ""}`}</button>
          </form>
        </AdminModal>
      )}

      {modal?.kind === "pct" && (
        <AdminModal title={`Commission for ${s.name}`} sub={`Your own commission is ${data.my_pct}%.`} onClose={() => setModal(null)} testid="sub-pct-modal" width={400}>
          <form onSubmit={setPct}>
            <div className="field"><label>Their commission %</label><input className="input" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value.replace(/[^0-9.]/g, ""))} required data-testid="sub-pct-input" />
              <small className="muted" style={{ display: "block", marginTop: 6 }}>They get {Number(val) || 0}% and you keep {keep(val)}% on each of their sales.</small></div>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }}>{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="sub-pct-save">{busy ? "Saving…" : "Save"}</button>
          </form>
        </AdminModal>
      )}

      {modal?.kind === "pw" && (
        <AdminModal title="Change password" sub={`${s.name} · ${s.email}`} onClose={() => setModal(null)} testid="sub-pw-modal" width={400}>
          <form onSubmit={setPw}>
            <div className="field"><label>New password (at least 6 characters)</label><input className="input" value={val} onChange={(e) => setVal(e.target.value)} required minLength={6} autoComplete="new-password" data-testid="sub-pw-input" /></div>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }}>{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="sub-pw-save">{busy ? "Saving…" : "Change password"}</button>
          </form>
        </AdminModal>
      )}

      {modal?.kind === "customers" && (
        <AdminModal title={`Customers of ${s.name}`} onClose={() => setModal(null)} testid="sub-customers-modal" width={520}>
          {custs === null ? <div className="spinner" /> : custs.length === 0 ? <p className="muted">No customers yet.</p> : custs.map((c) => (
            <div className="nk-ledger-row" key={c.vehicle_id}>
              <div className="what"><b>{c.number_plate}</b><small>{c.customer_name || "—"} · {c.plan_name || "—"}</small><small>{day(c.assigned_at)}</small></div>
              <div className="amt"><span className={`pill ${SUB_PLAN[c.plan_status]?.cls || "pill-muted"}`}>{c.plan_status === "active" ? `${c.days_left} days left` : SUB_PLAN[c.plan_status]?.text || "Not started"}</span></div>
            </div>
          ))}
        </AdminModal>
      )}
    </div>
  );
}
