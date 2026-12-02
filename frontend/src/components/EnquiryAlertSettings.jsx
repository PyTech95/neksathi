// Super Admin: where new website enquiries are sent (email and WhatsApp), and
// the WhatsApp number visitors chat with. Shown on the Enquiries page.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import AdminModal from "@/components/AdminModal";
import { BellRing, Mail, MessageCircle, Plus, Send, X, CheckCircle2, AlertTriangle } from "lucide-react";

const pretty = (d) => (d && d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : d || "");
const fill = (list, n) => (list.length ? list : [""]).slice(0, n);

function ListInput({ values, onChange, max, placeholder, type, testid, addLabel }) {
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {values.map((v, i) => (
        <div key={i} style={{ display: "flex", gap: 8 }}>
          <input className="input" style={{ flex: 1, minWidth: 0 }} type={type} value={v} placeholder={placeholder} data-testid={`${testid}-${i}`}
            inputMode={type === "tel" ? "numeric" : undefined} onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))} />
          {values.length > 1 && (
            <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 8 }} aria-label="Remove" onClick={() => onChange(values.filter((_, j) => j !== i))} data-testid={`${testid}-remove-${i}`}><X size={15} /></button>
          )}
        </div>
      ))}
      {values.length < max && (
        <button type="button" className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} onClick={() => onChange([...values, ""])} data-testid={`${testid}-add`}><Plus size={14} /> {addLabel}</button>
      )}
    </div>
  );
}

const Ready = ({ ok, okText, badText, to, testid }) => (
  <p style={{ fontSize: 12.5, margin: "6px 0 0", color: ok ? "var(--ok)" : "var(--warn)", display: "flex", gap: 6, alignItems: "flex-start" }} data-testid={testid}>
    {ok ? <CheckCircle2 size={14} style={{ flex: "0 0 auto", marginTop: 1 }} /> : <AlertTriangle size={14} style={{ flex: "0 0 auto", marginTop: 1 }} />}
    <span>{ok ? okText : badText}{!ok && to && <> <Link to={to} className="nav-link" style={{ display: "inline", padding: 0 }}>Open OTP settings</Link></>}</span>
  </p>
);

