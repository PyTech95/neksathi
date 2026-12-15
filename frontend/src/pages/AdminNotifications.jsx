// Admin → Notification settings: every message Nek Sathi sends, in one list.
// For each one the admin ticks where it goes: the app (push) and WhatsApp. A tick
// works at once. On the same page: the WhatsApp gateway (MSG91) the messages go
// through, a test message, and the last WhatsApp messages sent.
import { useCallback, useEffect, useState } from "react";
import { BellRing, MessageCircle, Smartphone, Mail, Save, Loader2, CheckCircle2, AlertTriangle, Send, Lock, History } from "lucide-react";
import api from "@/lib/api";

const errText = (e, fallback) => { const d = e?.response?.data?.detail; return typeof d === "string" ? d : fallback; };
const when = (d) => (d ? new Date(d).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const WHO = { customer: "Customer", distributor: "Distributor", admin: "Admin", family: "Family", "customer and family": "Customer and family" };
const STATUS = { sent: ["Sent", "pill-ok"], mock: ["Not sent (gateway not set)", "pill-muted"], failed: ["Failed", "pill-danger"], off: ["Switched off", "pill-muted"] };
const box = { width: 20, height: 20, accentColor: "#e92546", cursor: "pointer" };

export default function AdminNotifications() {
  const [data, setData] = useState(null);
  const [note, setNote] = useState(null);          // {ok, text}
  const [busy, setBusy] = useState("");
  const [gw, setGw] = useState({ authkey: "", number: "", template: "", namespace: "", lang: "" });
  const [phone, setPhone] = useState("");
  const [log, setLog] = useState(null);

  const loadLog = useCallback(() => api.get("/admin/notify-rules/log?limit=30").then((r) => setLog(r.data.items || [])).catch(() => setLog([])), []);
  const fill = (d) => { setData(d); const g = d.gateway || {}; setGw({ authkey: "", number: g.number || "", template: g.template || "", namespace: g.namespace || "", lang: g.lang || "en" }); };
  useEffect(() => { api.get("/admin/notify-rules").then((r) => fill(r.data)).catch((e) => setNote({ ok: false, text: errText(e, "Could not load the settings.") })); loadLog(); }, [loadLog]);

  // A tick is saved at once and works from the next message.
  const tick = async (item, field) => {
    const next = !item[field];
    setBusy(`${field}-${item.key}`); setNote(null);
    setData((d) => ({ ...d, groups: d.groups.map((g) => ({ ...g, items: g.items.map((i) => (i.key === item.key ? { ...i, [field]: next } : i)) })) }));
    try {
      const r = (await api.put("/admin/notify-rules", { rules: { [item.key]: { [field]: next } } })).data;
      setData((d) => ({ ...d, groups: r.groups, updated_at: r.updated_at, updated_by: r.updated_by }));
      setNote({ ok: true, text: `Saved. "${item.name}": ${{ app: "app notification", whatsapp: "WhatsApp", email: "email" }[field] || field} is ${next ? "on" : "off"}.` });
    } catch (e) {
      setData((d) => ({ ...d, groups: d.groups.map((g) => ({ ...g, items: g.items.map((i) => (i.key === item.key ? { ...i, [field]: !next } : i)) })) }));
      setNote({ ok: false, text: errText(e, "Could not save. Please try again.") });
    } finally { setBusy(""); }
  };
  const saveGateway = async (e) => {
    e.preventDefault(); setBusy("gw"); setNote(null);
    try {
      const g = (await api.put("/admin/notify-rules/whatsapp", gw)).data;
      setData((d) => ({ ...d, gateway: g, whatsapp_live: g.live })); setGw((x) => ({ ...x, authkey: "" }));
      setNote({ ok: true, text: g.live ? "Saved. WhatsApp is live: ticked messages are sent now." : "Saved. WhatsApp is not live yet: the auth key, the number and the template are all needed." });
    } catch (e2) { setNote({ ok: false, text: errText(e2, "Could not save the gateway.") }); }
    finally { setBusy(""); }
  };
  const sendTest = async () => {
    setBusy("test"); setNote(null);
    try {
      const r = (await api.post("/admin/notify-rules/test", { phone })).data;
      setNote(r.status === "sent" ? { ok: true, text: `Test message handed to the gateway for ${phone}. It should arrive on WhatsApp in a minute.` }
        : r.status === "mock" ? { ok: false, text: "Not sent: the WhatsApp gateway is not set yet. Fill the boxes above and save." }
          : { ok: false, text: "The gateway refused the message. Check the auth key, the number and the template name." });
      loadLog();
    } catch (e) { setNote({ ok: false, text: errText(e, "Could not send the test message.") }); }
    finally { setBusy(""); }
  };

  const g = data?.gateway || {};
  const count = (data?.groups || []).reduce((n, x) => n + x.items.length, 0);
  return (
    <div className="page" data-testid="admin-notifications-page">
      <div className="container-nk">
        <h1 style={{ fontSize: 32, marginBottom: 4 }}><BellRing size={26} style={{ verticalAlign: "-4px" }} /> Notification <span className="neon">settings</span></h1>
        <p className="muted" style={{ marginBottom: 18 }}>Every message Nek Sathi sends is in this list{count ? ` (${count} kinds)` : ""}. Tick where each one goes: the app, WhatsApp or email. A tick works at once. Email reaches only users who have a verified email and keep email on in their Settings.</p>

        {note && <div className="nk-banner" style={{ marginBottom: 14, borderColor: note.ok ? "rgba(16,185,129,.5)" : "rgba(255,59,92,.5)" }} role="status" data-testid="nr-note">{note.ok ? <CheckCircle2 size={18} color="#10b981" /> : <AlertTriangle size={18} color="#ff3b5c" />}<span>{note.text}</span></div>}
        {!data && !note && <div className="spinner" />}

        {data && (
          <>
            {/* ------------------------------------------------------------ the WhatsApp gateway */}
            <div className="glass card-pad" style={{ padding: 20, marginBottom: 18 }} data-testid="nr-gateway">
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
                <h2 style={{ fontSize: 19 }}><MessageCircle size={18} style={{ verticalAlign: "-3px" }} /> WhatsApp gateway (MSG91)</h2>
                <span className={`pill ${g.live ? "pill-ok" : "pill-danger"}`} data-testid="nr-live">{g.live ? "WhatsApp is live" : "WhatsApp is not set"}</span>
              </div>
              <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>{g.live ? "Messages ticked for WhatsApp are sent through this account." : "Until this is filled, WhatsApp messages are not sent (they are only listed at the bottom of this page). App notifications work without it."} The template must be approved in MSG91 as a text template whose body is one variable, <b>{"{{1}}"}</b>: the whole message goes in it.</p>
              <form onSubmit={saveGateway} style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 230px), 1fr))" }}>
                <div className="field" style={{ margin: 0 }}><label htmlFor="nr-key">MSG91 auth key</label><input id="nr-key" className="input" type="password" autoComplete="off" value={gw.authkey} onChange={(e) => setGw({ ...gw, authkey: e.target.value })} placeholder={g.authkey_set ? `Saved (${g.authkey}). Empty = keep it` : "Paste the auth key"} data-testid="nr-gw-key" /></div>
                <div className="field" style={{ margin: 0 }}><label htmlFor="nr-num">WhatsApp Business number</label><input id="nr-num" className="input" inputMode="numeric" value={gw.number} onChange={(e) => setGw({ ...gw, number: e.target.value })} placeholder="919876543210" data-testid="nr-gw-number" /></div>
                <div className="field" style={{ margin: 0 }}><label htmlFor="nr-tpl">Template name</label><input id="nr-tpl" className="input" value={gw.template} onChange={(e) => setGw({ ...gw, template: e.target.value })} placeholder="e.g. neksathi_alert" data-testid="nr-gw-template" /></div>
                <div className="field" style={{ margin: 0 }}><label htmlFor="nr-ns">Namespace (if MSG91 shows one)</label><input id="nr-ns" className="input" value={gw.namespace} onChange={(e) => setGw({ ...gw, namespace: e.target.value })} data-testid="nr-gw-namespace" /></div>
                <div className="field" style={{ margin: 0 }}><label htmlFor="nr-lang">Template language code</label><input id="nr-lang" className="input" value={gw.lang} onChange={(e) => setGw({ ...gw, lang: e.target.value })} placeholder="en" data-testid="nr-gw-lang" /></div>
                <div style={{ display: "flex", alignItems: "flex-end" }}><button className="btn btn-primary" style={{ width: "100%" }} disabled={busy === "gw"} data-testid="nr-gw-save">{busy === "gw" ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Save gateway</button></div>
              </form>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14, alignItems: "center" }}>
                <input className="input" style={{ flex: "1 1 200px", maxWidth: 260 }} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Your mobile number" aria-label="Mobile number for the test message" data-testid="nr-test-phone" />
                <button type="button" className="btn btn-ghost" disabled={busy === "test" || phone.replace(/\D/g, "").length < 10} onClick={sendTest} data-testid="nr-test-send">{busy === "test" ? <Loader2 size={15} className="spin" /> : <Send size={15} />} Send a test message</button>
              </div>
            </div>

            {/* ------------------------------------------------------------ the list */}
            {data.groups.map((grp) => (
              <div key={grp.title} className="glass card-pad" style={{ padding: 20, marginBottom: 18 }} data-testid={`nr-group-${grp.title}`}>
                <h2 style={{ fontSize: 19, marginBottom: 4 }}>{grp.title}</h2>
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 48px 76px 56px", gap: "0 6px", alignItems: "center" }}>
                  <span />
                  <span className="muted" style={{ fontSize: 12, fontWeight: 700, textAlign: "center" }}><Smartphone size={13} style={{ verticalAlign: "-2px" }} /> App</span>
                  <span className="muted" style={{ fontSize: 12, fontWeight: 700, textAlign: "center" }}><MessageCircle size={13} style={{ verticalAlign: "-2px" }} /> WhatsApp</span>
                  <span className="muted" style={{ fontSize: 12, fontWeight: 700, textAlign: "center" }}><Mail size={13} style={{ verticalAlign: "-2px" }} /> Email</span>
                  {grp.items.map((it) => (
                    <div key={it.key} style={{ display: "contents" }} data-testid={`nr-row-${it.key}`}>
                      <div style={{ padding: "11px 0", borderTop: "1px solid var(--panel-brd)", minWidth: 0 }}>
                        <b style={{ fontSize: 14.5 }}>{it.name}</b> <span className="chip" style={{ fontSize: 11, marginLeft: 4 }}>{WHO[it.to] || it.to}</span>
                        <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{it.about}</div>
                      </div>
                      <div style={{ padding: "11px 0", borderTop: "1px solid var(--panel-brd)", textAlign: "center", alignSelf: "stretch", display: "grid", placeItems: "center" }}>
                        {it.locked
                          ? <span title="Always on: a message about someone in danger is never switched off" style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 11.5, fontWeight: 700 }} data-testid={`nr-locked-${it.key}`}><Lock size={12} /> Always</span>
                          : <input type="checkbox" style={box} checked={!!it.app} disabled={busy === `app-${it.key}`} onChange={() => tick(it, "app")} aria-label={`${it.name}: app notification`} data-testid={`nr-app-${it.key}`} />}
                      </div>
                      <div style={{ padding: "11px 0", borderTop: "1px solid var(--panel-brd)", textAlign: "center", alignSelf: "stretch", display: "grid", placeItems: "center" }}>
                        {it.whatsapp_possible
                          ? <input type="checkbox" style={box} checked={!!it.whatsapp} disabled={busy === `whatsapp-${it.key}`} onChange={() => tick(it, "whatsapp")} aria-label={`${it.name}: WhatsApp`} data-testid={`nr-wa-${it.key}`} />
                          : <span className="muted" title="There is no WhatsApp message for this one">—</span>}
                      </div>
                      <div style={{ padding: "11px 0", borderTop: "1px solid var(--panel-brd)", textAlign: "center", alignSelf: "stretch", display: "grid", placeItems: "center" }}>
                        <input type="checkbox" style={box} checked={!!it.email} disabled={busy === `email-${it.key}`} onChange={() => tick(it, "email")} aria-label={`${it.name}: email`} data-testid={`nr-email-${it.key}`} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {data.updated_at && <p className="muted" style={{ fontSize: 12.5, marginBottom: 18 }} data-testid="nr-updated">Last changed {when(data.updated_at)}{data.updated_by ? ` by ${data.updated_by}` : ""}.</p>}

            {/* ------------------------------------------------------------ what went out */}
            <div className="glass card-pad" style={{ padding: 20 }} data-testid="nr-log">
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
                <h2 style={{ fontSize: 19 }}><History size={18} style={{ verticalAlign: "-3px" }} /> Last WhatsApp messages</h2>
                <button type="button" className="btn btn-ghost btn-sm" onClick={loadLog} data-testid="nr-log-refresh">Refresh</button>
              </div>
              {log && log.length === 0 && <div className="muted" style={{ fontSize: 13.5 }}>No WhatsApp message yet.</div>}
              <div style={{ display: "grid", gap: 8 }}>
                {(log || []).map((m) => {
                  const st = STATUS[m.status] || [m.status, "pill-muted"];
                  return (
                    <div key={m.id} className="glass" style={{ padding: "10px 12px", borderRadius: 12 }} data-testid="nr-log-row">
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12.5 }}>
                        <span className={`pill ${st[1]}`}>{st[0]}</span><b>{m.to}</b>{m.event ? <span className="muted">{m.event}</span> : null}<span className="muted" style={{ marginLeft: "auto" }}>{when(m.at)}</span>
                      </div>
                      <div style={{ fontSize: 13.5, marginTop: 4, overflowWrap: "anywhere" }}>{m.text}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
