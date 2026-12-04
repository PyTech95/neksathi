// "My papers": insurance, pollution certificate (PUC), registration, driving
// licence… and any other paper the owner names, kept in the app with the last
// valid date. When a photo is added the app reads the date from it on the phone
// and the owner checks it. The app reminds the owner 10, 7, 5, 4, 3, 2 and 1 day
// before a paper ends. One big button to add; tap a paper to see its photo,
// change the date or delete it.
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, Camera, Trash2, Loader2, ShieldCheck, Wind, FileText, IdCard, Truck, Wrench, File, ChevronRight, Bell, BellOff } from "lucide-react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";
import { formatPlate } from "@/lib/vehicleData";
import BottomSheet from "@/components/BottomSheet";
import { readPaperDate } from "@/lib/readPaper";
import { TopBar } from "@/components/ShopBits";

const TYPES = ["insurance", "puc", "rc", "licence", "permit", "fitness", "other"];
const ICONS = { insurance: ShieldCheck, puc: Wind, rc: FileText, licence: IdCard, permit: Truck, fitness: Wrench, other: File };
const TONES = { insurance: "blue", puc: "green", rc: "violet", licence: "amber", permit: "red", fitness: "green", other: "violet" };
const EMPTY = { id: "", doc_type: "insurance", title: "", vehicle_id: "", number: "", expires_on: "", remind: true, photo: undefined, has_photo: false };

// A phone photo made small enough to keep (longest side 1400 px, JPEG).
function shrink(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1400 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("not a picture")); };
    img.src = url;
  });
}

export function docBadge(t, d) {
  if (d.status === "expired") return { cls: "ns-bad", text: t("docs.ended") };
  if (d.status === "soon") return { cls: "ns-warn", text: d.days_left === 0 ? t("docs.endsToday") : t("docs.endsIn", { n: d.days_left }) };
  if (d.status === "ok") return { cls: "ns-ok", text: t("docs.daysLeft", { n: d.days_left }) };
  return { cls: "ns-info", text: t("docs.noDate") };
}
const niceDate = (iso) => { try { return new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }); } catch { return iso; } };

