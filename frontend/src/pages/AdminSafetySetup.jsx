// Helpline numbers the app dials (police, ambulance, ...) and the blackspots
// (danger zones) shown on the family map. Both were only changeable in the
// database before this screen.
import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { day, errText } from "@/lib/money";
import AdminModal from "@/components/AdminModal";
import { PhoneCall, MapPinned, Plus, Trash2, Info, ExternalLink, Siren } from "lucide-react";

const LINES = [
  ["police", "Police", "112"], ["ambulance", "Ambulance", "108"], ["fire", "Fire", "101"],
  ["women", "Women helpline", "1091"], ["child", "Child helpline", "1098"],
];
const KINDS = [["accident", "Accident-prone road"], ["crime", "Crime / unsafe area"], ["flood", "Flooding"], ["landslide", "Landslide"], ["other", "Other"]];
const SEV = { low: ["Low", "pill-info"], medium: ["Medium", "pill-warn"], high: ["High", "pill-danger"] };
const EMPTY = { name: "", kind: "accident", severity: "medium", where: "", radius_m: 250, notes: "" };

// "28.6139, 77.2090" or a Google Maps link that carries the two numbers.
export function parsePlace(text) {
  const t = String(text || "");
  const m = t.match(/@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/) || t.match(/[?&](?:q|query|ll)=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/)
    || t.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/) || t.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

