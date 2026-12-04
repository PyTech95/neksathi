// Home banners (Super Admin): the pictures that slide on the app's Home
// screen, under "Buy a QR" and "Activate my QR". Add a picture, say where a tap
// goes, put them in order, switch one off, give it first and last days.
// A banner has one picture for phones and may have its own picture for tablets
// and for computers (each its own shape). A file over 3 MB is not taken: the
// admin compresses it and chooses it again. Up to 40 banners.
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
const EMPTY = { title: "", image: "", link: "", custom: "", starts_on: "", ends_on: "", active: true, tablet: null, desktop: null };
const MAX_FILE = 3 * 1024 * 1024;       // a picture file over 3 MB is not taken
// The picture for each kind of screen: its shape on the Home screen, the best size, how wide it is kept.
const SCREENS = [
  { key: "phone", name: "Phone", must: true, shape: "16 / 9", ratio: 16 / 9, best: "1280 × 720", minW: 600, maxDim: 1280 },
  { key: "tablet", name: "Tablet", shape: "8 / 3", ratio: 8 / 3, best: "1600 × 600", minW: 900, maxDim: 1600 },
  { key: "desktop", name: "Computer", shape: "16 / 5", ratio: 16 / 5, best: "1920 × 600", minW: 1200, maxDim: 1920 },
];
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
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
  const fileRefs = useRef({});
  const load = useCallback(async () => {
    try { setData((await api.get("/admin/home-banners")).data); }
    catch (e) { setData({ items: [], builtin: true, max: 12, failed: errText(e, "Could not load the banners.") }); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const edit = (b) => {
    setErr("");
    if (!b) { setForm({ ...EMPTY }); return; }
    const known = PLACES.some(([v]) => v === (b.link || ""));
    const extra = (x) => (x ? { image: "", shown: `${API}${x.image}`, w: x.w, h: x.h, bytes: x.bytes, had: true } : null);
    setForm({ id: b.id, title: b.title, image: "", shown: `${API}${b.image}`, w: b.w, h: b.h, bytes: b.bytes, tablet: extra(b.tablet), desktop: extra(b.desktop),
      link: known ? b.link || "" : "custom", custom: known ? "" : b.link || "", starts_on: b.starts_on || "", ends_on: b.ends_on || "", active: !!b.active });
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  // One picture is chosen for one kind of screen. A file over 3 MB is refused here (and by the server).
  // A picture wider than that screen needs is made lighter in the browser, so it opens fast on a phone.
  const pick = (scr) => async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErr("");
    if (file.size > MAX_FILE) { setErr(`${scr.name} picture: this file is ${mb(file.size)}. A picture can be 3 MB at most. Compress it and choose it again.`); return; }
    try {
      const image = await fileToDataURL(file, { maxDim: scr.maxDim, quality: 0.85 });
      const size = await sizeOf(image);
      if (!size) throw new Error("bad");
      if (size.w < scr.minW) { setErr(`${scr.name} picture: this picture is only ${size.w} pixels wide. It should be at least ${scr.minW} (best: ${scr.best}).`); return; }
      if (size.h > size.w) { setErr(`${scr.name} picture: this picture is tall. A banner is a wide picture (best: ${scr.best}).`); return; }
      const got = { image, shown: image, w: size.w, h: size.h, bytes: Math.round((image.length - image.indexOf(",") - 1) * 0.75) };
      setForm((f) => (scr.key === "phone" ? { ...f, ...got } : { ...f, [scr.key]: { ...got, had: !!f[scr.key]?.had } }));
    } catch (e2) { setErr("This file could not be opened as a picture. Choose a JPEG or PNG picture."); }
  };
  // Take the tablet or computer picture off this banner (saved with the banner).
  const drop = (key) => setForm((f) => ({ ...f, [key]: f[key]?.had ? { removed: true, had: true } : null }));

  const save = async (e) => {
    e.preventDefault();
    if (!form.id && !form.image) { setErr("Choose the phone picture for this banner."); return; }
    setBusy(true); setErr("");
    const body = { title: form.title, link: form.link === "custom" ? form.custom : form.link, starts_on: form.starts_on || null, ends_on: form.ends_on || null, active: !!form.active };
    if (form.image) body.image = form.image;
    try {
      const saved = form.id ? (await api.put(`/admin/home-banners/${form.id}`, body)).data : (await api.post("/admin/home-banners", body)).data;
      const id = form.id || saved.id;
      // each other picture goes in its own request, so no request is heavy
      for (const key of ["tablet", "desktop"]) {
        const x = form[key];
        if (x?.image) await api.put(`/admin/home-banners/${id}/picture/${key}`, { image: x.image });
        else if (x?.removed) await api.delete(`/admin/home-banners/${id}/picture/${key}`);
      }
      setForm(null); await load();
    } catch (e2) { setErr(errText(e2, "Could not save.")); if (!form.id) load(); }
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
  const full = items.length >= (data.max || 40);
  const picOf = (key) => (key === "phone" ? form : form[key]);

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
                <small>{b.starts_on || b.ends_on ? `${b.starts_on || "now"} to ${b.ends_on || "no end"} · ` : ""}Pictures: phone{b.tablet ? ", tablet" : ""}{b.desktop ? ", computer" : ""}</small>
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
        <AdminModal title={form.id ? "Change banner" : "New banner"} onClose={() => setForm(null)} testid="banner-modal" width={560}>
          <form onSubmit={save}>
            <p className="muted" style={{ fontSize: 12.5, marginBottom: 10, lineHeight: 1.45 }} data-testid="banner-rules">One picture for each kind of screen. The phone picture is needed; a tablet or a computer without its own picture shows the phone picture cut to its shape. JPEG or PNG, <b>3 MB at most</b> for each file. Keep the words away from the edges.</p>
            {SCREENS.map((scr) => {
              const p = picOf(scr.key);
              const has = !!p?.shown;
              return (
                <div key={scr.key} style={{ marginBottom: 12 }} data-testid={`banner-box-${scr.key}`}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "baseline", marginBottom: 4 }}>
                    <b style={{ fontSize: 13.5 }}>{scr.name}{scr.must ? "" : " (optional)"}</b>
                    <span className="muted" style={{ fontSize: 12 }}>Best size {scr.best} pixels</span>
                  </div>
                  <div style={{ aspectRatio: scr.shape, width: "100%", borderRadius: 14, overflow: "hidden", background: "rgba(127,127,127,.14)", border: "1px dashed var(--panel-brd)", display: "grid", placeItems: "center" }} data-testid={scr.key === "phone" ? "banner-preview" : `banner-preview-${scr.key}`}>
                    {has
                      ? <img src={p.shown} alt={`How the banner will look on a ${scr.name.toLowerCase()}`} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                      : <span className="muted" style={{ fontSize: 12.5, textAlign: "center", padding: 10 }}>{scr.must ? "No picture chosen yet." : p?.removed ? "Will be removed when you save." : "No picture: the phone picture is used."}<br />This box is the shape of the banner on a {scr.name.toLowerCase()}.</span>}
                  </div>
                  <input ref={(el) => { fileRefs.current[scr.key] = el; }} type="file" accept="image/jpeg,image/png,image/webp" onChange={pick(scr)} style={{ display: "none" }} data-testid={scr.key === "phone" ? "banner-file" : `banner-file-${scr.key}`} />
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 6 }}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileRefs.current[scr.key]?.click()} data-testid={scr.key === "phone" ? "banner-file-btn" : `banner-file-btn-${scr.key}`}><ImagePlus size={14} /> {has ? "Choose another picture" : "Choose picture"}</button>
                    {!scr.must && has && <button type="button" className="btn btn-ghost btn-sm" onClick={() => drop(scr.key)} data-testid={`banner-drop-${scr.key}`}><Trash2 size={13} /> Remove</button>}
                    {has && p.w ? <span className="muted" style={{ fontSize: 12.5 }} data-testid={scr.key === "phone" ? "banner-size" : `banner-size-${scr.key}`}>{p.w} × {p.h} pixels · {kb(p.bytes)}</span> : null}
                  </div>
                  {has && p.w && p.h && Math.abs(p.w / p.h / scr.ratio - 1) > 0.15 && (
                    <p style={{ fontSize: 12.5, margin: "6px 0 0", padding: "8px 10px", borderRadius: 10, background: "rgba(245,165,36,.12)", border: "1px solid rgba(245,165,36,.45)" }} data-testid={scr.key === "phone" ? "banner-shape-note" : `banner-shape-note-${scr.key}`}>This picture is {p.w} × {p.h}. The banner on a {scr.name.toLowerCase()} is {scr.best.replace(" × ", " : ").replace("1280 : 720", "16 : 9").replace("1600 : 600", "8 : 3").replace("1920 : 600", "16 : 5")} wide, so part of the picture is cut, as the box above shows.</p>
                  )}
                </div>
              );
            })}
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
