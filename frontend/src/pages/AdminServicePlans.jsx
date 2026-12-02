// Admin → Safety services: plans that sell the app's safety services on their
// own (no sticker). Tick one service for a single plan, or several for a bundle.
// Customers see these on "Buy a QR" under "Safety services" and in the app
// wherever a locked service is opened. Recent sales sit below, with refund.
import { useCallback, useEffect, useState } from "react";
import PlanTabs from "@/components/PlanTabs";
import { ShieldCheck, Plus, Pencil, Trash2, Star, RotateCcw, Loader2 } from "lucide-react";
import api from "@/lib/api";
import AdminModal from "@/components/AdminModal";
import FeaturePicker from "@/components/FeaturePicker";
import ServiceTicks, { SERVICE_LABELS, servicesText } from "@/components/ServiceTicks";

const rupee = (paise) => `₹${((paise || 0) / 100).toLocaleString("en-IN")}`;
const empty = { name: "", description: "", price_rupees: "", validity_days: 365, services: [], features: [], active: true, popular: false, sort: 0 };
const when = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

export default function AdminServicePlans() {
  const [plans, setPlans] = useState(null);
  const [lines, setLines] = useState({});
  const [sales, setSales] = useState([]);
  const [form, setForm] = useState(null);      // null = closed
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [refunding, setRefunding] = useState("");

  const load = useCallback(async () => {
    const [p, s] = await Promise.all([
      api.get("/admin/service-plans").then((r) => r.data).catch(() => ({ items: [], services: {} })),
      api.get("/admin/service-orders", { params: { limit: 50 } }).then((r) => r.data.items || []).catch(() => []),
    ]);
    setPlans(p.items || []); setLines(p.services || {}); setSales(s);
  }, []);
  useEffect(() => { load(); }, [load]);

  const openCreate = (services = []) => {
    setEditing(null); setErr("");
    const one = services.length === 1 ? SERVICE_LABELS.find(([k]) => k === services[0]) : null;
    setForm({ ...empty, services, name: one ? one[1] : "" });
  };
  const openEdit = (p) => {
    setEditing(p); setErr("");
    setForm({
      name: p.name || "", description: p.description || "", price_rupees: String((p.price_cents || 0) / 100),
      validity_days: p.validity_days || 365, services: [...(p.services || [])], features: [...(p.features || [])],
      active: p.active !== false, popular: !!p.popular, sort: p.sort || 0,
    });
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault();
    if (!form.services.length) { setErr("Tick at least one safety service."); return; }
    setBusy(true); setErr("");
    const payload = {
      name: form.name.trim(), description: form.description.trim() || null,
      services: form.services, price_cents: Math.round(Number(form.price_rupees || 0) * 100),
      validity_days: Number(form.validity_days) || 365, features: form.features,
      active: form.active, popular: form.popular, sort: Number(form.sort) || 0,
    };
    try {
      if (editing) await api.put(`/admin/service-plans/${editing.id}`, payload);
      else await api.post("/admin/service-plans", payload);
      setForm(null); setNote(editing ? "Plan saved." : "Plan added. Customers can buy it now."); load();
    } catch (e2) {
      const d = e2?.response?.data?.detail;
      setErr(typeof d === "string" ? d : "Could not save the plan. Check the name, price and days.");
    } finally { setBusy(false); }
  };

  const remove = async (p) => {
    if (!window.confirm(`Delete "${p.name}"? If anyone bought it, it is only switched off and their days continue.`)) return;
    const r = await api.delete(`/admin/service-plans/${p.id}`).catch(() => null);
    setNote(r?.data?.switched_off ? `"${p.name}" was bought before, so it is switched off (not deleted).` : `"${p.name}" deleted.`);
    load();
  };
  const toggle = async (p) => {
    await api.put(`/admin/service-plans/${p.id}`, {
      name: p.name, description: p.description, services: p.services, price_cents: p.price_cents,
      validity_days: p.validity_days, features: p.features, popular: p.popular, sort: p.sort, active: !p.active,
    }).catch(() => null);
    load();
  };
  const refund = async (o) => {
    if (!window.confirm(`Mark ${rupee(o.amount_paise)} from ${o.customer || "this customer"} as refunded? The days of "${o.plan_name}" are taken back. Return the money from the payment gateway yourself.`)) return;
    setRefunding(o.id);
    await api.post(`/admin/service-orders/${o.id}/refund`).catch(() => null);
    setRefunding(""); load();
  };

  // Which services have no plan on sale (customers can't buy them on their own).
  const onSale = new Set((plans || []).filter((p) => p.active).flatMap((p) => p.services || []));
  const missing = SERVICE_LABELS.filter(([k]) => !onSale.has(k));
  const lineOf = (k) => lines?.[k]?.line;

  return (
    <div className="page" data-testid="admin-service-plans-page">
      <div className="container-nk">
        <PlanTabs active="service" />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: 32 }}><ShieldCheck size={26} style={{ verticalAlign: "-4px" }} /> Safety <span className="neon">services</span></h1>
            <p className="muted">Sell the app's safety services without a sticker. Tick one service for a single plan, or several for a bundle. Vehicle and tag plans can unlock services too (tick them on those plans). Basic SOS is always free.</p>
          </div>
          <button className="btn btn-primary" onClick={() => openCreate()} data-testid="add-service-plan-btn"><Plus size={18} /> New plan</button>
        </div>

        {note && <div className="glass card-pad" style={{ marginBottom: 14, fontWeight: 700 }} role="status" data-testid="svcplan-note">{note}</div>}

        <div className="glass card-pad" style={{ marginBottom: 18 }} data-testid="svcplan-services">
          <h2 style={{ fontSize: 17, marginBottom: 8 }}>The five services</h2>
          <div className="grid grid-2" style={{ gap: 10 }}>
            {SERVICE_LABELS.map(([k, name]) => (
              <div key={k} style={{ display: "flex", gap: 10, alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap" }}>
                <div style={{ minWidth: 0, flex: "1 1 180px" }}>
                  <b style={{ fontSize: 14 }}>{name}</b>
                  {lineOf(k) && <div className="muted" style={{ fontSize: 12.5 }}>{lineOf(k)}</div>}
                </div>
                {onSale.has(k)
                  ? <span className="chip" style={{ color: "#16a34a" }}>On sale</span>
                  : <button className="btn btn-ghost btn-sm" onClick={() => openCreate([k])} data-testid={`svcplan-quick-${k}`}><Plus size={13} /> Sell alone</button>}
              </div>
            ))}
          </div>
          {plans && missing.length > 0 && (
            <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>
              No plan on sale for: {missing.map(([, n]) => n).join(", ")}. Customers who have no vehicle or tag plan with these services see "Ask us" instead of a buy button.
            </p>
          )}
        </div>

        {plans === null && <p className="muted"><Loader2 size={16} className="spin" /> Loading…</p>}
        {plans && !plans.length && (
          <div className="glass card-pad" style={{ textAlign: "center" }} data-testid="svcplan-empty">
            <b>No service plan yet.</b>
            <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>Add one, for example "Phone theft protection · ₹99 a year", or a bundle with all five services.</p>
          </div>
        )}

        {plans && plans.length > 0 && (
          <div className="grid grid-3" style={{ marginBottom: 26 }}>
            {plans.map((p) => (
              <div key={p.id} className="glass card-pad" data-testid={`svcplan-card-${p.id}`} style={{ opacity: p.active ? 1 : 0.6, borderColor: p.popular ? "rgba(233,37,70,.5)" : undefined }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span className="chip">{(p.services || []).length > 1 ? `Bundle · ${p.services.length} services` : "Single service"}</span>
                  {p.active ? <span style={{ color: "#e92546", fontSize: 12, fontWeight: 700 }}>On sale</span> : <span style={{ color: "#f5a524", fontSize: 12, fontWeight: 700 }}>Switched off</span>}
                </div>
                {p.popular && <span className="chip" style={{ marginTop: 10, color: "#e92546" }}><Star size={12} /> Most popular</span>}
                <h3 style={{ fontSize: 20, margin: "12px 0 4px" }}>{p.name}</h3>
                <div className="stat-num neon" style={{ fontSize: 28 }}>{rupee(p.price_cents)}<span className="muted" style={{ fontSize: 14 }}> · {p.validity_days} days</span></div>
                {p.description && <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>{p.description}</p>}
                <p style={{ fontSize: 13, marginTop: 8 }}><b>Includes:</b> {servicesText(p.services)}</p>
                {(p.features || []).length > 0 && (
                  <ul className="muted" style={{ fontSize: 13, margin: "8px 0 0", paddingLeft: 18 }}>
                    {p.features.map((f, i) => <li key={i}>{f}</li>)}
                  </ul>
                )}
                <p className="muted" style={{ fontSize: 12.5, margin: "10px 0 12px" }} data-testid={`svcplan-sold-${p.id}`}>Sold: {p.sold || 0}</p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn btn-ghost btn-sm" onClick={() => openEdit(p)} data-testid={`svcplan-edit-${p.id}`}><Pencil size={14} /> Edit</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => toggle(p)} data-testid={`svcplan-toggle-${p.id}`}>{p.active ? "Switch off" : "Put on sale"}</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => remove(p)} data-testid={`svcplan-delete-${p.id}`}><Trash2 size={14} color="#ff3b5c" /> Delete</button>
                </div>
              </div>
            ))}
          </div>
        )}

        <h2 style={{ fontSize: 20, marginBottom: 10 }}>Recent purchases</h2>
        {!sales.length && <p className="muted" style={{ fontSize: 13 }} data-testid="svcplan-nosales">No service has been bought yet.</p>}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {sales.map((o) => (
            <div key={o.id} className="glass card-pad" style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", padding: 14 }} data-testid={`svcsale-${o.id}`}>
              <div style={{ minWidth: 0, flex: "1 1 220px" }}>
                <b>{o.plan_name}</b> · {rupee(o.amount_paise)}
                <div className="muted" style={{ fontSize: 12.5 }}>{o.customer || "Customer"}{o.phone ? ` · ${o.phone}` : ""} · {when(o.paid_at)}</div>
                <div className="muted" style={{ fontSize: 12 }}>{servicesText(o.services)}</div>
              </div>
              {o.refunded
                ? <span className="chip" style={{ color: "#f5a524" }}>Refunded</span>
                : <button className="btn btn-ghost btn-sm" disabled={refunding === o.id} onClick={() => refund(o)} data-testid={`svcsale-refund-${o.id}`}>
                    {refunding === o.id ? <Loader2 size={14} className="spin" /> : <RotateCcw size={14} />} Refund
                  </button>}
            </div>
          ))}
        </div>
      </div>

      {form && (
        <AdminModal title={editing ? "Edit service plan" : "New service plan"} sub="Tick one service for a single plan, or more for a bundle." onClose={() => !busy && setForm(null)} testid="svcplan-modal">
          <form onSubmit={save}>
            <ServiceTicks testid="svcplan-services-pick" label="Services in this plan" value={form.services}
              hint="The buyer can use the ticked services until the plan ends. Buying again adds days after the current end."
              onChange={(services) => setForm({ ...form, services })} />
            <div className="field"><label>Name customers see</label><input className="input" value={form.name} onChange={set("name")} required maxLength={80} placeholder="e.g. Family safety pack" data-testid="svcplan-name" /></div>
            <div className="field"><label>Short line (optional)</label><input className="input" value={form.description} onChange={set("description")} maxLength={280} placeholder="e.g. Live location, safe zones and SOS plus" data-testid="svcplan-description" /></div>
            <div className="grid grid-2" style={{ gap: 10 }}>
              <div className="field"><label>Price (₹)</label><input className="input" type="number" min="0" step="1" value={form.price_rupees} onChange={set("price_rupees")} required placeholder="99" data-testid="svcplan-price" /></div>
              <div className="field"><label>Valid for (days)</label><input className="input" type="number" min="1" max="3650" value={form.validity_days} onChange={set("validity_days")} required data-testid="svcplan-validity" /><small className="muted" style={{ fontSize: 11 }}>30 = 1 month, 365 = 1 year</small></div>
            </div>
            <FeaturePicker testid="svcplan-features" value={form.features} onChange={(features) => setForm({ ...form, features })}
              options={form.services.map((k) => lineOf(k)).filter(Boolean)} />
            <div className="field"><label>Order on the page (smaller shows first)</label><input className="input" type="number" value={form.sort} onChange={set("sort")} data-testid="svcplan-sort" /></div>
            <label style={{ display: "flex", gap: 8, alignItems: "center", margin: "6px 0" }}>
              <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} data-testid="svcplan-active" /> On sale
            </label>
            <label style={{ display: "flex", gap: 8, alignItems: "center", margin: "6px 0 14px" }}>
              <input type="checkbox" checked={form.popular} onChange={(e) => setForm({ ...form, popular: e.target.checked })} data-testid="svcplan-popular" /> Mark as most popular
            </label>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} role="alert" data-testid="svcplan-error">{err}</p>}
            <button className="btn btn-primary" style={{ width: "100%" }} disabled={busy} data-testid="svcplan-save">
              {busy ? <Loader2 size={16} className="spin" /> : null} {editing ? "Save plan" : "Add plan"}
            </button>
          </form>
        </AdminModal>
      )}
    </div>
  );
}
