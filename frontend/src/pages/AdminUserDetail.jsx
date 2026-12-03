// One customer, in full: details, vehicles and tags with their plans, orders,
// payments, wallet, phones and support tickets — and the few things support
// has to do for a customer (correct a detail, add days, adjust the wallet,
// switch the account off, delete it when the customer asks).
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import api from "@/lib/api";
import { inr, signed, dt, day, errText, ENTRY_LABEL } from "@/lib/money";
import AdminModal from "@/components/AdminModal";
import { useAuth } from "@/context/AuthContext";
import { can } from "@/lib/adminPerms";
import { ArrowLeft, User, Pencil, Ban, CheckCircle2, Trash2, CalendarPlus, Car, Tag as TagIcon, Wallet, Smartphone, Truck, LifeBuoy, Info, RefreshCw } from "lucide-react";

const SOURCE = { direct: "Direct online", referral: "Referral", dealer: "Distributor" };
const ORDER = { pending_payment: "Payment pending", paid: "Paid", generating: "New order", printed: "Stickers ready", shipped: "Shipped", out_for_delivery: "Out for delivery", delivered: "Delivered" };
const QUICK = [7, 30, 90, 365];

function PlanPill({ plan }) {
  if (!plan || plan.status === "none") return <span className="pill pill-muted">No plan</span>;
  if (plan.status === "active") return <span className="pill pill-ok">Active · {plan.days_left} days left</span>;
  if (plan.status === "grace") return <span className="pill pill-warn">Expired · grace days</span>;
  return <span className="pill pill-danger">Expired</span>;
}

function Section({ icon: Icon, title, count, children, testid }) {
  return (
    <div className="glass card-pad" style={{ padding: 18, marginBottom: 14 }} data-testid={testid}>
      <h2 className="nk-inline" style={{ fontSize: 17, gap: 8, marginBottom: 8 }}><Icon size={17} /> {title}{count != null && <span className="muted" style={{ fontWeight: 500, fontSize: 13 }}>({count})</span>}</h2>
      {children}
    </div>
  );
}
const Empty = ({ children }) => <p className="muted" style={{ fontSize: 13.5 }}>{children}</p>;

