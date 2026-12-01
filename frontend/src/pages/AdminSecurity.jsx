// Security and activity (Super Admin): what every admin did, who signed in,
// warnings about weak set-ups, and the OTP switch for admin login.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { dt, errText } from "@/lib/money";
import { ShieldCheck, History, LogIn, AlertTriangle, Info, Search, Mail, CheckCircle2, XCircle } from "lucide-react";

const TABS = [["activity", "Activity log"], ["logins", "Sign-ins"], ["safety", "Safety settings"]];
const PAGE = 50;

function detailText(d) {
  const e = Object.entries(d || {});
  if (!e.length) return "";
  return e.map(([k, v]) => `${k.replace(/_/g, " ")}: ${Array.isArray(v) ? v.join(", ") : v}`).join(" · ");
}

export default function AdminSecurity() {
  const [tab, setTab] = useState("activity");
  const [log, setLog] = useState(null);
  const [q, setQ] = useState("");
  const [actor, setActor] = useState("");
  const [logins, setLogins] = useState(null);
  const [ov, setOv] = useState(null);
  const [step, setStep] = useState(null);      // null | "code"
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const loadLog = useCallback(async (skip = 0) => {
    const p = new URLSearchParams({ limit: PAGE, skip });
    if (q) p.set("q", q);
    if (actor) p.set("actor_id", actor);
    try {
      const r = (await api.get(`/admin/audit?${p.toString()}`)).data;
      setLog((old) => (skip ? { ...r, items: [...(old?.items || []), ...r.items] } : r));
    } catch (e) { setLog({ items: [], total: 0, actors: [] }); setErr(errText(e, "Could not load the activity log.")); }
  }, [q, actor]);
  const loadOv = useCallback(() => api.get("/admin/security/overview").then((r) => setOv(r.data)).catch(() => {}), []);
  useEffect(() => { loadLog(0); }, [loadLog]);
  useEffect(() => { loadOv(); api.get("/admin/security/logins?limit=150").then((r) => setLogins(r.data.items)).catch(() => setLogins([])); }, [loadOv]);

  const startOtp = async () => {
    setBusy(true); setErr(""); setMsg("");
    try { const r = (await api.post("/admin/security/login-otp/start")).data; setStep("code"); setCode(""); setMsg(`We sent a test code to ${r.sent_to}. Enter it to switch the OTP on.`); }
    catch (e) { setErr(errText(e, "Could not send the test code.")); }
    finally { setBusy(false); }
  };
  const enableOtp = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { await api.post("/admin/security/login-otp/enable", { code }); setStep(null); setMsg("OTP at admin login is ON. Every admin now needs the code from their email to sign in."); loadOv(); }
    catch (e2) { setErr(errText(e2, "The code is not correct.")); }
    finally { setBusy(false); }
  };
  const disableOtp = async () => {
    if (!window.confirm("Switch OFF the OTP at admin login? A password alone will open the admin panel again.")) return;
    setBusy(true); setErr("");
    try { await api.post("/admin/security/login-otp/disable"); setMsg("OTP at admin login is OFF."); loadOv(); }
    catch (e) { setErr(errText(e, "Could not change.")); }
    finally { setBusy(false); }
  };
  const danger = (ov?.warnings || []).filter((w) => w.level === "danger").length;

  return (
    <div className="page" data-testid="admin-security-page">
      <div className="container-nk" style={{ maxWidth: 980 }}>
        <h1 className="nk-title" style={{ marginBottom: 6 }}><ShieldCheck size={26} /> <span>Security and <span className="neon">activity</span></span></h1>
        <p className="muted" style={{ marginBottom: 14 }}>See what every admin changed, who signed in, and keep the admin panel safe.</p>
        <div className="admin-seg" style={{ marginBottom: 16, display: "inline-flex" }}>
          {TABS.map(([k, label]) => <button key={k} type="button" className={tab === k ? "on" : ""} onClick={() => { setTab(k); setErr(""); }} data-testid={`sec-tab-${k}`}>{label}{k === "safety" && danger ? ` (${danger})` : ""}</button>)}
        </div>
        {msg && <div className="nk-banner ok" data-testid="sec-msg"><Info size={18} /> <span>{msg}</span></div>}
        {err && <div className="nk-banner danger" data-testid="sec-error"><AlertTriangle size={18} /> <span>{err}</span></div>}

        {tab === "activity" && (
          <div className="glass card-pad" style={{ padding: 18 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
              <div style={{ position: "relative", flex: "1 1 240px", maxWidth: 380 }}>
                <Search size={16} style={{ position: "absolute", left: 14, top: 14 }} className="muted" />
                <input className="input" style={{ paddingLeft: 40 }} placeholder="Search action, admin or name" value={q} onChange={(e) => setQ(e.target.value)} data-testid="audit-search" />
              </div>
              <select className="input" style={{ maxWidth: 220 }} value={actor} onChange={(e) => setActor(e.target.value)} data-testid="audit-actor">
                <option value="">Every admin</option>
                {(log?.actors || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
            {!log ? <div className="spinner" /> : log.items.length === 0 ? <p className="muted" style={{ padding: "14px 4px" }} data-testid="audit-empty">Nothing yet. Every change made in the admin panel will show here.</p> : (
              <>
                {log.items.map((a) => (
                  <div className="nk-ledger-row" key={a.id} data-testid={`audit-${a.id}`}>
                    <div className="what">
                      <b>{a.action}{a.target_name ? `: ${a.target_name}` : ""}</b>
                      {detailText(a.detail) && <small>{detailText(a.detail)}</small>}
                      <small>{dt(a.created_at)}</small>
                    </div>
                    <div className="amt"><b style={{ fontSize: 13.5 }}>{a.actor_name}</b><small>{a.actor_title || "Admin"}</small></div>
                  </div>
                ))}
                {log.items.length < log.total && <button className="btn btn-ghost btn-block" style={{ marginTop: 10 }} onClick={() => loadLog(log.items.length)} data-testid="audit-more">Show more ({log.total - log.items.length} left)</button>}
              </>
            )}
          </div>
        )}

        {tab === "logins" && (
          <div className="glass card-pad" style={{ padding: 18 }} data-testid="logins-list">
            {!logins ? <div className="spinner" /> : logins.length === 0 ? <p className="muted">No admin sign-ins recorded yet.</p> : logins.map((r) => (
              <div className="nk-ledger-row" key={r.id}>
                <div className="what"><b className="nk-inline">{r.ok ? <CheckCircle2 size={15} color="#10b981" /> : <XCircle size={15} color="#e92546" />} {r.name || r.email}</b>
                  <small>{r.email} · {r.step === "otp" ? "email code" : "password"}{r.ip ? ` · from ${r.ip}` : ""}</small><small style={{ overflowWrap: "anywhere" }}>{r.agent}</small></div>
                <div className="amt"><span className={`pill ${r.ok ? "pill-ok" : "pill-danger"}`}>{r.ok ? "Signed in" : "Failed"}</span><small>{dt(r.created_at)}</small></div>
              </div>
            ))}
          </div>
        )}

        {tab === "safety" && ov && (
          <>
            {(ov.warnings || []).map((w, i) => (
              <div key={i} className={`nk-banner ${w.level === "danger" ? "danger" : w.level === "info" ? "ok" : ""}`} data-testid={`sec-warning-${w.code}`}>
                {w.level === "info" ? <Info size={18} /> : <AlertTriangle size={18} />}
                <span>{w.text}{w.code === "demo" && <> <Link to="/admin/users?status=" style={{ color: "var(--accent)", fontWeight: 700 }}>Open Users</Link> to suspend it.</>}{w.code === "password" && <> <Link to="/admin/team" style={{ color: "var(--accent)", fontWeight: 700 }}>Open Team</Link>.</>}</span>
              </div>
            ))}
            {(ov.warnings || []).length === 0 && <div className="nk-banner ok" data-testid="sec-all-good"><CheckCircle2 size={18} /> <span>No warnings. The admin panel set-up looks good.</span></div>}

            <div className="glass card-pad" style={{ padding: 22, marginTop: 6 }}>
              <h2 style={{ fontSize: 19, marginBottom: 6, display: "flex", gap: 8, alignItems: "center" }}><Mail size={19} /> OTP at admin login</h2>
              <p className="muted" style={{ fontSize: 13.5, marginBottom: 12 }}>With this ON, every admin types their password and then a 6-digit code sent to their email. A stolen password alone cannot open the admin panel. Customers and distributors are not affected.</p>
              <span className={`pill ${ov.login_otp ? "pill-ok" : "pill-muted"}`} data-testid="otp-state">{ov.login_otp ? "ON" : "OFF"}</span>
              {step === "code" ? (
                <form onSubmit={enableOtp} style={{ marginTop: 14, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div className="field" style={{ marginBottom: 0 }}><label>Test code from {ov.my_email}</label>
                    <input className="input" inputMode="numeric" style={{ maxWidth: 200, letterSpacing: 4 }} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} required data-testid="otp-test-code" /></div>
                  <button className="btn btn-primary" disabled={busy || code.length < 6} data-testid="otp-enable">Switch ON</button>
                  <button type="button" className="btn btn-ghost" onClick={() => setStep(null)}>Cancel</button>
                </form>
              ) : (
                <div style={{ marginTop: 14 }}>
                  {ov.login_otp
                    ? <button className="btn btn-ghost" disabled={busy} onClick={disableOtp} data-testid="otp-disable">Switch OFF</button>
                    : <button className="btn btn-primary" disabled={busy} onClick={startOtp} data-testid="otp-start">{busy ? "Sending…" : "Switch ON (sends a test code first)"}</button>}
                </div>
              )}
              <p className="muted" style={{ fontSize: 12.5, marginTop: 12 }}>The test makes sure emails really arrive, so nobody is locked out. Failed sign-ins today: {ov.failed_logins_today}.</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
