// System (Super Admin): is everything working, app notices (maintenance,
// pause purchases, ask old apps to update), a message to a group of users,
// coupons, and the banners on the app's Home screen.
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api from "@/lib/api";
import { inr, dt, errText } from "@/lib/money";
import AdminModal from "@/components/AdminModal";
import AdminBanners from "@/components/AdminBanners";
import { Activity, CheckCircle2, AlertTriangle, XCircle, RefreshCw, Megaphone, TicketPercent, Wrench, Info, Plus, Trash2, Pencil } from "lucide-react";

const TABS = [["health", "Health"], ["app", "App notices"], ["message", "Message to users"], ["coupons", "Promo codes"], ["banners", "Home banners"]];
const ICON = { ok: [CheckCircle2, "var(--ok)"], warn: [AlertTriangle, "var(--warn)"], bad: [XCircle, "var(--danger)"] };
const STATE = { live: ["Live", "pill-ok"], off: ["Switched off", "pill-muted"], not_started: ["Not started", "pill-info"], ended: ["Ended", "pill-muted"], used_up: ["Used up", "pill-warn"] };
const EMPTY_COUPON = { code: "", kind: "percent", value: "", max_discount_rupees: "", min_amount_rupees: "", applies_to: "all", starts_on: "", ends_on: "", max_uses: "", per_customer: "once", active: true, note: "" };
const Msg = ({ m }) => (m ? <div className={`nk-banner ${m.ok ? "ok" : "danger"}`} style={{ marginBottom: 12 }} data-testid="sys-msg"><Info size={18} /> <span>{m.text}</span></div> : null);

function Health() {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const load = useCallback(async () => { try { setD((await api.get("/admin/health")).data); } catch (e) { setMsg({ ok: false, text: errText(e, "Could not load.") }); } }, []);
  useEffect(() => { load(); }, [load]);
  const recheck = async () => {
    setBusy(true); setMsg(null);
    try { const r = (await api.post("/admin/health/recheck-payments")).data; setMsg({ ok: true, text: `Checked ${r.checked} Cashfree payment(s); ${r.completed} were paid and are completed now. ${r.note}` }); load(); }
    catch (e) { setMsg({ ok: false, text: errText(e, "Could not check.") }); }
    finally { setBusy(false); }
  };
  if (!d) return <div className="spinner" />;
  return (
    <div data-testid="sys-health">
      <Msg m={msg} />
      <div className={`nk-banner ${d.status === "ok" ? "ok" : d.status === "bad" ? "danger" : ""}`} style={{ marginBottom: 14 }} data-testid="health-summary">
        <Activity size={18} /> <span><b>{d.status === "ok" ? "Everything is working." : d.status === "bad" ? "Something needs fixing now." : "Working, with a few things to look at."}</b> Checked {dt(d.checked_at)}.</span>
      </div>
      <div className="glass card-pad" style={{ padding: 18 }}>
        {d.checks.map((c) => { const [Ico, color] = ICON[c.status] || ICON.warn; return (
          <div className="nk-ledger-row" key={c.key} data-testid={`health-${c.key}`}>
            <div className="what" style={{ display: "flex", gap: 12 }}><Ico size={20} color={color} style={{ flex: "0 0 20px", marginTop: 2 }} />
              <div><b>{c.name}</b><small>{c.text}</small></div></div>
            <div className="amt" style={{ display: "flex", gap: 6, alignItems: "flex-start" }}>
              {c.key === "checkouts" && c.status !== "ok" && <button className="btn btn-ghost btn-sm" onClick={recheck} disabled={busy} data-testid="health-recheck">{busy ? "Checking…" : "Check payments"}</button>}
              {c.to && <Link className="btn btn-ghost btn-sm" to={c.to}>Open</Link>}
            </div>
          </div>
        ); })}
      </div>
      <button className="btn btn-ghost btn-sm" style={{ marginTop: 12 }} onClick={load} data-testid="health-refresh"><RefreshCw size={14} /> Check again</button>
    </div>
  );
}

