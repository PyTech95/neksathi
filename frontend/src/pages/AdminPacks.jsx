// Admin → Packs: put several plans together and sell them at one price, for
// example "Family pack: Car QR + Key tag + Family safety pack". A pack shows on
// the website and on "Buy a QR" in the app; the customer adds it in one tap and
// pays the pack price. Only plans that are on sale can go in a pack.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Gift, Plus, Pencil, Trash2, Star, Loader2, X, Minus, ChevronDown } from "lucide-react";
import api from "@/lib/api";
import AdminModal from "@/components/AdminModal";
import PlanTabs from "@/components/PlanTabs";
import { plansFor } from "@/lib/planFeatures";

const rupee = (paise) => `₹${((paise || 0) / 100).toLocaleString("en-IN")}`;
const VEHICLES = [["car", "Car QR"], ["bike", "Bike QR"], ["commercial", "Truck or taxi QR"], ["tractor", "Tractor QR"]];
const TAGS = [["phone", "Phone tag"], ["laptop", "Laptop tag"], ["kid", "Child tag"], ["patient", "Patient tag"], ["person", "Person tag"],
  ["pet", "Pet tag"], ["bag", "Bag tag"], ["luggage", "Luggage tag"], ["keys", "Key tag"], ["door", "Smart doorbell"], ["staff", "Staff ID"]];
const empty = { name: "", description: "", price_rupees: "", items: [], active: true, popular: false, sort: 0 };
const itemText = (it) => `${it.qty > 1 ? `${it.qty} × ` : ""}${it.product}${it.kind !== "service" && it.plan_name ? ` (${it.plan_name})` : ""}`;

