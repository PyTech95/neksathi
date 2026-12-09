// Intruder captures from every user. When a customer contacts support after a
// theft, the Super Admin verifies them and shares the capture on WhatsApp: the
// message carries a private link to the photo that stops working after 72 hours.
import { useEffect, useState } from "react";
import api from "@/lib/api";
import LazyPhoto from "@/components/LazyPhoto";
import { useAuth } from "@/context/AuthContext";
import { isSuper } from "@/lib/adminPerms";
import { dt, errText } from "@/lib/money";
import AdminModal from "@/components/AdminModal";
import { ShieldAlert, Lock, MapPin, RefreshCw, Send, History, Ban, Info, MessageCircle } from "lucide-react";

const HOW = [["phone_call", "Phone call"], ["id_checked", "ID checked"], ["other", "Other"]];
const RESULT = { sent: ["Sent", "pill-ok"], failed: ["Failed", "pill-danger"], opened: ["Opened in WhatsApp", "pill-info"] };
const validNumber = (n) => /^[6-9]\d{9}$/.test(n);

export default function AdminIntruder() {
  const { user } = useAuth();
  const superAdmin = isSuper(user);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [share, setShare] = useState(null);      // {ev, preview}
  const [form, setForm] = useState({ verified: false, how_verified: "phone_call", note: "", number: "" });
  const [log, setLog] = useState(null);          // {ev, items}
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const load = async () => { setLoading(true); try { setData((await api.get("/admin/intruder-events?limit=100&photos=0")).data); } finally { setLoading(false); } };
  useEffect(() => { load(); }, []);

  const openShare = async (ev) => {
    setErr(""); setShare({ ev, preview: null });
    try {
      const p = (await api.get(`/admin/intruder-events/${ev.id}/share-preview`)).data;
      setShare({ ev, preview: p });
      setForm({ verified: false, how_verified: "phone_call", note: "", number: p.owner_number || "" });
    } catch (e) { setErr(errText(e, "Could not open this capture.")); }
  };
  const send = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const r = (await api.post(`/admin/intruder-events/${share.ev.id}/share`, form)).data;
      if (r.wa_url) window.open(r.wa_url, "_blank", "noopener");      // WhatsApp provider not live: send from this device
      setMsg(r.result === "sent" ? "Sent on WhatsApp." : r.result === "opened" ? "WhatsApp opened with the message. Press send there." : "WhatsApp could not send the message. Try again.");
      setShare(null); load();
    } catch (e2) { setErr(errText(e2, "Could not share. Please try again.")); }
    finally { setBusy(false); }
  };
  const openLog = async (ev) => {
    setLog({ ev, items: null });
    try { setLog({ ev, items: (await api.get(`/admin/intruder-shares?event_id=${ev.id}`)).data.items }); } catch { setLog({ ev, items: [] }); }
  };
  const revoke = async (s) => {
    try { await api.post(`/admin/intruder-shares/${s.id}/revoke`); openLog(log.ev); } catch (e) { setMsg(errText(e, "Could not switch the link off.")); }
  };
  const canSend = form.verified && validNumber(form.number) && share?.preview?.shares_left > 0;

  return (
    <div className="page" data-testid="admin-intruder-page">
      <div className="container-nk">
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
          <div>
            <h1 className="nk-title"><ShieldAlert size={26} color="#e92546" /> <span>Intruder <span className="neon">captures</span></span></h1>
            <p className="muted">Photos taken when someone fails to unlock a customer's phone. All users.</p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={load} data-testid="intruder-admin-refresh"><RefreshCw size={15} /> Refresh</button>
        </div>
        {msg && <div className="nk-banner ok" data-testid="intruder-msg"><Info size={18} /> <span>{msg}</span></div>}
        {loading ? <div className="spinner" data-testid="admin-intruder-loading" /> : !data?.items?.length ? (
          <p className="muted" data-testid="admin-intruder-empty" style={{ textAlign: "center", padding: "30px 0" }}>No intruder captures reported yet.</p>
        ) : (
          <div className="nk-cardgrid">
            {data.items.map((ev) => (
              <div key={ev.id} data-testid={`admin-intruder-${ev.id}`} className="glass" style={{ padding: 14, borderRadius: 14 }}>
                {ev.has_photo || ev.has_photo_back ? (
                  <div style={{ display: "grid", gridTemplateColumns: ev.has_photo && ev.has_photo_back ? "1fr 1fr" : "1fr", gap: 6 }}>
                    {ev.has_photo && <div><LazyPhoto url={`/admin/intruder-events/${ev.id}/photo`} alt="Intruder front camera" whole testid={`admin-intruder-photo-${ev.id}`} style={{ width: "100%", height: 300, borderRadius: 12 }} />{ev.has_photo_back && <div className="muted" style={{ fontSize: 11.5, textAlign: "center", marginTop: 3 }}>Front camera</div>}</div>}
                    {ev.has_photo_back && <div><LazyPhoto url={`/admin/intruder-events/${ev.id}/photo-back`} alt="Intruder back camera" whole testid={`admin-intruder-photo-back-${ev.id}`} style={{ width: "100%", height: 300, borderRadius: 12 }} />{ev.has_photo && <div className="muted" style={{ fontSize: 11.5, textAlign: "center", marginTop: 3 }}>Back camera</div>}</div>}
                  </div>
                ) : <div style={{ height: 300, borderRadius: 12, background: "rgba(127,127,127,.12)", display: "grid", placeItems: "center" }} className="muted">No photo</div>}
                <div style={{ fontWeight: 700, marginTop: 10, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}><ShieldAlert size={15} color="#e92546" /> {ev.attempt_count} attempts · {ev.device_name}{ev.triggered_lock && <span className="pill pill-danger" style={{ padding: "1px 7px" }}><Lock size={11} /> locked</span>}</div>
                <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>Owner: {ev.owner_name || "—"} {ev.owner_phone ? `· ${ev.owner_phone}` : ""}</div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{dt(ev.created_at)}</div>
                {ev.last_share && (
                  <button type="button" onClick={() => openLog(ev)} className="pill pill-info" style={{ marginTop: 8, border: 0, cursor: "pointer" }} data-testid={`intruder-shared-${ev.id}`}>
                    <History size={12} /> Shared on {dt(ev.last_share.at)} to {ev.last_share.to_masked}{ev.shares_count > 1 ? ` (+${ev.shares_count - 1})` : ""}
                  </button>
                )}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                  {ev.latitude != null
                    ? <a className="btn btn-ghost btn-sm" href={`https://maps.google.com/?q=${ev.latitude},${ev.longitude}`} target="_blank" rel="noreferrer" data-testid={`intruder-loc-${ev.id}`}><MapPin size={14} /> See location</a>
                    : <span className="muted" style={{ fontSize: 11.5, alignSelf: "center" }}>No location sent by the phone</span>}
                  {superAdmin && <button className="btn btn-primary btn-sm" onClick={() => openShare(ev)} data-testid={`intruder-share-${ev.id}`}><Send size={14} /> Share with customer</button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {share && (
        <AdminModal title="Share with customer" sub={share.preview ? `Owner: ${share.preview.owner_name || "—"} · registered mobile ${share.preview.owner_number || "not saved"}` : "Loading…"} onClose={() => setShare(null)} testid="share-modal" width={520}>
          {!share.preview ? (err ? <p style={{ color: "var(--danger)" }}>{err}</p> : <div className="spinner" />) : (
            <form onSubmit={send}>
              <button type="button" className={`nk-check${form.verified ? " on" : ""}`} style={{ width: "100%", marginBottom: 12 }} onClick={() => setForm({ ...form, verified: !form.verified })} aria-pressed={form.verified} data-testid="share-verified">
                <span className="box">{form.verified && "✓"}</span>
                <span><b>I have verified that this person is the owner</b><small>Share only after you are sure. This is saved with your name.</small></span>
              </button>
              <div className="grid grid-2">
                <div className="field"><label>How verified</label>
                  <select className="input" value={form.how_verified} onChange={(e) => setForm({ ...form, how_verified: e.target.value })} data-testid="share-how">{HOW.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
                <div className="field"><label>WhatsApp number (10 digits)</label>
                  <input className="input" inputMode="numeric" value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value.replace(/\D/g, "").slice(0, 10) })} required data-testid="share-number"
                    style={form.number && !validNumber(form.number) ? { borderColor: "var(--danger)" } : undefined} />
                  {form.number && !validNumber(form.number) && <small style={{ color: "var(--danger)", fontSize: 12 }}>Enter a valid 10-digit mobile number.</small>}</div>
              </div>
              <div className="field"><label>Note (optional)</label><input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={300} placeholder="Called from the registered number at 6:40 pm" data-testid="share-note" /></div>
              <div className="field"><label>Message the customer gets</label>
                <pre className="glass" style={{ padding: 12, borderRadius: 12, whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13, margin: 0 }} data-testid="share-preview">{share.preview.message}</pre>
                <small className="muted" style={{ display: "block", marginTop: 6, fontSize: 12 }}>The photo is not sent as a file. The private link stops working after 72 hours and you can switch it off any time.{" "}
                  {share.preview.whatsapp_live ? "Sent from the server." : "The WhatsApp service is not live, so your own WhatsApp opens with this message."}</small></div>
              {share.preview.shares_left <= 0 && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }}>This capture has already been shared 5 times.</p>}
              {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="share-error">{err}</p>}
              <div style={{ display: "flex", gap: 10 }}>
                <button type="button" className="btn btn-ghost" onClick={() => setShare(null)} data-testid="share-cancel">Cancel</button>
                <button className="btn btn-primary" style={{ flex: 1, justifyContent: "center", background: canSend ? "#25D366" : undefined, borderColor: canSend ? "#25D366" : undefined }} disabled={!canSend || busy} data-testid="share-send"><MessageCircle size={16} /> {busy ? "Sending…" : "Send on WhatsApp"}</button>
              </div>
            </form>
          )}
        </AdminModal>
      )}

      {log && (
        <AdminModal title="Share log" sub={`${log.ev.device_name} · ${log.ev.owner_name || ""}`} onClose={() => setLog(null)} testid="share-log-modal" width={520}>
          {log.items === null ? <div className="spinner" /> : log.items.length === 0 ? <p className="muted">Not shared yet.</p> : log.items.map((s) => (
            <div className="nk-ledger-row" key={s.id} data-testid={`share-row-${s.id}`}>
              <div className="what"><b>To {s.to_masked}</b><small>{s.how_verified} · by {s.admin_name || "—"}</small><small>{dt(s.created_at)}{s.note ? ` · ${s.note}` : ""}</small></div>
              <div className="amt"><span className={`pill ${RESULT[s.result]?.[1] || "pill-muted"}`}>{RESULT[s.result]?.[0] || s.result}</span>
                <small>{s.revoked ? "Link switched off" : s.active ? "Link active" : "Link expired"}</small>
                {s.active && superAdmin && <div><button className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} onClick={() => revoke(s)} data-testid={`share-revoke-${s.id}`}><Ban size={13} /> Switch off link</button></div>}</div>
            </div>
          ))}
        </AdminModal>
      )}
    </div>
  );
}