export default function Documents() {
  const { t } = useT();
  const [params] = useSearchParams();
  const [docs, setDocs] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [form, setForm] = useState(null);       // the paper being added or changed
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const fileRef = useRef(null);
  const [read, setRead] = useState(null);       // reading the date from the photo: {state: "busy" | "found" | "none" | "other", date}
  const readNo = useRef(0);
  const only = params.get("vehicle") || "";

  const load = useCallback(async () => {
    const r = await api.get("/me/documents").then((x) => x.data?.items || []).catch(() => []);
    setDocs(r);
  }, []);
  useEffect(() => {
    load();
    api.get("/vehicles").then((r) => setVehicles(Array.isArray(r.data) ? r.data : [])).catch(() => {});
  }, [load]);

  const openNew = (type = "insurance") => { setErr(""); setRead(null); readNo.current += 1; setForm({ ...EMPTY, doc_type: type, vehicle_id: only || (vehicles.length === 1 ? vehicles[0].id : "") }); };
  const openDoc = async (d) => {
    setErr(""); setRead(null); readNo.current += 1;
    setForm({ ...EMPTY, ...d, title: d.title || "", number: d.number || "", vehicle_id: d.vehicle_id || "", expires_on: d.expires_on || "", photo: undefined });
    if (d.has_photo) {
      const full = await api.get(`/me/documents/${d.id}`).then((r) => r.data).catch(() => null);
      if (full?.photo_base64) setForm((f) => (f && f.id === d.id ? { ...f, shown: full.photo_base64 } : f));
    }
  };
  const pickPhoto = async (e) => {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    let data;
    try { data = await shrink(file); setForm((f) => ({ ...f, photo: data, shown: data, has_photo: true })); }
    catch { setErr(t("docs.photoErr")); return; }
    // Read the end date from the photo, on the phone. The owner sees what was read and can change it.
    const my = (readNo.current += 1);
    setRead({ state: "busy" });
    const got = await readPaperDate(data);
    if (my !== readNo.current) return;                      // another photo, or the sheet was closed
    if (!got?.date) { setRead({ state: "none" }); return; }
    setForm((f) => {
      if (!f) return f;
      if (!f.expires_on) { setRead({ state: "found", date: got.date }); return { ...f, expires_on: got.date }; }
      setRead(f.expires_on === got.date ? { state: "found", date: got.date } : { state: "other", date: got.date });
      return f;
    });
  };
  const save = async (e) => {
    e.preventDefault();
    if (form.doc_type === "other" && !form.title.trim()) { setErr(t("docs.needName")); return; }
    setBusy("save"); setErr("");
    const body = { doc_type: form.doc_type, title: form.title.trim() || null, vehicle_id: form.vehicle_id || null,
      number: form.number.trim() || null, expires_on: form.expires_on || null, remind: form.remind };
    if (form.photo !== undefined) body.photo_base64 = form.photo;     // only when the photo was changed
    try {
      if (form.id) await api.put(`/me/documents/${form.id}`, body);
      else await api.post("/me/documents", body);
      setForm(null); load();
    } catch (e2) {
      const d = e2?.response?.data?.detail;
      setErr(typeof d === "string" ? d : t("docs.saveErr"));
    } finally { setBusy(""); }
  };
  const remove = async () => {
    if (!window.confirm(t("docs.deleteAsk"))) return;
    setBusy("delete");
    await api.delete(`/me/documents/${form.id}`).catch(() => null);
    setBusy(""); setForm(null); load();
  };

  const shown = (docs || []).filter((d) => !only || d.vehicle_id === only);
  const have = new Set(shown.map((d) => d.doc_type));
  const ideas = [...["insurance", "puc", "rc", "licence"].filter((k) => !have.has(k)), "other"];      // "Other": any paper of the owner's own

  return (
    <div className="ns-page" data-testid="documents-page">
      <TopBar title={t("docs.title")} />
      <p className="ns-sub" style={{ margin: 0, fontSize: 14 }}>{t("docs.intro")}</p>

      <button type="button" className="ns-btn ns-btn-block" style={{ minHeight: 54, fontSize: 16 }} onClick={() => openNew()} data-testid="docs-add"><Plus size={20} /> {t("docs.add")}</button>

      {docs === null && <div className="ns-card ns-row" style={{ justifyContent: "center", gap: 8 }}><Loader2 size={18} className="spin" /> {t("common.loading")}</div>}

      {shown.map((d) => {
        const Icon = ICONS[d.doc_type] || File;
        const b = docBadge(t, d);
        return (
          <button type="button" key={d.id} className="ns-card ns-row" style={{ textAlign: "left", cursor: "pointer", width: "100%", font: "inherit", color: "inherit" }} onClick={() => openDoc(d)} data-testid={`doc-${d.id}`}>
            <span className={`ns-tile tone-${TONES[d.doc_type] || "red"}`} aria-hidden="true"><Icon size={22} strokeWidth={2.1} /></span>
            <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3, alignItems: "flex-start" }}>
              <span style={{ fontWeight: 800, fontSize: 15.5 }}>{d.title || t(`docs.t.${d.doc_type}`)}</span>
              <span className="ns-sub" style={{ fontSize: 12.5 }}>{[d.number_plate ? formatPlate(d.number_plate) : "", d.expires_on ? t("docs.validTill", { date: niceDate(d.expires_on) }) : ""].filter(Boolean).join(" · ") || t("docs.noDate")}</span>
              <span className={`ns-pill ${b.cls}`}>{b.text}</span>
            </span>
            <ChevronRight size={18} className="ns-sub" style={{ flex: "0 0 auto" }} />
          </button>
        );
      })}

      {docs && ideas.length > 0 && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 8 }} aria-labelledby="docs-ideas" data-testid="docs-ideas">
          <h2 id="docs-ideas" className="ns-h3">{shown.length ? t("docs.addMore") : t("docs.startWith")}</h2>
          <div className="ns-chips">
            {ideas.map((k) => <button key={k} type="button" className="ns-chip" style={{ display: "inline-flex", alignItems: "center", gap: 6 }} onClick={() => openNew(k)} data-testid={`docs-idea-${k}`}><Plus size={14} style={{ flex: "0 0 auto" }} /><span>{t(`docs.t.${k}`)}</span></button>)}
          </div>
        </section>
      )}

      <BottomSheet open={!!form} onClose={() => { if (!busy) { readNo.current += 1; setRead(null); setForm(null); } }} title={form?.id ? t("docs.edit") : t("docs.add")}>
        {form && (
          <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 12, paddingBottom: 10 }} data-testid="doc-form">
            <div className="ns-field"><label>{t("docs.which")}</label>
              <div className="ns-chips" role="radiogroup" aria-label={t("docs.which")}>
                {TYPES.map((k) => <button key={k} type="button" className="ns-chip" role="radio" aria-checked={form.doc_type === k} aria-pressed={form.doc_type === k} onClick={() => setForm({ ...form, doc_type: k })} data-testid={`doc-type-${k}`}>{t(`docs.t.${k}`)}</button>)}
              </div>
            </div>
            {form.doc_type === "other" && (
              <div className="ns-field"><label htmlFor="doc-title">{t("docs.name")}</label><input id="doc-title" className="input" value={form.title} maxLength={60} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t("docs.namePh")} data-testid="doc-title" /></div>
            )}
            {vehicles.length > 0 && form.doc_type !== "licence" && (
              <div className="ns-field"><label>{t("docs.forVehicle")}</label>
                <div className="ns-chips" role="radiogroup" aria-label={t("docs.forVehicle")}>
                  {vehicles.map((v) => <button key={v.id} type="button" className="ns-chip" role="radio" aria-checked={form.vehicle_id === v.id} aria-pressed={form.vehicle_id === v.id} onClick={() => setForm({ ...form, vehicle_id: form.vehicle_id === v.id ? "" : v.id })} data-testid={`doc-vehicle-${v.id}`}>{formatPlate(v.number_plate)}</button>)}
                </div>
              </div>
            )}
            <div className="ns-field"><label htmlFor="doc-date">{t("docs.lastDay")}</label>
              <input id="doc-date" className="input" type="date" value={form.expires_on} onChange={(e) => setForm({ ...form, expires_on: e.target.value })} data-testid="doc-date" />
              <span className="ns-sub" style={{ fontSize: 12 }}>{t("docs.lastDayHint")}</span>
            </div>
            <div className="ns-field"><label htmlFor="doc-number">{t("docs.number")}</label><input id="doc-number" className="input" value={form.number} maxLength={40} onChange={(e) => setForm({ ...form, number: e.target.value })} placeholder={t("docs.numberPh")} data-testid="doc-number" /></div>

            <input ref={fileRef} type="file" accept="image/*" onChange={pickPhoto} style={{ display: "none" }} data-testid="doc-photo-input" />
            {form.shown
              ? <img src={form.shown} alt={t("docs.photoAlt")} style={{ width: "100%", borderRadius: 14, border: "1px solid var(--panel-brd)" }} data-testid="doc-photo" />
              : form.has_photo ? <div className="ns-sub ns-row" style={{ justifyContent: "center", gap: 8 }}><Loader2 size={16} className="spin" /> {t("common.loading")}</div> : null}
            {read && (
              <div className={`ns-row ${read.state === "found" ? "ns-ok" : read.state === "busy" ? "ns-info" : "ns-warn"}`} style={{ gap: 8, padding: 10, borderRadius: 12, fontSize: 13, fontWeight: 600, flexWrap: "wrap" }} role="status" data-testid="doc-read">
                {read.state === "busy" && <><Loader2 size={16} className="spin" style={{ flex: "0 0 auto" }} /> <span style={{ flex: 1, minWidth: 0 }}>{t("docs.reading")}</span></>}
                {read.state === "found" && <span style={{ flex: 1, minWidth: 0 }}>{t("docs.readFound", { date: niceDate(read.date) })}</span>}
                {read.state === "none" && <span style={{ flex: 1, minWidth: 0 }}>{t("docs.readNone")}</span>}
                {read.state === "other" && (
                  <>
                    <span style={{ flex: "1 1 180px", minWidth: 0 }}>{t("docs.readOther", { date: niceDate(read.date) })}</span>
                    <button type="button" className="ns-btn ns-btn-ghost" style={{ minHeight: 38, padding: "0 12px" }} onClick={() => { setForm({ ...form, expires_on: read.date }); setRead({ state: "found", date: read.date }); }} data-testid="doc-read-use">{t("docs.readUse")}</button>
                  </>
                )}
              </div>
            )}
            <div className="ns-row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="ns-btn ns-btn-ghost" style={{ flex: 1, minHeight: 46 }} onClick={() => fileRef.current?.click()} data-testid="doc-photo-add"><Camera size={17} /> {form.has_photo ? t("docs.photoChange") : t("docs.photoAdd")}</button>
              {form.has_photo && <button type="button" className="ns-btn ns-btn-ghost" style={{ minHeight: 46 }} onClick={() => setForm({ ...form, photo: "", shown: "", has_photo: false })} data-testid="doc-photo-remove">{t("docs.photoRemove")}</button>}
            </div>

            <button type="button" className="ns-setrow" style={{ border: "1px solid var(--panel-brd)", borderRadius: 14 }} role="switch" aria-checked={form.remind} onClick={() => setForm({ ...form, remind: !form.remind })} data-testid="doc-remind">
              <span className={`ns-tile tone-${form.remind ? "green" : "red"}`} style={{ width: 38, height: 38, borderRadius: 11 }}>{form.remind ? <Bell size={18} /> : <BellOff size={18} />}</span>
              <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}><b style={{ display: "block", fontSize: 14.5 }}>{t("docs.remind")}</b><span className="ns-sub" style={{ fontSize: 12.5 }}>{form.remind ? t("docs.remindOn") : t("docs.remindOff")}</span></span>
            </button>

            {err && <div className="ns-bad" style={{ padding: 10, borderRadius: 12, fontWeight: 700, fontSize: 13 }} role="alert" data-testid="doc-error">{err}</div>}
            <button className="ns-btn ns-btn-block" disabled={!!busy} style={{ minHeight: 52 }} data-testid="doc-save">{busy === "save" ? <Loader2 size={18} className="spin" /> : null} {t("docs.save")}</button>
            {form.id && <button type="button" className="ns-link" style={{ alignSelf: "center", color: "var(--danger)", background: "none", border: "none", padding: 6 }} disabled={!!busy} onClick={remove} data-testid="doc-delete"><Trash2 size={15} /> {t("docs.delete")}</button>}
          </form>
        )}
      </BottomSheet>
    </div>
  );
}