export default function AdminPacks() {
  const [packs, setPacks] = useState(null);
  const [cat, setCat] = useState({ vehicle: [], tag: [], service: [] });
  const [form, setForm] = useState(null);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [pickOpen, setPickOpen] = useState(false);   // the "Add items" list is open
  const [picked, setPicked] = useState([]);          // items ticked in that list

  const load = useCallback(async () => {
    const r = await api.get("/admin/packs").then((x) => x.data?.items || []).catch(() => []);
    setPacks(r);
  }, []);
  useEffect(() => {
    load();
    Promise.all([
      api.get("/plans").then((r) => (Array.isArray(r.data) ? r.data.filter((p) => p.active !== false) : [])).catch(() => []),
      api.get("/tag-plans").then((r) => (r.data?.items || []).filter((p) => p.active !== false)).catch(() => []),
      api.get("/service-plans").then((r) => r.data?.items || []).catch(() => []),
    ]).then(([vehicle, tag, service]) => setCat({ vehicle, tag, service }));
  }, [load]);

  // Everything that can go in a pack: each with the plans on sale for it.
  const products = useMemo(() => [
    ...VEHICLES.map(([type, label]) => ({ value: `vehicle:${type}`, kind: "vehicle", type, label, group: "Vehicle QR", plans: plansFor(cat.vehicle, type) })),
    ...TAGS.map(([type, label]) => ({ value: `tag:${type}`, kind: "tag", type, label, group: "Tag QR", plans: cat.tag.filter((p) => p.tag_type === type) })),
    ...cat.service.map((p) => ({ value: `service:${p.id}`, kind: "service", type: null, label: p.name, group: "Safety services (no sticker)", plans: [p] })),
  ].filter((p) => p.plans.length), [cat]);
  const productOf = (it) => products.find((p) => p.value === (it.kind === "service" ? `service:${it.plan_id}` : `${it.kind}:${it.type}`));
  const planOf = (it) => productOf(it)?.plans.find((p) => p.id === it.plan_id);

  const closePick = () => { setPickOpen(false); setPicked([]); };
  const openCreate = () => { setEditing(null); setErr(""); closePick(); setForm({ ...empty, items: [] }); };
  const openEdit = (p) => {
    setEditing(p); setErr(""); closePick();
    setForm({ name: p.name || "", description: p.description || "", price_rupees: String((p.price_cents || 0) / 100),
      items: p.items.map((it) => ({ kind: it.kind, type: it.type, plan_id: it.plan_id, qty: it.qty })),
      active: p.active !== false, popular: !!p.popular, sort: p.sort || 0 });
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setItem = (i, patch) => setForm((f) => ({ ...f, items: f.items.map((it, n) => (n === i ? { ...it, ...patch } : it)) }));
  // Add every ticked item in one go, each with its most popular (or first) plan.
  const addPicked = () => {
    const rows = products.filter((p) => picked.includes(p.value)).map((p) => {      // in the order of the list
      const plan = p.plans.find((x) => x.popular) || p.plans[0];
      return { kind: p.kind, type: p.type, plan_id: plan.id, qty: 1 };
    });
    if (rows.length) setForm((f) => ({ ...f, items: [...f.items, ...rows] }));
    closePick();
  };
  const togglePick = (value) => setPicked((l) => (l.includes(value) ? l.filter((v) => v !== value) : [...l, value]));
  const itemsTotal = form ? form.items.reduce((s, it) => s + (planOf(it)?.price_cents || 0) * it.qty, 0) : 0;
  const packPrice = form ? Math.round(Number(form.price_rupees || 0) * 100) : 0;
  const saving = Math.max(0, itemsTotal - packPrice);

  const save = async (e) => {
    e.preventDefault();
    if (!form.items.length) { setErr("Add at least one item to the pack."); return; }
    if (form.items.some((it) => !planOf(it))) { setErr("A plan in this pack is no longer on sale. Remove that item or choose another plan."); return; }
    setBusy(true); setErr("");
    const payload = { name: form.name.trim(), description: form.description.trim() || null, items: form.items,
      price_cents: packPrice, active: form.active, popular: form.popular, sort: Number(form.sort) || 0 };
    try {
      if (editing) await api.put(`/admin/packs/${editing.id}`, payload);
      else await api.post("/admin/packs", payload);
      setForm(null); setNote(editing ? "Pack saved." : "Pack added. It now shows on the website and in the app."); load();
    } catch (e2) {
      const d = e2?.response?.data?.detail;
      setErr(typeof d === "string" ? d : "Could not save the pack. Check the name, items and price.");
    } finally { setBusy(false); }
  };
  const remove = async (p) => {
    if (!window.confirm(`Delete "${p.name}"? If anyone bought it, it is only switched off.`)) return;
    const r = await api.delete(`/admin/packs/${p.id}`).catch(() => null);
    setNote(r?.data?.switched_off ? `"${p.name}" was bought before, so it is switched off (not deleted).` : `"${p.name}" deleted.`);
    load();
  };
  const toggle = async (p) => {
    await api.put(`/admin/packs/${p.id}`, { name: p.name, description: p.description, price_cents: p.price_cents, popular: p.popular, sort: p.sort, active: !p.active,
      items: p.items.map((it) => ({ kind: it.kind, type: it.type, plan_id: it.plan_id, qty: it.qty })) }).catch(() => null);
    load();
  };
  const groups = [...new Set(products.map((p) => p.group))];

  return (
    <div className="page" data-testid="admin-packs-page">
      <div className="container-nk">
        <PlanTabs active="pack" />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: 32 }}><Gift size={26} style={{ verticalAlign: "-4px" }} /> <span className="neon">Packs</span></h1>
            <p className="muted">Put several plans together at one lower price, for example a car QR, a key tag and a safety service. A pack shows on the website and on "Buy a QR" in the app.</p>
          </div>
          <button className="btn btn-primary" onClick={openCreate} data-testid="add-pack-btn"><Plus size={18} /> Create a pack</button>
        </div>

        {note && <div className="glass card-pad" style={{ marginBottom: 14, fontWeight: 700 }} role="status" data-testid="pack-note">{note}</div>}
        {packs === null && <p className="muted"><Loader2 size={16} className="spin" /> Loading…</p>}
        {packs && !packs.length && (
          <div className="glass card-pad" style={{ textAlign: "center" }} data-testid="packs-empty">
            <b>No pack yet.</b>
            <p className="muted" style={{ fontSize: 13, margin: "6px 0 14px" }}>Tap "Create a pack", choose the items, and set one price for all of them.</p>
            <button className="btn btn-primary" onClick={openCreate}><Plus size={16} /> Create a pack</button>
          </div>
        )}

        {packs && packs.length > 0 && (
          <div className="grid grid-3">
            {packs.map((p) => (
              <div key={p.id} className="glass card-pad" data-testid={`pack-card-${p.id}`} style={{ opacity: p.active ? 1 : 0.6, borderColor: p.popular ? "rgba(233,37,70,.5)" : undefined }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span className="chip">Pack · {p.items.reduce((s, it) => s + it.qty, 0)} items</span>
                  {!p.sellable ? <span style={{ color: "#f5a524", fontSize: 12, fontWeight: 700 }}>Hidden: a plan in it is off</span>
                    : p.active ? <span style={{ color: "#e92546", fontSize: 12, fontWeight: 700 }}>On sale</span> : <span style={{ color: "#f5a524", fontSize: 12, fontWeight: 700 }}>Switched off</span>}
                </div>
                {p.popular && <span className="chip" style={{ marginTop: 10, color: "#e92546" }}><Star size={12} /> Most popular</span>}
                <h3 style={{ fontSize: 20, margin: "12px 0 4px" }}>{p.name}</h3>
                <div className="stat-num neon" style={{ fontSize: 28 }}>{rupee(p.price_cents)}
                  {p.save_cents > 0 && <span className="muted" style={{ fontSize: 14, textDecoration: "line-through", marginLeft: 8 }}>{rupee(p.total_cents)}</span>}
                </div>
                {p.save_cents > 0 && <p style={{ fontSize: 13, color: "#16a34a", fontWeight: 700, marginTop: 2 }}>Customer saves {rupee(p.save_cents)}</p>}
                {p.description && <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>{p.description}</p>}
                <ul style={{ fontSize: 13, margin: "8px 0 0", paddingLeft: 18 }}>
                  {p.items.map((it, i) => <li key={i} style={{ color: it.on_sale ? undefined : "#f5a524" }}>{itemText(it)} · {rupee(it.unit_price_cents)}{it.on_sale ? "" : " (plan is off)"}</li>)}
                </ul>
                <p className="muted" style={{ fontSize: 12.5, margin: "10px 0 12px" }} data-testid={`pack-sold-${p.id}`}>Sold: {p.sold || 0}</p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn btn-ghost btn-sm" onClick={() => openEdit(p)} data-testid={`pack-edit-${p.id}`}><Pencil size={14} /> Edit</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => toggle(p)} data-testid={`pack-toggle-${p.id}`}>{p.active ? "Switch off" : "Put on sale"}</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => remove(p)} data-testid={`pack-delete-${p.id}`}><Trash2 size={14} color="#ff3b5c" /> Delete</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {form && (
        <AdminModal title={editing ? "Edit pack" : "Create a pack"} sub="Choose the items, then set one price for all of them." onClose={() => !busy && setForm(null)} testid="pack-modal">
          <form onSubmit={save}>
            <div className="field"><label>Pack name customers see</label><input className="input" value={form.name} onChange={set("name")} required maxLength={80} placeholder="e.g. Family pack" data-testid="pack-name" /></div>
            <div className="field"><label>Short line (optional)</label><input className="input" value={form.description} onChange={set("description")} maxLength={280} placeholder="e.g. Car, keys and family safety together" data-testid="pack-description" /></div>

            <div className="field" data-testid="pack-items"><label>What is in the pack</label>
              {form.items.length === 0 && <p className="muted" style={{ fontSize: 12.5, margin: "0 0 8px" }}>Nothing yet. Tap "Add items" below and tick what goes in this pack.</p>}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {form.items.map((it, i) => {
                  const prod = productOf(it); const plan = planOf(it);
                  return (
                    <div key={i} className="glass" style={{ padding: 10, borderRadius: 12, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} data-testid={`pack-item-${i}`}>
                      <div style={{ flex: "1 1 160px", minWidth: 0 }}>
                        <b style={{ fontSize: 14 }}>{prod?.label || "Not on sale any more"}</b>
                        {prod && prod.plans.length > 1 ? (
                          <select className="input" style={{ marginTop: 6, padding: "6px 8px", fontSize: 13 }} value={it.plan_id} onChange={(e) => setItem(i, { plan_id: e.target.value })} aria-label="Plan" data-testid={`pack-item-plan-${i}`}>
                            {prod.plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {rupee(p.price_cents)}</option>)}
                          </select>
                        ) : <div className="muted" style={{ fontSize: 12.5 }}>{plan ? `${it.kind === "service" ? "No sticker" : plan.name} · ${rupee(plan.price_cents)}` : "Choose another item"}</div>}
                      </div>
                      {it.kind !== "service" && (
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }} aria-label="How many">
                          <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 8 }} disabled={it.qty <= 1} onClick={() => setItem(i, { qty: it.qty - 1 })} aria-label="One less" data-testid={`pack-item-less-${i}`}><Minus size={14} /></button>
                          <b style={{ minWidth: 18, textAlign: "center" }} data-testid={`pack-item-qty-${i}`}>{it.qty}</b>
                          <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 8 }} disabled={it.qty >= 10} onClick={() => setItem(i, { qty: it.qty + 1 })} aria-label="One more" data-testid={`pack-item-more-${i}`}><Plus size={14} /></button>
                        </div>
                      )}
                      <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 8 }} onClick={() => setForm((f) => ({ ...f, items: f.items.filter((_, n) => n !== i) }))} aria-label="Remove this item" data-testid={`pack-item-remove-${i}`}><X size={15} /></button>
                    </div>
                  );
                })}
              </div>
              {products.length > 0 && (
                <button type="button" className="btn btn-ghost" style={{ marginTop: 8, width: "100%", justifyContent: "space-between" }} onClick={() => (pickOpen ? closePick() : setPickOpen(true))} aria-expanded={pickOpen} data-testid="pack-add-item">
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Plus size={16} /> Add items</span>
                  <ChevronDown size={16} style={{ transform: pickOpen ? "rotate(180deg)" : "none", transition: "transform .15s" }} />
                </button>
              )}
              {pickOpen && (
                <div className="glass" style={{ marginTop: 8, padding: 10, borderRadius: 12 }} data-testid="pack-pick-list">
                  <p className="muted" style={{ fontSize: 12.5, margin: "0 0 6px" }}>Tick everything you want in this pack, then tap Add.</p>
                  <div style={{ maxHeight: 280, overflowY: "auto" }}>
                    {groups.map((g) => {
                      const list = products.filter((p) => p.group === g && !(p.kind === "service" && form.items.some((it) => it.kind === "service" && it.plan_id === p.plans[0].id)));
                      if (!list.length) return null;
                      return (
                        <div key={g} role="group" aria-label={g}>
                          <div style={{ fontWeight: 700, fontSize: 13, margin: "8px 0 2px" }}>{g}</div>
                          {list.map((p) => (
                            <label key={p.value} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 6px", minHeight: 38, cursor: "pointer", borderRadius: 8, background: picked.includes(p.value) ? "rgba(233,37,70,.10)" : undefined }}>
                              <input type="checkbox" style={{ width: 18, height: 18, flex: "0 0 auto", accentColor: "#e92546" }} checked={picked.includes(p.value)} onChange={() => togglePick(p.value)} data-testid={`pack-pick-${p.value}`} />
                              <span style={{ flex: 1, minWidth: 0, fontSize: 14, overflowWrap: "anywhere" }}>{p.label}</span>
                              <span className="muted" style={{ fontSize: 13, whiteSpace: "nowrap" }}>{p.plans.length > 1 ? `from ${rupee(Math.min(...p.plans.map((x) => x.price_cents)))}` : rupee(p.plans[0].price_cents)}</span>
                            </label>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    <button type="button" className="btn btn-primary btn-sm" style={{ flex: "1 1 140px" }} disabled={!picked.length} onClick={addPicked} data-testid="pack-pick-add">
                      <Plus size={14} /> {picked.length ? `Add ${picked.length} ${picked.length === 1 ? "item" : "items"}` : "Add"}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={closePick} data-testid="pack-pick-cancel">Cancel</button>
                  </div>
                </div>
              )}
              {!products.length && <small className="muted" style={{ fontSize: 12 }}>No plan is on sale yet. Make plans first (Vehicle QR plans, Tag QR plans or Safety services).</small>}
            </div>

            <div className="field"><label>Pack price (₹)</label><input className="input" type="number" min="0" step="1" value={form.price_rupees} onChange={set("price_rupees")} required placeholder={itemsTotal ? String(Math.round(itemsTotal / 100)) : "499"} data-testid="pack-price" />
              <small style={{ fontSize: 12.5, display: "block", marginTop: 6 }} data-testid="pack-sum">
                Items bought one by one: <b>{rupee(itemsTotal)}</b>{form.price_rupees !== "" && <> · Pack price: <b>{rupee(packPrice)}</b> · {saving > 0 ? <b style={{ color: "#16a34a" }}>customer saves {rupee(saving)}{itemsTotal ? ` (${Math.round((saving * 100) / itemsTotal)}%)` : ""}</b> : <b style={{ color: "#f5a524" }}>no saving for the customer</b>}</>}
              </small>
            </div>
            <div className="field"><label>Order on the page (smaller shows first)</label><input className="input" type="number" value={form.sort} onChange={set("sort")} data-testid="pack-sort" /></div>
            <label style={{ display: "flex", gap: 8, alignItems: "center", margin: "6px 0" }}>
              <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} data-testid="pack-active" /> On sale (website and app)
            </label>
            <label style={{ display: "flex", gap: 8, alignItems: "center", margin: "6px 0 14px" }}>
              <input type="checkbox" checked={form.popular} onChange={(e) => setForm({ ...form, popular: e.target.checked })} data-testid="pack-popular" /> Mark as most popular
            </label>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} role="alert" data-testid="pack-error">{err}</p>}
            <button className="btn btn-primary" style={{ width: "100%" }} disabled={busy} data-testid="pack-save">
              {busy ? <Loader2 size={16} className="spin" /> : null} {editing ? "Save pack" : "Create pack"}
            </button>
          </form>
        </AdminModal>
      )}
    </div>
  );
}