export default function AdminUserDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user: me } = useAuth();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [modal, setModal] = useState(null);       // {kind: "edit"|"days"|"wallet"|"delete", ...}
  const [f, setF] = useState({});
  const [busy, setBusy] = useState(false);
  const [merr, setMerr] = useState("");

  const load = useCallback(async () => {
    try { setD((await api.get(`/admin/users/${id}`)).data); setErr(""); }
    catch (e) { setErr(errText(e, "Could not load this customer.")); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const open = (kind, extra = {}, form = {}) => { setMerr(""); setF(form); setModal({ kind, ...extra }); };
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const done = (text) => { setModal(null); setMsg(text); load(); };

  const save = async (e) => {
    e.preventDefault(); setBusy(true); setMerr("");
    try {
      if (modal.kind === "edit") {
        const body = {};
        if (f.name.trim() !== d.user.name) body.name = f.name.trim();
        if (f.phone.trim() && f.phone.trim() !== d.user.phone) body.phone = f.phone.trim();
        if (f.email.trim() && f.email.trim() !== d.user.email) body.email = f.email.trim();
        await api.patch(`/admin/users/${id}`, body);
        done("Details saved.");
      } else if (modal.kind === "days") {
        const n = Math.abs(parseInt(f.days, 10) || 0);
        await api.post(`/admin/users/${id}/plan`, { product: modal.product, target_id: modal.item.id, days: f.remove ? -n : n, note: f.note });
        done(f.remove ? `${n} days removed from ${modal.label}.` : `${n} days added to ${modal.label}.`);
      } else if (modal.kind === "wallet") {
        await api.post(`/admin/users/${id}/wallet`, { direction: modal.direction, amount_rupees: Number(f.amount), note: f.note });
        done(modal.direction === "credit" ? "Money added to the wallet." : "Money removed from the wallet.");
      } else if (modal.kind === "delete") {
        await api.delete(`/admin/users/${id}`, { data: { confirm: "DELETE", reason: f.reason } });
        navigate("/admin/users?deleted=1");
      }
    } catch (e2) { setMerr(errText(e2, "Could not save.")); }
    finally { setBusy(false); }
  };
  // Record that a renewal payment was sent back (the refund itself is done in the payment gateway).
  const refundRenewal = async (p) => {
    if (!window.confirm("Mark this renewal as refunded? The days it added are taken off the plan and the distributor's commission for it is taken back. Send the refund from the payment gateway yourself.")) return;
    try {
      const r = (await api.post(`/admin/recharges/${p.id}/refund`)).data;
      setMsg(`Marked as refunded. ${r.days_removed} days removed from the plan${r.commission_reversed_paise ? `, commission of ${inr(r.commission_reversed_paise)} taken back` : ""}${r.wallet_returned_paise ? `, ${inr(r.wallet_returned_paise)} returned to the wallet` : ""}.`);
      load();
    } catch (e) { setErr(errText(e, "Could not mark as refunded.")); }
  };
  const toggleSuspend = async () => {
    const off = !d.user.suspended;
    if (off && !window.confirm("Switch this account off? The customer will not be able to sign in.")) return;
    try { await api.post(`/admin/users/${id}/suspend`, { suspended: off }); setMsg(off ? "Account switched off." : "Account switched on again."); load(); }
    catch (e) { setMsg(""); setErr(errText(e, "Could not change the account.")); }
  };

  if (err && !d) return <div className="page"><div className="container-nk"><p className="muted" data-testid="cust-error">{err}</p><Link to="/admin/users" className="btn btn-ghost btn-sm" style={{ marginTop: 12 }}><ArrowLeft size={15} /> All users</Link></div></div>;
  if (!d) return <div className="page"><div className="spinner" /></div>;
  const u = d.user;
  const items = [...d.vehicles.map((v) => ({ ...v, product: "vehicle", label: v.number_plate, sub: [v.vehicle_type, v.make_model].filter(Boolean).join(" · ") })),
    ...d.tags.map((t) => ({ ...t, product: "tag", label: t.name, sub: `${t.tag_type || "tag"} tag` }))];

  return (
    <div className="page" data-testid="admin-user-detail">
      <div className="container-nk" style={{ maxWidth: 940 }}>
        <Link to="/admin/users" className="btn btn-ghost btn-sm" style={{ marginBottom: 14 }} data-testid="cust-back"><ArrowLeft size={15} /> All users</Link>

        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "flex-start", marginBottom: 12 }}>
          <div style={{ minWidth: 0 }}>
            <h1 className="nk-title" style={{ marginBottom: 6 }}><User size={26} /> <span style={{ overflowWrap: "anywhere" }}>{u.name}</span></h1>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {u.suspended ? <span className="pill pill-danger">Switched off</span> : <span className="pill pill-ok">Active</span>}
              {u.is_admin && <span className="pill pill-danger">Admin login</span>}
              {u.is_dealer && <span className="pill pill-info">Distributor login</span>}
              {u.is_org && <span className="pill pill-info">Organization login</span>}
              {u.source && <span className="pill pill-muted">Came by: {SOURCE[u.source] || u.source}{u.source_name ? ` · ${u.source_name}` : ""}</span>}
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {d.can.edit && <button className="btn btn-ghost btn-sm" onClick={() => open("edit", {}, { name: u.name, phone: u.phone, email: u.email })} data-testid="cust-edit"><Pencil size={14} /> Edit details</button>}
            {!u.is_admin && <button className="btn btn-ghost btn-sm" onClick={toggleSuspend} data-testid="cust-suspend">{u.suspended ? <><CheckCircle2 size={14} /> Switch on</> : <><Ban size={14} /> Switch off</>}</button>}
          </div>
        </div>

        {msg && <div className="nk-banner ok" style={{ marginBottom: 12 }} data-testid="cust-msg"><Info size={18} /> <span>{msg}</span></div>}
        {err && <div className="nk-banner danger" style={{ marginBottom: 12 }}><Info size={18} /> <span>{err}</span></div>}

        <div className="nk-kv" style={{ marginBottom: 14, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
          <div><b style={{ fontSize: 16 }}>{u.phone ? <a href={`tel:${u.phone}`} style={{ color: "inherit" }}>{u.phone}</a> : "—"}</b><small>Mobile{u.phone && !u.phone_verified ? " · not confirmed by OTP" : ""}</small></div>
          <div><b style={{ fontSize: 14.5 }}>{u.email || "—"}</b><small>Email{u.email && !u.email_verified ? " · not confirmed" : ""}</small></div>
          <div><b style={{ fontSize: 16 }}>{day(u.created_at)}</b><small>Joined</small></div>
          <div><b style={{ fontSize: 16 }}>{u.last_seen ? dt(u.last_seen) : "—"}</b><small>Last opened the app</small></div>
          <div><b style={{ fontSize: 16 }}>{inr(d.wallet.balance_paise)}</b><small>Wallet balance</small></div>
          <div><b style={{ fontSize: 16 }}>{d.referred_count}</b><small>People referred{u.referral_code ? ` · code ${u.referral_code}` : ""}</small></div>
        </div>

        <Section icon={Car} title="Vehicles and tags" count={items.length} testid="cust-items">
          {items.length === 0 ? <Empty>No vehicle or tag added yet.</Empty> : items.map((it) => (
            <div className="nk-ledger-row" key={it.id} data-testid={`cust-item-${it.id}`}>
              <div className="what">
                <b className="nk-inline" style={{ display: "inline-flex", gap: 6 }}>{it.product === "tag" ? <TagIcon size={14} /> : <Car size={14} />}{it.label}</b>
                <small>{it.sub}{it.plan?.plan_name ? ` · ${it.plan.plan_name}` : ""}{it.plan?.expires_at ? ` · valid till ${day(it.plan.expires_at)}` : ""}{it.lost_mode ? " · LOST mode on" : ""}{it.qr_paused ? " · QR paused" : ""}</small>
              </div>
              <div className="amt" style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
                <PlanPill plan={it.plan} />
                <button className="btn btn-ghost btn-sm" style={{ padding: "5px 10px" }} onClick={() => open("days", { item: it, product: it.product, label: it.label }, { days: "30", note: "", remove: false })} data-testid={`cust-days-${it.id}`}><CalendarPlus size={13} /> Add days</button>
              </div>
            </div>
          ))}
          {d.plan_changes.length > 0 && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px dashed var(--panel-brd)" }} data-testid="cust-plan-changes">
              <p className="muted" style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".04em", marginBottom: 4 }}>Days changed by admin</p>
              {d.plan_changes.map((c) => <p key={c.id} className="muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>{c.days > 0 ? `+${c.days}` : c.days} days · {c.item} · {c.note} · by {c.by_name || "admin"} · {day(c.created_at)}</p>)}
            </div>
          )}
        </Section>

        <Section icon={Wallet} title="Wallet" testid="cust-wallet">
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
            <div className="stat-num" style={{ fontSize: 26 }}>{inr(d.wallet.balance_paise)}</div>
            {d.can.wallet && (
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn btn-primary btn-sm" onClick={() => open("wallet", { direction: "credit" }, { amount: "", note: "" })} data-testid="cust-wallet-add">Add money</button>
                <button className="btn btn-ghost btn-sm" onClick={() => open("wallet", { direction: "debit" }, { amount: "", note: "" })} data-testid="cust-wallet-remove">Remove money</button>
              </div>
            )}
          </div>
          {d.wallet.entries.length === 0 ? <Empty>No wallet entry yet.</Empty> : d.wallet.entries.map((e) => (
            <div className="nk-ledger-row" key={e.id}>
              <div className="what"><b>{ENTRY_LABEL[e.type] || e.type}</b><small>{dt(e.created_at)}{e.note ? ` · ${e.note}` : ""}{e.actor_name && e.actor_name !== "System" ? ` · by ${e.actor_name}` : ""}</small></div>
              <div className="amt"><b style={{ color: e.amount_paise < 0 ? "var(--danger)" : "var(--ok)" }}>{signed(e.amount_paise)}</b><small>Balance {inr(e.balance_after_paise)}</small></div>
            </div>
          ))}
          {d.wallet.total > d.wallet.entries.length && <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>Showing the latest {d.wallet.entries.length} of {d.wallet.total} entries.</p>}
        </Section>

        <Section icon={Truck} title="QR orders" count={d.orders.length} testid="cust-orders">
          {d.orders.length === 0 ? <Empty>No QR order.</Empty> : d.orders.map((o) => (
            <div className="nk-ledger-row" key={o.id}>
              <div className="what"><b>{o.item || "—"} · {o.plan_name || "—"}</b><small>{dt(o.created_at)}{o.courier ? ` · ${o.courier} ${o.tracking_no || ""}` : ""}{o.paid && o.provider && !["dry", "free"].includes(o.provider) ? ` · paid by ${o.provider}` : ""}</small></div>
              <div className="amt"><b>{inr(o.amount_paise)}</b><span className={`pill ${o.refunded ? "pill-danger" : o.status === "delivered" ? "pill-ok" : o.status === "pending_payment" ? "pill-warn" : "pill-info"}`}>{o.refunded ? "Refunded" : ORDER[o.status] || o.status}</span></div>
            </div>
          ))}
        </Section>

        <Section icon={RefreshCw} title="Renewal payments" count={d.payments.length} testid="cust-payments">
          {d.payments.length === 0 ? <Empty>No renewal payment.</Empty> : d.payments.map((p) => (
            <div className="nk-ledger-row" key={p.id}>
              <div className="what"><b>{p.item}{p.plan_code ? ` · ${p.plan_code}` : ""}</b><small>{dt(p.created_at)}{p.provider && !["dry", "free"].includes(p.provider) ? ` · ${p.provider}` : ""}</small></div>
              <div className="amt"><b>{inr(p.amount_paise)}</b>{p.refunded ? <span className="pill pill-danger">Refunded</span>
                : can(me, ["orders", "finance"]) && <button className="btn btn-ghost btn-sm" style={{ padding: "4px 9px", fontSize: 12, marginTop: 4 }} onClick={() => refundRenewal(p)} data-testid={`cust-refund-${p.id}`}>Mark refunded</button>}</div>
            </div>
          ))}
        </Section>

        <div className="nk-cardgrid" style={{ alignItems: "start" }}>
          <Section icon={Smartphone} title="Phones protected" count={d.devices.length} testid="cust-devices">
            {d.devices.length === 0 ? <Empty>No phone added.</Empty> : d.devices.map((x) => (
              <div className="nk-ledger-row" key={x.id}>
                <div className="what"><b>{x.name || "Phone"}</b><small>{x.platform || "—"}{x.last_seen ? ` · last seen ${dt(x.last_seen)}` : ""}</small></div>
                <div className="amt">{x.locked && <span className="pill pill-danger">Locked</span>}</div>
              </div>
            ))}
          </Section>
          <Section icon={LifeBuoy} title="Support tickets" count={d.tickets.length} testid="cust-tickets">
            {d.tickets.length === 0 ? <Empty>No ticket.</Empty> : d.tickets.map((t) => (
              <div className="nk-ledger-row" key={t.id}>
                <div className="what"><b>{t.subject}</b><small>{dt(t.created_at)}</small></div>
                <div className="amt"><span className={`pill ${t.status === "open" ? "pill-warn" : t.status === "resolved" || t.status === "closed" ? "pill-ok" : "pill-info"}`}>{t.status}</span></div>
              </div>
            ))}
            {d.tickets.length > 0 && <Link to="/admin/support" className="btn btn-ghost btn-sm" style={{ marginTop: 8 }}>Open Support inbox</Link>}
          </Section>
        </div>

        {d.can.delete && (
          <div className="glass card-pad" style={{ padding: 18, borderColor: "rgba(233,37,70,.45)" }} data-testid="cust-danger">
            <h2 className="nk-inline" style={{ fontSize: 16, gap: 8, marginBottom: 6 }}><Trash2 size={16} color="#e92546" /> Delete this account</h2>
            <p className="muted" style={{ fontSize: 13.5, lineHeight: 1.5, marginBottom: 10 }}>Use this only when the customer has asked for it. The account, vehicles, tags, contacts and photos are removed for good and cannot be brought back. Payment records stay for accounts.</p>
            <button className="btn btn-ghost btn-sm" style={{ color: "#e92546", borderColor: "rgba(233,37,70,.5)" }} onClick={() => open("delete", {}, { reason: "", word: "" })} data-testid="cust-delete">Delete account…</button>
          </div>
        )}
      </div>

      {modal?.kind === "edit" && (
        <AdminModal title="Edit details" sub="Correct a spelling, a wrong number or an email." onClose={() => setModal(null)} testid="cust-edit-modal" width={440}>
          <form onSubmit={save}>
            <div className="field"><label>Name</label><input className="input" value={f.name} onChange={set("name")} required minLength={2} maxLength={80} data-testid="cust-edit-name" /></div>
            <div className="field"><label>Mobile number</label><input className="input" value={f.phone} onChange={set("phone")} inputMode="tel" placeholder="10-digit mobile number" data-testid="cust-edit-phone" /></div>
            <div className="field"><label>Email</label><input className="input" type="email" value={f.email} onChange={set("email")} placeholder="name@example.com" data-testid="cust-edit-email" /></div>
            <p className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>After a number change the customer signs in with the new number and confirms it by OTP.</p>
            {merr && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="cust-modal-error">{merr}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="cust-edit-save">{busy ? "Saving…" : "Save"}</button>
          </form>
        </AdminModal>
      )}

      {modal?.kind === "days" && (
        <AdminModal title={f.remove ? "Remove days" : "Add days"} sub={`${modal.label}${modal.item.plan?.expires_at ? ` · valid till ${day(modal.item.plan.expires_at)}` : " · no plan yet"}`} onClose={() => setModal(null)} testid="cust-days-modal" width={440}>
          <form onSubmit={save}>
            <div className="field"><label>How many days?</label>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                {QUICK.map((n) => <button type="button" key={n} className="pill" onClick={() => setF((p) => ({ ...p, days: String(n) }))} data-testid={`cust-days-quick-${n}`}
                  style={{ cursor: "pointer", border: `1px solid ${String(n) === f.days ? "var(--accent)" : "var(--panel-brd)"}`, background: String(n) === f.days ? "rgba(233,37,70,.14)" : "transparent", color: String(n) === f.days ? "var(--accent)" : "var(--muted)" }}>{n === 365 ? "1 year" : `${n} days`}</button>)}
              </div>
              <input className="input" type="number" min={1} max={f.remove ? 365 : 1100} value={f.days} onChange={set("days")} required data-testid="cust-days-input" />
            </div>
            <div className="field"><label>Reason (kept in the record)</label><input className="input" value={f.note} onChange={set("note")} required minLength={3} maxLength={200} placeholder={f.remove ? "Typed too many days" : "Sticker reached late"} data-testid="cust-days-note" /></div>
            <label className="nk-inline muted" style={{ fontSize: 13, gap: 8, marginBottom: 12, cursor: "pointer" }}><input type="checkbox" checked={!!f.remove} onChange={(e) => setF((p) => ({ ...p, remove: e.target.checked }))} data-testid="cust-days-remove" /> Take days away instead (to correct a mistake)</label>
            {merr && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="cust-modal-error">{merr}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="cust-days-save">{busy ? "Saving…" : f.remove ? `Remove ${f.days || 0} days` : `Add ${f.days || 0} days`}</button>
            {!f.remove && <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>No money is taken. The customer gets a message that the plan is extended.</p>}
          </form>
        </AdminModal>
      )}

      {modal?.kind === "wallet" && (
        <AdminModal title={modal.direction === "credit" ? "Add money to wallet" : "Remove money from wallet"} sub={`${u.name} · balance ${inr(d.wallet.balance_paise)}`} onClose={() => setModal(null)} testid="cust-wallet-modal" width={420}>
          <form onSubmit={save}>
            <div className="field"><label>Amount (₹)</label><input className="input" type="number" min={1} step="0.01" value={f.amount} onChange={set("amount")} required data-testid="cust-wallet-amount" /></div>
            <div className="field"><label>Reason (the customer sees this in the wallet)</label><input className="input" value={f.note} onChange={set("note")} required minLength={3} maxLength={200} placeholder={modal.direction === "credit" ? "Goodwill for late delivery" : "Added by mistake"} data-testid="cust-wallet-note" /></div>
            {merr && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="cust-modal-error">{merr}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="cust-wallet-save">{busy ? "Saving…" : modal.direction === "credit" ? "Add money" : "Remove money"}</button>
          </form>
        </AdminModal>
      )}

      {modal?.kind === "delete" && (
        <AdminModal title="Delete this account for good?" sub={`${u.name} · ${u.phone || u.email}`} onClose={() => setModal(null)} testid="cust-delete-modal" width={440}>
          <form onSubmit={save}>
            <div className="nk-banner danger" style={{ marginBottom: 12 }}><Info size={18} /> <span>This cannot be undone. {items.length === 0 ? "The account" : items.length === 1 ? "1 vehicle or tag" : `All ${items.length} vehicles and tags`}, contacts and photos will be removed{d.wallet.balance_paise > 0 ? `, and the wallet balance of ${inr(d.wallet.balance_paise)} is lost` : ""}.</span></div>
            <div className="field"><label>Why? (for example: customer asked on call, ticket number)</label><input className="input" value={f.reason} onChange={set("reason")} required minLength={3} maxLength={300} data-testid="cust-delete-reason" /></div>
            <div className="field"><label>Type DELETE to confirm</label><input className="input" value={f.word} onChange={set("word")} autoCapitalize="characters" data-testid="cust-delete-word" /></div>
            {merr && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="cust-modal-error">{merr}</p>}
            <button className="btn btn-primary btn-block" disabled={busy || f.word !== "DELETE"} data-testid="cust-delete-confirm">{busy ? "Deleting…" : "Delete account for good"}</button>
          </form>
        </AdminModal>
      )}
    </div>
  );
}