export default function AdminSafetySetup() {
  const [tab, setTab] = useState("helplines");
  const [nums, setNums] = useState(null);
  const [spots, setSpots] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try { setNums((await api.get("/public/emergency-numbers")).data); } catch { setNums({}); }
    try { setSpots((await api.get("/blackspots")).data); } catch { setSpots([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const saveNums = async (e) => {
    e.preventDefault(); setBusy(true); setErr(""); setMsg("");
    try { setNums((await api.put("/admin/emergency-numbers", nums)).data); setMsg("Helpline numbers saved. The app uses them from now."); }
    catch (e2) { setErr(errText(e2, "Could not save.")); }
    finally { setBusy(false); }
  };
  const place = form ? parsePlace(form.where) : null;
  const addSpot = async (e) => {
    e.preventDefault(); setErr("");
    if (!place) { setErr("Paste a Google Maps link of the place, or type the two numbers like 28.6139, 77.2090."); return; }
    setBusy(true);
    try {
      await api.post("/admin/blackspots", { name: form.name.trim(), kind: form.kind, severity: form.severity, lat: place.lat, lng: place.lng, radius_m: Number(form.radius_m) || 250, notes: form.notes.trim() || null });
      setForm(null); setMsg("Blackspot added. It now shows on the family map."); load();
    } catch (e2) { setErr(errText(e2, "Could not add.")); }
    finally { setBusy(false); }
  };
  const removeSpot = async (s) => {
    if (!window.confirm(`Remove “${s.name}” from the map?`)) return;
    try { await api.delete(`/admin/blackspots/${s.id}`); setMsg("Blackspot removed."); load(); }
    catch (e2) { setErr(errText(e2, "Could not remove.")); }
  };

  return (
    <div className="page" data-testid="admin-safety-setup-page">
      <div className="container-nk" style={{ maxWidth: 820 }}>
        <h1 className="nk-title" style={{ marginBottom: 6 }}><Siren size={26} /> <span>Helplines and <span className="neon">blackspots</span></span></h1>
        <p className="muted" style={{ marginBottom: 14 }}>The emergency numbers the app dials, and the danger zones shown on the family map.</p>
        {msg && <div className="nk-banner ok" style={{ marginBottom: 12 }} data-testid="setup-msg"><Info size={18} /> <span>{msg}</span></div>}
        {err && !form && <div className="nk-banner danger" style={{ marginBottom: 12 }}><Info size={18} /> <span>{err}</span></div>}
        <div className="admin-seg" style={{ marginBottom: 14, display: "inline-flex" }}>
          <button type="button" className={tab === "helplines" ? "on" : ""} onClick={() => setTab("helplines")} data-testid="setup-tab-helplines">Helpline numbers</button>
          <button type="button" className={tab === "blackspots" ? "on" : ""} onClick={() => setTab("blackspots")} data-testid="setup-tab-blackspots">Blackspots{spots ? ` (${spots.length})` : ""}</button>
        </div>

        {tab === "helplines" && (!nums ? <div className="spinner" /> : (
          <form className="glass card-pad" style={{ padding: 20 }} onSubmit={saveNums} data-testid="helplines-form">
            <h2 className="nk-inline" style={{ fontSize: 17, gap: 8, marginBottom: 4 }}><PhoneCall size={17} /> Numbers the app dials</h2>
            <p className="muted" style={{ fontSize: 13.5, marginBottom: 14 }}>Shown on the Helplines page and used by the SOS buttons. Change one only if the official number changes.</p>
            <div className="nk-cardgrid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 200px), 1fr))" }}>
              {LINES.map(([k, label, def]) => (
                <div className="field" key={k} style={{ marginBottom: 0 }}><label>{label} <span className="muted" style={{ fontWeight: 400 }}>(India: {def})</span></label>
                  <input className="input" inputMode="tel" value={nums[k] || ""} onChange={(e) => setNums((n) => ({ ...n, [k]: e.target.value.replace(/[^\d+]/g, "") }))} required minLength={2} maxLength={20} data-testid={`helpline-input-${k}`} /></div>
              ))}
            </div>
            <button className="btn btn-primary" style={{ marginTop: 16 }} disabled={busy} data-testid="helplines-save">{busy ? "Saving…" : "Save numbers"}</button>
          </form>
        ))}

        {tab === "blackspots" && (!spots ? <div className="spinner" /> : (
          <div className="glass card-pad" style={{ padding: 20 }} data-testid="blackspots-card">
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
              <h2 className="nk-inline" style={{ fontSize: 17, gap: 8 }}><MapPinned size={17} /> Danger zones on the map</h2>
              <button className="btn btn-primary btn-sm" onClick={() => { setErr(""); setForm({ ...EMPTY }); }} data-testid="blackspot-add"><Plus size={14} /> Add blackspot</button>
            </div>
            {spots.length === 0 ? <p className="muted" style={{ fontSize: 13.5 }} data-testid="blackspots-empty">No blackspot yet.</p> : spots.map((s) => (
              <div className="nk-ledger-row" key={s.id} data-testid={`blackspot-${s.id}`}>
                <div className="what"><b>{s.name}</b>
                  <small>{(KINDS.find((k) => k[0] === s.kind) || ["", s.kind])[1]} · {s.radius_m} m around · added {day(s.created_at)}{s.notes ? ` · ${s.notes}` : ""}</small>
                  <small><a className="nk-inline" href={`https://www.google.com/maps?q=${s.lat},${s.lng}`} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}><ExternalLink size={12} /> See on Google Maps</a></small></div>
                <div className="amt" style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
                  <span className={`pill ${(SEV[s.severity] || SEV.medium)[1]}`}>{(SEV[s.severity] || SEV.medium)[0]} risk</span>
                  <button className="btn btn-ghost btn-sm" style={{ padding: "5px 9px" }} onClick={() => removeSpot(s)} aria-label={`Remove ${s.name}`} data-testid={`blackspot-remove-${s.id}`}><Trash2 size={13} /> Remove</button>
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>

      {form && (
        <AdminModal title="Add a blackspot" sub="A place where people should be careful. Family members see it on the map." onClose={() => setForm(null)} testid="blackspot-modal" width={460}>
          <form onSubmit={addSpot}>
            <div className="field"><label>Name of the place</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={120} placeholder="NH-48 flyover, Gurugram" data-testid="blackspot-name" /></div>
            <div className="field"><label>Where is it?</label>
              <input className="input" value={form.where} onChange={(e) => setForm({ ...form, where: e.target.value })} required placeholder="Paste a Google Maps link, or 28.6139, 77.2090" data-testid="blackspot-where" />
              <small className="muted" style={{ fontSize: 12.5, display: "block", marginTop: 5 }} data-testid="blackspot-where-hint">{place ? `Found: ${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}` : "In Google Maps, open the place, then copy the link from the address bar."}</small></div>
            <div className="nk-seg2" style={{ marginBottom: 12 }}>
              <div className="field" style={{ marginBottom: 0 }}><label>Type</label><select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} data-testid="blackspot-kind">{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
              <div className="field" style={{ marginBottom: 0 }}><label>Risk</label><select className="input" value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })} data-testid="blackspot-severity">{Object.entries(SEV).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></div>
            </div>
            <div className="field"><label>How wide is the zone? (metres around the point)</label><input className="input" type="number" min={50} max={5000} step={50} value={form.radius_m} onChange={(e) => setForm({ ...form, radius_m: e.target.value })} required data-testid="blackspot-radius" /></div>
            <div className="field"><label>Note (optional)</label><input className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={280} placeholder="Sharp turn, no street lights" data-testid="blackspot-notes" /></div>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="blackspot-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="blackspot-save">{busy ? "Saving…" : "Add to the map"}</button>
          </form>
        </AdminModal>
      )}
    </div>
  );
}
