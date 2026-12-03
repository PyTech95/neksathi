// Home banners (Super Admin): the pictures that slide on the app's Home
// screen, under "Buy a QR" and "Activate my QR". Add a picture, say where a tap
// goes, put them in order, switch one off, give it first and last days.
import { useCallback, useEffect, useRef, useState } from "react";
import api, { API } from "@/lib/api";
import { errText } from "@/lib/money";
import { fileToDataURL } from "@/lib/cardMedia";
import AdminModal from "@/components/AdminModal";
import { Images, ImagePlus, Plus, Trash2, Pencil, ArrowUp, ArrowDown } from "lucide-react";

const STATE = { live: ["Live", "pill-ok"], off: ["Switched off", "pill-muted"], not_started: ["Not started", "pill-info"], ended: ["Ended", "pill-muted"] };
// Pages of the app a banner can open.
const PLACES = [
  ["", "Nothing: it is only a picture"], ["/shop", "Buy a QR (the shop)"], ["/activate", "Activate a sticker"], ["/my-plans", "My plans"],
  ["/referral", "Refer and earn"], ["/safety", "Safety"], ["/family", "Family"], ["/safe-zones", "Safe zones"],
  ["/theft-protection", "Theft protection"], ["/helplines", "Helplines"],
];
const EMPTY = { title: "", image: "", link: "", custom: "", starts_on: "", ends_on: "", active: true };
const placeName = (link) => (PLACES.find(([v]) => v === (link || "")) || [null, link])[1];
const kb = (n) => `${Math.max(1, Math.round((n || 0) / 1024))} KB`;

// Width and height of a picture given as a data URI.
const sizeOf = (src) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
  img.onerror = () => resolve(null);
  img.src = src;
});