export default function EnquiryAlertSettings() {
  const [s, setS] = useState(null);
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [test, setTest] = useState(null);

  const load = useCallback(() => api.get("/admin/settings/enquiry-alerts").then((r) => setS(r.data)).catch(() => setS(false)), []);
  useEffect(() => { load(); }, [load]);
  if (s === null || s === false) return null;

  const open = () => {
    setErr(""); setTest(null);
    setEdit({ emails: fill(s.emails, 5), whatsapp: fill(s.whatsapp.map(pretty), 3), email_on: s.email_on, whatsapp_on: s.whatsapp_on, chat_number: pretty(s.chat_number) });
  };
  const save = async () => {
    setBusy(true); setErr(""); setTest(null);
    try {
      const r = await api.put("/admin/settings/enquiry-alerts", { ...edit, emails: edit.emails.map((x) => x.trim()).filter(Boolean), whatsapp: edit.whatsapp.map((x) => x.trim()).filter(Boolean) });
      setS(r.data); setEdit(null);
    } catch (e) { setErr(e?.response?.data?.detail || "Could not save. Check the addresses and numbers."); }
    finally { setBusy(false); }
  };
  const sendTest = async () => {
    setBusy(true); setTest(null);
    try { setTest((await api.post("/admin/settings/enquiry-alerts/test")).data); } catch { setTest({ email_text: "could not be checked", whatsapp_text: "could not be checked" }); }
    finally { setBusy(false); }
  };

  const mailOn = s.email_on && s.emails.length > 0;
  const waOn = s.whatsapp_on && s.whatsapp.length > 0;
  const nothing = !mailOn && !waOn;
  const chat = s.chat_number || s.whatsapp[0] || "";
  const where = [
    mailOn && `${s.emails.join(", ")}${s.email_ready ? "" : " (email is not set up on the server)"}`,
    waOn && `WhatsApp ${s.whatsapp.map(pretty).join(", ")}${s.whatsapp_ready ? "" : " (WhatsApp sending is not set up)"}`,
  ].filter(Boolean).join(" · ");

  return (
    <>
      <div className="glass card-pad" style={{ padding: 16, marginBottom: 16, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", borderColor: nothing ? "rgba(245,165,36,.5)" : undefined }} data-testid="enq-alerts-card">
        <BellRing size={20} color={nothing ? "var(--warn)" : "#e92546"} style={{ flex: "0 0 auto" }} />
        <div style={{ flex: 1, minWidth: 200 }}>
          <b style={{ fontSize: 14.5 }}>Where new enquiries are sent</b>
          <div className="muted" style={{ fontSize: 13, marginTop: 2, wordBreak: "break-word" }} data-testid="enq-alerts-summary">
            {nothing ? "Nowhere yet. New enquiries only show on this page. Add your email and WhatsApp number." : where}
          </div>
          <div style={{ fontSize: 12.5, marginTop: 4, color: chat ? "var(--muted)" : "var(--warn)" }} data-testid="enq-alerts-chat">
            {chat ? `Website WhatsApp chat: ${pretty(chat)}` : "No WhatsApp number for the website yet, so its WhatsApp buttons stay hidden."}
          </div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={open} data-testid="enq-alerts-change">{nothing ? "Set up" : "Change"}</button>
      </div>

      {edit && (
        <AdminModal title="Where new enquiries are sent" sub="Job, general, Contact page and Partner enquiries from the website. They always show on the Enquiries page too." onClose={() => setEdit(null)} testid="enq-alerts-modal" width={560}>
          <div className="field">
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", color: "var(--text)", fontSize: 14, marginBottom: 0 }}>
              <input type="checkbox" checked={edit.email_on} onChange={(e) => setEdit({ ...edit, email_on: e.target.checked })} data-testid="enq-email-on" />
              <Mail size={15} /> <b>Send an email</b>
            </label>
            <div style={{ marginTop: 8 }}>
              <ListInput values={edit.emails} onChange={(emails) => setEdit({ ...edit, emails })} max={5} type="email" placeholder="you@example.com" testid="enq-email" addLabel="Add another email" />
            </div>
            <Ready ok={s.email_ready} okText="Email on the server: ready." badText="Email is not set up on the server yet (SMTP settings in backend/.env), so no email can go out. Ask your developer." testid="enq-email-ready" />
          </div>

          <div className="field">
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", color: "var(--text)", fontSize: 14, marginBottom: 0 }}>
              <input type="checkbox" checked={edit.whatsapp_on} onChange={(e) => setEdit({ ...edit, whatsapp_on: e.target.checked })} data-testid="enq-wa-on" />
              <MessageCircle size={15} /> <b>Send a WhatsApp message</b>
            </label>
            <div style={{ marginTop: 8 }}>
              <ListInput values={edit.whatsapp} onChange={(whatsapp) => setEdit({ ...edit, whatsapp })} max={3} type="tel" placeholder="10-digit mobile" testid="enq-wa" addLabel="Add another number" />
            </div>
            <Ready ok={s.whatsapp_ready} okText="WhatsApp sending: ready. Each alert is a paid WhatsApp message through MSG91."
              badText="WhatsApp sending is not set up: add the MSG91 WhatsApp number and an approved template." to="/admin/otp-settings" testid="enq-wa-ready" />
          </div>

          <div className="field">
            <label htmlFor="enq-chat">Website "Chat on WhatsApp" number</label>
            <input id="enq-chat" className="input" type="tel" inputMode="numeric" value={edit.chat_number} placeholder="10-digit mobile" onChange={(e) => setEdit({ ...edit, chat_number: e.target.value })} data-testid="enq-chat" />
            <small className="muted" style={{ fontSize: 12, display: "block", marginTop: 5, lineHeight: 1.45 }}>Visitors chat with this number from the website's green button ("Just chat on WhatsApp" and "Also send it on WhatsApp"). Free: the visitor sends the message from their own WhatsApp. Leave empty to use the first WhatsApp number above.</small>
          </div>

          {err && <p style={{ color: "var(--danger)", fontSize: 13, margin: "0 0 10px" }} data-testid="enq-alerts-error">{err}</p>}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" onClick={save} disabled={busy} data-testid="enq-alerts-save">{busy ? "Saving…" : "Save"}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </AdminModal>
      )}

      {!edit && !nothing && (
        <div style={{ margin: "-6px 0 16px", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={sendTest} disabled={busy} data-testid="enq-alerts-test"><Send size={14} /> {busy ? "Sending…" : "Send a test alert"}</button>
          {test && <span className="muted" style={{ fontSize: 13 }} data-testid="enq-alerts-test-result">Email: {test.email_text}. WhatsApp: {test.whatsapp_text}.</span>}
        </div>
      )}
    </>
  );
}