function AppNotices() {
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { api.get("/admin/settings/app").then((r) => setF(r.data)).catch(() => setF({})); }, []);
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { setF((await api.put("/admin/settings/app", f)).data); setMsg({ ok: true, text: "Saved. Apps pick it up the next time they are opened." }); }
    catch (e2) { setMsg({ ok: false, text: errText(e2, "Could not save.") }); }
    finally { setBusy(false); }
  };
  if (!f) return <div className="spinner" />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return (
    <form onSubmit={save} data-testid="sys-app">
      <Msg m={msg} />
      <div className="nk-banner ok" style={{ marginBottom: 14 }}><Info size={18} /> <span>Nothing on this page can stop SOS, scanning a QR or calls. Those always work.</span></div>
      <div className="glass card-pad" style={{ padding: 18, marginBottom: 14 }}>
        <h2 className="nk-inline" style={{ fontSize: 17, gap: 8, marginBottom: 10 }}><Wrench size={17} /> Maintenance</h2>
        <label className="nk-inline" style={{ gap: 10, cursor: "pointer", marginBottom: 10 }}><input type="checkbox" checked={!!f.maintenance_on} onChange={set("maintenance_on")} data-testid="app-maint-on" /> <b>Show a notice at the top of the app</b></label>
        <div className="field"><label>Notice text</label><input className="input" value={f.maintenance_message || ""} onChange={set("maintenance_message")} maxLength={200} placeholder="We are improving the app tonight. Payments may be slow till 6 am." data-testid="app-maint-msg" /></div>
        <label className="nk-inline" style={{ gap: 10, cursor: "pointer" }}><input type="checkbox" checked={!!f.pause_purchases} onChange={set("pause_purchases")} data-testid="app-pause" /> <span><b>Pause purchases</b> <span className="muted">— no new online payment can start (QR orders, renewals, wallet recharge). Use it when the payment gateway has a problem.</span></span></label>
      </div>
      <div className="glass card-pad" style={{ padding: 18, marginBottom: 14 }}>
        <h2 className="nk-inline" style={{ fontSize: 17, gap: 8, marginBottom: 4 }}><RefreshCw size={17} /> App update</h2>
        <p className="muted" style={{ fontSize: 13.5, marginBottom: 12 }}>Version numbers look like 1.10.2. Leave empty to ask nobody. Only the Android app is asked; the website is never blocked.</p>
        <div className="nk-seg2" style={{ marginBottom: 12 }}>
          <div className="field" style={{ marginBottom: 0 }}><label>Must update below this version</label><input className="input" value={f.min_version || ""} onChange={set("min_version")} placeholder="1.10.0" data-testid="app-min-version" /><small className="muted" style={{ fontSize: 12 }}>Older apps see a full “Update now” screen (the SOS button stays).</small></div>
          <div className="field" style={{ marginBottom: 0 }}><label>Newest version</label><input className="input" value={f.latest_version || ""} onChange={set("latest_version")} placeholder="1.11.0" data-testid="app-latest-version" /><small className="muted" style={{ fontSize: 12 }}>Older apps see a small “new version” line they can close.</small></div>
        </div>
        <div className="field"><label>Message on the update screen (optional)</label><input className="input" value={f.update_message || ""} onChange={set("update_message")} maxLength={200} placeholder="This update fixes calls on Android 15." data-testid="app-update-msg" /></div>
        <div className="field" style={{ marginBottom: 0 }}><label>Play Store link</label><input className="input" type="url" value={f.store_url || ""} onChange={set("store_url")} data-testid="app-store-url" /></div>
      </div>
      <button className="btn btn-primary" disabled={busy} data-testid="app-save">{busy ? "Saving…" : "Save"}</button>
    </form>
  );
}