export default function AdminBanners() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const fileRef = useRef(null);
  const load = useCallback(async () => {
    try { setData((await api.get("/admin/home-banners")).data); }
    catch (e) { setData({ items: [], builtin: true, max: 12, failed: errText(e, "Could not load the banners.") }); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const edit = (b) => {
    setErr("");
    if (!b) { setForm({ ...EMPTY }); return; }
    const known = PLACES.some(([v]) => v === (b.link || ""));
    setForm({ id: b.id, title: b.title, image: "", shown: `${API}${b.image}`, w: b.w, h: b.h, bytes: b.bytes,
      link: known ? b.link || "" : "custom", custom: known ? "" : b.link || "", starts_on: b.starts_on || "", ends_on: b.ends_on || "", active: !!b.active });
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErr("");
    try {
      const image = await fileToDataURL(file, { maxDim: 1280, quality: 0.82 });
      const size = await sizeOf(image);
      if (!size) throw new Error("bad");
      setForm((f) => ({ ...f, image, shown: image, w: size.w, h: size.h, bytes: Math.round((image.length - image.indexOf(",") - 1) * 0.75) }));
    } catch (e2) { setErr("This file could not be opened as a picture. Choose a JPEG or PNG picture."); }
  };

  const save = async (e) => {
    e.preventDefault();
    if (!form.id && !form.image) { setErr("Choose the picture for this banner."); return; }
    setBusy(true); setErr("");
    const body = { title: form.title, link: form.link === "custom" ? form.custom : form.link, starts_on: form.starts_on || null, ends_on: form.ends_on || null, active: !!form.active };
    if (form.image) body.image = form.image;
    try {
      if (form.id) await api.put(`/admin/home-banners/${form.id}`, body); else await api.post("/admin/home-banners", body);
      setForm(null); await load();
    } catch (e2) { setErr(errText(e2, "Could not save.")); }
    finally { setBusy(false); }
  };

  const remove = async (b) => {
    if (!window.confirm(`Delete the banner “${b.title}”? Customers will stop seeing it.`)) return;
    try { await api.delete(`/admin/home-banners/${b.id}`); load(); } catch (e2) { window.alert(errText(e2, "Could not delete.")); }
  };

  const move = async (i, by) => {
    const ids = data.items.map((b) => b.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try { const r = await api.post("/admin/home-banners/order", { ids }); setData((d) => ({ ...d, items: r.data.items })); }
    catch (e2) { window.alert(errText(e2, "Could not change the order.")); }
  };

  const setBuiltin = async (on) => {
    setData((d) => ({ ...d, builtin: on })); setNote("");
    try { await api.put("/admin/home-banners/settings", { builtin: on }); setNote("Saved."); }
    catch (e2) { setData((d) => ({ ...d, builtin: !on })); setNote(errText(e2, "Could not save.")); }
  };

  if (!data) return <div className="spinner" />;
  const items = data.items || [];
  const live = items.filter((b) => b.state === "live").length;
  const full = items.length >= (data.max || 12);
  const odd = form && form.w && form.h && (form.w / form.h < 1.5 || form.w / form.h > 2.1);

  return (
    <div data-testid="sys-banners">
      <div className="glass card-pad" style={{ padding: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
          <h2 className="nk-inline" style={{ fontSize: 17, gap: 8 }}><Images size={17} /> Home banners</h2>
          <button className="btn btn-primary btn-sm" onClick={() => edit(null)} disabled={full} data-testid="banner-add"><Plus size={14} /> New banner</button>
        </div>
        <p className="muted" style={{ fontSize: 13.5, marginBottom: 10 }}>These pictures slide on the Home screen of the app, under “Buy a QR” and “Activate my QR”. The first one in this list is shown first. A change here is seen the next time a customer opens the app.{full ? ` You have ${items.length} banners, which is the most you can keep. Delete one to add another.` : ""}</p>
        {data.failed && <p style={{ color: "var(--danger)", fontSize: 13.5, marginBottom: 10 }} data-testid="banners-failed">{data.failed}</p>}
        {items.length === 0 ? <p className="muted" style={{ fontSize: 13.5 }} data-testid="banners-empty">No banner yet. The app shows its own four slides.</p> : items.map((b, i) => (
          <div className="nk-ledger-row" key={b.id} style={{ flexWrap: "wrap", alignItems: "center" }} data-testid={`banner-row-${i}`}>
            <div className="what" style={{ display: "flex", gap: 12, alignItems: "center", flex: "1 1 240px" }}>
              <img src={`${API}${b.image}`} alt="" width={96} height={54} style={{ width: 96, height: 54, objectFit: "cover", borderRadius: 10, flex: "0 0 auto", background: "rgba(127,127,127,.15)" }} />
              <div style={{ minWidth: 0 }}>
                <b>{b.title}</b>
                <small>When tapped: {b.link ? placeName(b.link) : "nothing"}</small>
                <small>{b.starts_on || b.ends_on ? `${b.starts_on || "now"} to ${b.ends_on || "no end"} · ` : ""}{b.w} × {b.h} pixels</small>
              </div>
            </div>
            <div className="amt" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end", marginLeft: "auto" }}>
              <span className={`pill ${(STATE[b.state] || STATE.off)[1]}`} data-testid={`banner-state-${i}`}>{(STATE[b.state] || STATE.off)[0]}</span>
              <button className="btn btn-ghost btn-sm" style={{ padding: "5px 9px" }} onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move “${b.title}” up`} data-testid={`banner-up-${i}`}><ArrowUp size={13} /></button>
              <button className="btn btn-ghost btn-sm" style={{ padding: "5px 9px" }} onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label={`Move “${b.title}” down`} data-testid={`banner-down-${i}`}><ArrowDown size={13} /></button>
              <button className="btn btn-ghost btn-sm" style={{ padding: "5px 9px" }} onClick={() => edit(b)} aria-label={`Change “${b.title}”`} data-testid={`banner-edit-${i}`}><Pencil size={13} /></button>
              <button className="btn btn-ghost btn-sm" style={{ padding: "5px 9px" }} onClick={() => remove(b)} aria-label={`Delete “${b.title}”`} data-testid={`banner-del-${i}`}><Trash2 size={13} /></button>
            </div>
          </div>
        ))}
      </div>

      <div className="glass card-pad" style={{ padding: 18, marginTop: 14 }}>
        <label className="nk-inline" style={{ gap: 10, cursor: "pointer", alignItems: "flex-start" }}>
          <input type="checkbox" checked={!!data.builtin} onChange={(e) => setBuiltin(e.target.checked)} style={{ marginTop: 3 }} data-testid="banner-builtin" />
          <span><b>After my banners, also show the app's own slides</b><br /><span className="muted" style={{ fontSize: 13 }}>The app's own slides are: the QR price, the safety pack, “Activate a sticker” and “Refer and earn”. When none of your banners is live, the app always shows its own slides, so the Home screen is never empty.</span></span>
        </label>
        <p className="muted" style={{ fontSize: 13, marginTop: 10 }} data-testid="banner-summary">Now on the Home screen: {live === 0 ? "the app's own slides only" : `${live} banner${live === 1 ? "" : "s"} of yours${data.builtin ? ", then the app's own slides" : ""}`}.{note ? ` ${note}` : ""}</p>
      </div>

      {form && (
        <AdminModal title={form.id ? "Change banner" : "New banner"} onClose={() => setForm(null)} testid="banner-modal" width={500}>
          <form onSubmit={save}>
            <div style={{ aspectRatio: "16 / 9", width: "100%", borderRadius: 16, overflow: "hidden", background: "rgba(127,127,127,.14)", border: "1px dashed var(--panel-brd)", display: "grid", placeItems: "center", marginBottom: 10 }} data-testid="banner-preview">
              {form.shown
                ? <img src={form.shown} alt="How the banner will look" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                : <span className="muted" style={{ fontSize: 13.5, textAlign: "center", padding: 16 }}>No picture chosen yet.<br />This box is the shape of the banner on a phone.</span>}
            </div>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={pick} style={{ display: "none" }} data-testid="banner-file" />
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()} data-testid="banner-file-btn"><ImagePlus size={14} /> {form.shown ? "Choose another picture" : "Choose picture"}</button>
              {form.w ? <span className="muted" style={{ fontSize: 12.5 }} data-testid="banner-size">{form.w} × {form.h} pixels · {kb(form.bytes)}</span> : null}
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginBottom: 12, lineHeight: 1.45 }}>Best size: 1280 × 720 pixels (a wide picture, 16:9). JPEG or PNG. Keep the words away from the edges: on some phones a little of each side is cut off.</p>
            {odd && <p style={{ fontSize: 13, marginBottom: 12, padding: "10px 12px", borderRadius: 12, background: "rgba(245,165,36,.12)", border: "1px solid rgba(245,165,36,.45)" }} data-testid="banner-shape-note">This picture is {form.w} × {form.h}. The banner is shown 16:9, so part of the picture will be cut off, as in the box above. A 1280 × 720 picture fits exactly.</p>}
            <div className="field"><label>What the banner says (read aloud to people who cannot see the picture)</label><input className="input" value={form.title} onChange={set("title")} required minLength={2} maxLength={80} placeholder="Diwali offer: 20% off every QR sticker" data-testid="banner-title" /></div>
            <div className="field"><label>When a customer taps it, open</label>
              <select className="input" value={form.link} onChange={set("link")} data-testid="banner-link">
                {PLACES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                <option value="custom">A link I type</option>
              </select>
            </div>
            {form.link === "custom" && <div className="field"><label>Link (a web address that starts with https://, or a page of the app like /shop?add=car)</label><input className="input" value={form.custom} onChange={set("custom")} required maxLength={300} placeholder="https://" inputMode="url" autoCapitalize="none" data-testid="banner-custom" /></div>}
            <div className="nk-seg2" style={{ marginBottom: 12 }}>
              <div className="field" style={{ marginBottom: 0 }}><label>First day (optional)</label><input className="input" type="date" value={form.starts_on} onChange={set("starts_on")} data-testid="banner-start" /></div>
              <div className="field" style={{ marginBottom: 0 }}><label>Last day (optional)</label><input className="input" type="date" value={form.ends_on} onChange={set("ends_on")} data-testid="banner-end" /></div>
            </div>
            <label className="nk-inline" style={{ gap: 8, marginBottom: 12, cursor: "pointer" }}><input type="checkbox" checked={!!form.active} onChange={set("active")} data-testid="banner-active" /> Switched on</label>
            {err && <p role="alert" style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="banner-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="banner-save">{busy ? "Saving…" : "Save banner"}</button>
          </form>
        </AdminModal>
      )}
    </div>
  );
}
