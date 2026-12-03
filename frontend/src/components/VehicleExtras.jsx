// Two small helpers on a vehicle's page:
//  - "Where I parked": save the spot with one tap, get the way back later.
//  - "Note on my sticker": a short note people see when they scan it, and a
//    blood group shown only on the Emergency screen.
import { useEffect, useState } from "react";
import { MapPin, Navigation, Trash2, StickyNote, Loader2, Droplet } from "lucide-react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";
import { getHere } from "@/lib/here";
import Fold from "@/components/Fold";

const GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const HOURS = [1, 3, 0];        // 0 = until I remove it
const card = { padding: 16, borderRadius: 14, marginTop: 14 };

export default function VehicleExtras({ vehicleId }) {
  const { t } = useT();
  const [x, setX] = useState(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [spot, setSpot] = useState("");
  const [note, setNote] = useState("");
  const [hours, setHours] = useState(1);

  useEffect(() => { api.get(`/vehicles/${vehicleId}/extras`).then((r) => { setX(r.data); setNote(r.data.scan_note || ""); }).catch(() => setX({})); }, [vehicleId]);
  const run = async (name, fn) => {
    setBusy(name); setErr("");
    try { const r = await fn(); setX(r.data); return r.data; }
    catch (e) { setErr(e?.message === "no-place" ? t("vx.noPlace") : (e?.response?.data?.detail || t("vx.failed"))); return null; }
    finally { setBusy(""); }
  };
  const park = () => run("park", async () => {
    const here = await getHere();
    if (!here) throw new Error("no-place");
    return api.put(`/vehicles/${vehicleId}/parked`, { ...here, note: spot.trim() || undefined });
  });
  const saveNote = (text) => run("note", () => api.put(`/vehicles/${vehicleId}/scan-info`, { note: text, hours: hours || undefined }))
    .then((d) => { if (d) setNote(d.scan_note || ""); });
  const setGroup = (g) => run("blood", () => api.put(`/vehicles/${vehicleId}/scan-info`, { blood_group: g }));
  if (!x) return null;
  const p = x.parked;
  const when = p ? new Date(p.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";

  return (
    <div data-testid="vehicle-extras">
      <Fold id="vx-park" art="live" title={t("vx.parkTitle")} sub={p ? t("vx.parkedAt", { when }) : t("vx.parkSub")} badge={p ? <span className="pill pill-ok fold-pill" data-testid="vx-park-on">{t("fold.on")}</span> : null}>
      <section className="glass" style={card} aria-labelledby="vx-park-h" data-testid="vx-parked">
        <h3 id="vx-park-h" className="fold-head" style={{ fontSize: 15.5, margin: 0, display: "flex", gap: 8, alignItems: "center" }}><MapPin size={17} /> {t("vx.parkTitle")}</h3>
        {p ? (
          <>
            <p style={{ margin: "8px 0 10px", fontSize: 14 }} data-testid="vx-parked-at">{t("vx.parkedAt", { when })}{p.note ? <><br /><b>{p.note}</b></> : null}</p>
            <a className="btn btn-primary btn-block" href={`https://www.google.com/maps/dir/?api=1&destination=${p.latitude},${p.longitude}&travelmode=walking`} target="_blank" rel="noopener noreferrer" data-testid="vx-way"><Navigation size={16} /> {t("vx.way")}</a>
            <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} disabled={!!busy} onClick={() => run("unpark", () => api.delete(`/vehicles/${vehicleId}/parked`))} data-testid="vx-unpark"><Trash2 size={15} /> {t("vx.remove")}</button>
          </>
        ) : (
          <>
            <p className="muted" style={{ margin: "6px 0 10px", fontSize: 13 }}>{t("vx.parkSub")}</p>
            <input className="input" value={spot} maxLength={80} onChange={(e) => setSpot(e.target.value)} placeholder={t("vx.spotPh")} aria-label={t("vx.spotPh")} data-testid="vx-spot" />
            <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} disabled={!!busy} onClick={park} data-testid="vx-park">{busy === "park" ? <Loader2 size={16} className="spin" /> : <MapPin size={16} />} {t("vx.park")}</button>
          </>
        )}
      </section>
      </Fold>

      <Fold id="vx-note" art="note" title={t("vx.noteTitle")} sub={x.scan_note ? t("vx.noteOn", { note: x.scan_note }) : t("vx.noteSub")} badge={x.scan_note ? <span className="pill pill-ok fold-pill" data-testid="vx-note-pill">{t("fold.on")}</span> : null}>
      <section className="glass" style={card} aria-labelledby="vx-note-h" data-testid="vx-note">
        <h3 id="vx-note-h" className="fold-head" style={{ fontSize: 15.5, margin: 0, display: "flex", gap: 8, alignItems: "center" }}><StickyNote size={17} /> {t("vx.noteTitle")}</h3>
        <p className="muted" style={{ margin: "6px 0 10px", fontSize: 13 }}>{t("vx.noteSub")}</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
          {["vx.q1", "vx.q2", "vx.q3"].map((k) => <button key={k} type="button" onClick={() => setNote(t(k))} data-testid={`vx-quick-${k.slice(-1)}`}
            style={{ cursor: "pointer", border: "1px solid var(--panel-brd)", borderRadius: 999, padding: "8px 12px", fontSize: 13, fontWeight: 700, background: "var(--bg-2)", color: "var(--text)", textAlign: "left" }}>{t(k)}</button>)}
        </div>
        <input className="input" value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} placeholder={t("vx.notePh")} aria-label={t("vx.notePh")} data-testid="vx-note-input" />
        <div role="radiogroup" aria-label={t("vx.showFor")} style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8, marginTop: 8 }}>
          {HOURS.map((h) => (
            <button key={h} type="button" role="radio" aria-checked={hours === h} onClick={() => setHours(h)} data-testid={`vx-hours-${h}`}
              style={{ minHeight: 42, borderRadius: 12, fontWeight: 700, fontSize: 13, cursor: "pointer", color: "var(--text)", background: "var(--bg-2)", border: hours === h ? "2px solid #e92546" : "1px solid var(--panel-brd)" }}>
              {h ? t("stm.hr", { n: h }) : t("vx.always")}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-primary btn-block" style={{ marginTop: 8 }} disabled={!!busy || !note.trim()} onClick={() => saveNote(note.trim())} data-testid="vx-note-save">{busy === "note" ? <Loader2 size={16} className="spin" /> : null} {t("vx.noteSave")}</button>
        {x.scan_note && <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} disabled={!!busy} onClick={() => saveNote("")} data-testid="vx-note-remove"><Trash2 size={15} /> {t("vx.noteRemove")}</button>}
        {x.scan_note && <p style={{ margin: "10px 0 0", fontSize: 13, color: "#1f8a52", fontWeight: 700 }} data-testid="vx-note-on">{t("vx.noteOn", { note: x.scan_note })}</p>}
      </section>
      </Fold>

      <Fold id="vx-blood" art="blood" title={t("vx.blood")} sub={t("vx.bloodSub")} badge={x.blood_group ? <span className="pill pill-ok fold-pill" data-testid="vx-blood-pill">{x.blood_group}</span> : null}>
      <section className="glass" style={card} data-testid="vx-blood-box">
        <label htmlFor="vx-blood" className="fold-head" style={{ display: "flex", gap: 8, alignItems: "center", margin: "0 0 6px", fontSize: 14, fontWeight: 700 }}><Droplet size={16} color="#e92546" /> {t("vx.blood")}</label>
        <select id="vx-blood" className="input" value={x.blood_group || ""} disabled={!!busy} onChange={(e) => setGroup(e.target.value)} data-testid="vx-blood">
          <option value="">{t("vx.bloodNone")}</option>
          {GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
        <p className="muted" style={{ margin: "6px 0 0", fontSize: 12.5 }}>{t("vx.bloodSub")}</p>
      </section>
      </Fold>
      {err && <p style={{ color: "var(--danger)", fontSize: 13.5, fontWeight: 700, margin: "10px 0 0" }} role="alert" data-testid="vx-error">{err}</p>}
    </div>
  );
}