function Broadcast() {
  const [d, setD] = useState(null);
  const [f, setF] = useState({ audience: "", title: "", message: "", action_url: "" });
  const [count, setCount] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const load = useCallback(async () => { try { setD((await api.get("/admin/broadcasts")).data); } catch { setD({ items: [], audiences: [] }); } }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    setCount(null);
    if (f.audience) api.get(`/admin/broadcast/audience?audience=${f.audience}`).then((r) => setCount(r.data.count)).catch(() => setCount(null));
  }, [f.audience]);
  const send = async (e) => {
    e.preventDefault();
    if (!window.confirm(`Send this message to ${count ?? "all"} people now? It cannot be taken back.`)) return;
    setBusy(true); setMsg(null);
    try { const r = (await api.post("/admin/broadcast", { ...f, action_url: f.action_url.trim() || null })).data; setMsg({ ok: true, text: `Sending to ${r.count} people.` }); setF({ audience: "", title: "", message: "", action_url: "" }); load(); }
    catch (e2) { setMsg({ ok: false, text: errText(e2, "Could not send.") }); }
    finally { setBusy(false); }
  };
  if (!d) return <div className="spinner" />;
  return (
    <div data-testid="sys-broadcast">
      <Msg m={msg} />
      <form className="glass card-pad" style={{ padding: 18, marginBottom: 14 }} onSubmit={send}>
        <h2 className="nk-inline" style={{ fontSize: 17, gap: 8, marginBottom: 4 }}><Megaphone size={17} /> Send a notification</h2>
        <p className="muted" style={{ fontSize: 13.5, marginBottom: 12 }}>A push message on the phone. People who switched notifications off will not get it.</p>
        <div className="field"><label>Who gets it</label>
          <select className="input" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })} required data-testid="bc-audience"><option value="">Choose a group…</option>{d.audiences.map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}</select>
          {f.audience && <small className="muted" style={{ fontSize: 12.5, display: "block", marginTop: 5 }} data-testid="bc-count">{count == null ? "Counting…" : `${count} people in this group now.`}</small>}</div>
        <div className="field"><label>Title</label><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={3} maxLength={60} placeholder="Your plan ends soon" data-testid="bc-title" /></div>
        <div className="field"><label>Message ({f.message.length}/240)</label><textarea className="input" rows={3} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} required minLength={5} maxLength={240} placeholder="Renew today and keep your vehicle protected." data-testid="bc-message" /></div>
        <div className="field"><label>Page to open when tapped (optional)</label>
          <select className="input" value={f.action_url} onChange={(e) => setF({ ...f, action_url: e.target.value })} data-testid="bc-url">
            <option value="">Home</option><option value="/subscription">Plans and renewal</option><option value="/orders">My orders</option><option value="/referral">Refer and earn</option><option value="/wallet">Wallet</option><option value="/dealer">Distributor home</option><option value="/dealer/wallet">Distributor wallet</option>
          </select></div>
        <button className="btn btn-primary" disabled={busy || !count} data-testid="bc-send">{busy ? "Sending…" : "Send now"}</button>
      </form>
      <div className="glass card-pad" style={{ padding: 18 }}>
        <h3 style={{ fontSize: 15, marginBottom: 6 }}>Sent before</h3>
        {d.items.length === 0 ? <p className="muted" style={{ fontSize: 13.5 }}>Nothing sent yet.</p> : d.items.map((b) => (
          <div className="nk-ledger-row" key={b.id}>
            <div className="what"><b>{b.title}</b><small>{b.message}</small><small>{b.audience_name} · by {b.sent_by_name || "admin"} · {dt(b.created_at)}</small></div>
            <div className="amt"><b>{b.sent ?? 0} / {b.count}</b><small>{b.status === "done" ? "sent" : "sending…"}</small></div>
          </div>
        ))}
      </div>
    </div>
  );
}

// A fresh code: FREE, HALF or SAVE + the percent + 4 random letters and digits (no 0/O/1/I, which are easy to misread).
function makeCode(form) {
  const v = Number(form.value) || 0;
  const head = form.kind === "percent" ? (v >= 100 ? "FREE" : `SAVE${Math.round(v) || ""}`) : `OFF${Math.round(v) || ""}`;
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const buf = new Uint32Array(4);
  window.crypto.getRandomValues(buf);
  return (head + Array.from(buf, (n) => abc[n % abc.length]).join("")).slice(0, 20);
}

function Coupons() {
  const [items, setItems] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = useCallback(async () => { try { setItems((await api.get("/admin/coupons")).data.items); } catch { setItems([]); } }, []);
  useEffect(() => { load(); }, [load]);
  const edit = (c) => { setErr(""); setForm(c ? { ...c, value: String(c.value), max_discount_rupees: c.max_discount_rupees || "", min_amount_rupees: c.min_amount_rupees || "", max_uses: c.max_uses || "", starts_on: c.starts_on || "", ends_on: c.ends_on || "", note: c.note || "" } : { ...EMPTY_COUPON }); };
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    const body = { code: form.code, kind: form.kind, value: Number(form.value), max_discount_rupees: Number(form.max_discount_rupees) || 0, min_amount_rupees: Number(form.min_amount_rupees) || 0,
      applies_to: form.applies_to, starts_on: form.starts_on || null, ends_on: form.ends_on || null, max_uses: Number(form.max_uses) || 0, per_customer: form.per_customer === "many" ? "many" : "once", active: !!form.active, note: form.note || null };
    try { if (form.id) await api.put(`/admin/coupons/${form.id}`, body); else await api.post("/admin/coupons", body); setForm(null); load(); }
    catch (e2) { setErr(errText(e2, "Could not save.")); }
    finally { setBusy(false); }
  };
  const remove = async (c) => {
    if (!window.confirm(c.used > 0 ? `“${c.code}” has been used ${c.used} times, so it will be switched off (the record stays).` : `Delete the coupon “${c.code}”?`)) return;
    try { await api.delete(`/admin/coupons/${c.id}`); load(); } catch (e2) { window.alert(errText(e2, "Could not delete.")); }
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  if (!items) return <div className="spinner" />;
  return (
    <div data-testid="sys-coupons">
      <div className="glass card-pad" style={{ padding: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
          <h2 className="nk-inline" style={{ fontSize: 17, gap: 8 }}><TicketPercent size={17} /> Promo codes (coupons)</h2>
          <button className="btn btn-primary btn-sm" onClick={() => edit(null)} data-testid="coupon-add"><Plus size={14} /> New promo code</button>
        </div>
        <p className="muted" style={{ fontSize: 13.5, marginBottom: 8 }}>A customer types the code in the “Promo code” box while paying in the app or on the website. A 100% code makes the purchase free: no payment is asked. A percent code comes off every item in the cart. A code is not added on top of the referral discount, and it does not change a distributor's commission.</p>
        {items.length === 0 ? <p className="muted" style={{ fontSize: 13.5 }} data-testid="coupons-empty">No coupon yet.</p> : items.map((c) => (
          <div className="nk-ledger-row" key={c.id} data-testid={`coupon-${c.code}`}>
            <div className="what"><b>{c.code} · {c.free ? "Free (100% off)" : c.kind === "percent" ? `${c.value}% off${c.max_discount_rupees ? ` (up to ₹${c.max_discount_rupees})` : ""}` : `₹${c.value} off`}</b>
              <small>{c.applies_to === "new" ? "New QR orders only" : c.applies_to === "renewal" ? "Renewals only" : "New orders and renewals"}{c.min_amount_rupees ? ` · plans of ₹${c.min_amount_rupees} or more` : ""}{c.starts_on || c.ends_on ? ` · ${c.starts_on || "now"} to ${c.ends_on || "no end"}` : ""}{c.note ? ` · ${c.note}` : ""}</small>
              <small>Used {c.used}{c.max_uses ? ` of ${c.max_uses}` : ""} time{c.used === 1 ? "" : "s"} · {inr(c.given_paise)} given · {c.per_customer === "many" ? "one customer can use it many times" : "once per customer"}</small></div>
            <div className="amt" style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
              <span className={`pill ${(STATE[c.state] || STATE.off)[1]}`}>{(STATE[c.state] || STATE.off)[0]}</span>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="btn btn-ghost btn-sm" style={{ padding: "5px 9px" }} onClick={() => edit(c)} aria-label={`Edit ${c.code}`} data-testid={`coupon-edit-${c.code}`}><Pencil size={13} /></button>
                <button className="btn btn-ghost btn-sm" style={{ padding: "5px 9px" }} onClick={() => remove(c)} aria-label={`Delete ${c.code}`} data-testid={`coupon-del-${c.code}`}><Trash2 size={13} /></button>
              </div>
            </div>
          </div>
        ))}
      </div>
      {form && (
        <AdminModal title={form.id ? "Change coupon" : "New coupon"} onClose={() => setForm(null)} testid="coupon-modal" width={480}>
          <form onSubmit={save}>
            <div className="field"><label>Code the customer types</label><input className="input" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} required minLength={3} maxLength={20} placeholder="DIWALI50" data-testid="coupon-code" /></div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "-4px 0 12px" }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setForm({ ...form, code: makeCode(form) })} data-testid="coupon-generate">Make a code for me</button>
              <span className="muted" style={{ fontSize: 12.5 }}>Quick:</span>
              {[[100, "Free"], [50, "50% off"], [20, "20% off"], [10, "10% off"]].map(([v, label]) => (
                <button type="button" key={v} className={`btn btn-sm ${form.kind === "percent" && Number(form.value) === v ? "btn-primary" : "btn-ghost"}`} onClick={() => setForm({ ...form, kind: "percent", value: String(v), max_discount_rupees: "" })} data-testid={`coupon-quick-${v}`}>{label}</button>
              ))}
            </div>
            <div className="nk-seg2" style={{ marginBottom: 12 }}>
              <div className="field" style={{ marginBottom: 0 }}><label>Type</label><select className="input" value={form.kind} onChange={set("kind")} data-testid="coupon-kind"><option value="percent">Percent off</option><option value="flat">Rupees off</option></select></div>
              <div className="field" style={{ marginBottom: 0 }}><label>{form.kind === "percent" ? "Percent (1 to 100; 100 = free)" : "Rupees off"}</label><input className="input" type="number" min={1} max={form.kind === "percent" ? 100 : 100000} step="0.01" value={form.value} onChange={set("value")} required data-testid="coupon-value" /></div>
            </div>
            <div className="nk-seg2" style={{ marginBottom: 12 }}>
              {form.kind === "percent" && <div className="field" style={{ marginBottom: 0 }}><label>Most it can take off (₹), empty = no limit</label><input className="input" type="number" min={0} value={form.max_discount_rupees} onChange={set("max_discount_rupees")} data-testid="coupon-max-disc" /></div>}
              <div className="field" style={{ marginBottom: 0 }}><label>Only for plans of (₹) or more</label><input className="input" type="number" min={0} value={form.min_amount_rupees} onChange={set("min_amount_rupees")} data-testid="coupon-min" /></div>
            </div>
            <div className="field"><label>Works on</label><select className="input" value={form.applies_to} onChange={set("applies_to")} data-testid="coupon-applies"><option value="all">New QR orders and renewals</option><option value="new">New QR orders only</option><option value="renewal">Renewals only</option></select></div>
            <div className="nk-seg2" style={{ marginBottom: 12 }}>
              <div className="field" style={{ marginBottom: 0 }}><label>First day (optional)</label><input className="input" type="date" value={form.starts_on} onChange={set("starts_on")} data-testid="coupon-start" /></div>
              <div className="field" style={{ marginBottom: 0 }}><label>Last day (optional)</label><input className="input" type="date" value={form.ends_on} onChange={set("ends_on")} data-testid="coupon-end" /></div>
            </div>
            <div className="nk-seg2" style={{ marginBottom: 12 }}>
              <div className="field" style={{ marginBottom: 0 }}><label>How many times in all, empty = no limit</label><input className="input" type="number" min={0} value={form.max_uses} onChange={set("max_uses")} data-testid="coupon-uses" /></div>
              <div className="field" style={{ marginBottom: 0 }}><label>One customer can use it</label><select className="input" value={form.per_customer || "once"} onChange={set("per_customer")} data-testid="coupon-per-customer"><option value="once">Once</option><option value="many">Any number of times (for testing or a demo)</option></select></div>
            </div>
            {form.kind === "percent" && Number(form.value) === 100 && !Number(form.max_discount_rupees) && <p style={{ fontSize: 13, marginBottom: 12, padding: "10px 12px", borderRadius: 12, background: "rgba(245,165,36,.12)", border: "1px solid rgba(245,165,36,.45)" }} data-testid="coupon-free-note">Anyone who has this code gets the plan free, with no payment. Share it only with the people you mean, and set a last day or a number of uses.</p>}
            <div className="field"><label>Note for you (optional)</label><input className="input" value={form.note} onChange={set("note")} maxLength={120} placeholder="Diwali offer on Instagram" /></div>
            <label className="nk-inline" style={{ gap: 8, marginBottom: 12, cursor: "pointer" }}><input type="checkbox" checked={!!form.active} onChange={set("active")} data-testid="coupon-active" /> Switched on</label>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="coupon-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="coupon-save">{busy ? "Saving…" : "Save coupon"}</button>
          </form>
        </AdminModal>
      )}
    </div>
  );
}

export default function AdminSystem() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t[0] === params.get("tab")) ? params.get("tab") : "health";
  return (
    <div className="page" data-testid="admin-system-page">
      <div className="container-nk" style={{ maxWidth: 860 }}>
        <h1 className="nk-title" style={{ marginBottom: 6 }}><Activity size={26} /> <span>System and <span className="neon">tools</span></span></h1>
        <p className="muted" style={{ marginBottom: 14 }}>Check that everything is working, put a notice in the app, message your users, make promo codes and change the banners on the Home screen.</p>
        <div className="admin-seg" style={{ marginBottom: 16, display: "inline-flex", flexWrap: "wrap" }}>
          {TABS.map(([k, label]) => <button key={k} type="button" className={tab === k ? "on" : ""} onClick={() => setParams({ tab: k })} data-testid={`sys-tab-${k}`}>{label}</button>)}
        </div>
        {tab === "health" && <Health />}
        {tab === "app" && <AppNotices />}
        {tab === "message" && <Broadcast />}
        {tab === "coupons" && <Coupons />}
        {tab === "banners" && <AdminBanners />}
      </div>
    </div>
  );
}
