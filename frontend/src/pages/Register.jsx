import { useCallback, useState } from "react";
import LegalLine from "@/components/LegalLine";
import Copyright from "@/components/Copyright";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";
import api from "@/lib/api";
import { useOtpAutofill } from "@/lib/otpAutofill";
import { UserPlus, Gift, Check, Loader2, ArrowLeft } from "lucide-react";

export default function Register() {
  const { register } = useAuth();
  const { t } = useT();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const linkRef = (params.get("ref") || "").trim().toUpperCase();   // came from a friend's link
  const [refCode, setRefCode] = useState(linkRef);
  const ref = refCode.trim().toUpperCase();
  const [form, setForm] = useState({ name: "", email: "", phone: "", password: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  // Temporary OTP step. It lives only in component state, so backing out or
  // reopening the app returns to the normal Create Account form — nothing is
  // created until the number is verified.
  const [otpStep, setOtpStep] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [devCode, setDevCode] = useState(null);
  const [otpErr, setOtpErr] = useState("");

  const phoneDigits = form.phone;                 // stored as digits only (see setPhone)
  const phoneValid = phoneDigits.length === 10 && "6789".includes(phoneDigits[0]);
  const e164 = "+91" + phoneDigits;

  const setPhone = (e) => setForm((f) => ({ ...f, phone: e.target.value.replace(/\D/g, "").slice(0, 10) }));
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  // Step 1 — "Create Account": validate, send the OTP, move to the OTP step.
  // The account is NOT created here.
  const startSignup = async (e) => {
    e.preventDefault();
    setErr("");
    if (!phoneValid) { setErr(t("auth.reg.enterPhoneFirst")); return; }
    setBusy(true);
    try {
      const r = await api.post("/auth/signup/otp/request", { phone: e164 });
      setDevCode(r.data?.dev_code || null);
      setOtpCode(""); setOtpErr("");
      setOtpStep(true);
    } catch (ex) { setErr(ex?.response?.data?.detail || t("auth.otp.sendErr")); }
    finally { setBusy(false); }
  };

  const resend = async () => {
    setOtpErr("");
    try { const r = await api.post("/auth/signup/otp/request", { phone: e164 }); setDevCode(r.data?.dev_code || null); }
    catch (ex) { setOtpErr(ex?.response?.data?.detail || t("auth.otp.sendErr")); }
  };

  // Step 2 — verify the OTP, then create the account and go to the dashboard.
  const verifyAndCreate = async () => {
    setOtpErr("");
    if (otpCode.length !== 6) return;
    setBusy(true);
    try {
      await api.post("/auth/signup/otp/verify", { phone: e164, code: otpCode.trim() });
    } catch (ex) {
      setOtpErr(ex?.response?.data?.detail || t("auth.reg.verifyFailed"));
      setBusy(false);
      return;
    }
    try {
      await register({ ...form, email: form.email.trim(), phone: e164 });
      if (ref) { try { await api.post("/me/referral/apply", { code: ref }); } catch {} }
      nav("/dashboard");
    } catch (ex) {
      // Account creation failed (e.g. duplicate email/phone) — drop back to the
      // form and show why, instead of leaving the user stuck on the OTP screen.
      setOtpStep(false);
      setErr(ex?.response?.data?.detail || t("auth.reg.failed"));
    } finally { setBusy(false); }
  };

  // Auto-fill the OTP from the SMS while the code box is on screen.
  const onAutoCode = useCallback((code) => { setOtpCode(code); }, []);
  useOtpAutofill(otpStep, onAutoCode);

  // ---- Temporary OTP step ----
  if (otpStep) {
    return (
      <div className="page" data-testid="register-page">
        <div className="container-nk" style={{ maxWidth: 460 }}>
          <div className="glass card-pad fade-up" style={{ padding: 32 }} data-testid="signup-otp-step">
            <button type="button" className="nav-link" style={{ display: "inline-flex", marginBottom: 14, paddingLeft: 0 }} onClick={() => { setOtpStep(false); setOtpErr(""); }} data-testid="signup-otp-back"><ArrowLeft size={16} /> {t("auth.reg.back")}</button>
            <h1 style={{ fontSize: 26, marginBottom: 6 }}>{t("auth.reg.otpTitle")}</h1>
            <p className="muted" style={{ marginBottom: 16 }}>{t("auth.reg.otpSub")}</p>
            {devCode
              ? <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>{t("auth.otp.previewNote")} <b style={{ color: "#fff", letterSpacing: 2 }}>{devCode}</b></p>
              : <p className="muted" style={{ fontSize: 13 }}>{t("auth.reg.codeSentTo")}<b>{e164}</b></p>}
            <input className="input" style={{ letterSpacing: 6, fontWeight: 700, textAlign: "center", fontSize: 22 }} value={otpCode} onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="signup-otp-code" placeholder="••••••" inputMode="numeric" maxLength={6} autoComplete="one-time-code" autoFocus />
            {otpErr && <p style={{ color: "var(--danger)", fontSize: 13, marginTop: 10, marginBottom: 0 }} data-testid="signup-otp-error">{otpErr}</p>}
            <button className="btn btn-primary btn-block" style={{ marginTop: 16 }} onClick={verifyAndCreate} disabled={busy || otpCode.length !== 6} data-testid="signup-otp-confirm">
              {busy ? <Loader2 className="spin" size={17} /> : <Check size={17} />} {busy ? t("auth.reg.creating") : t("auth.reg.verifyCreate")}
            </button>
            <button type="button" className="btn btn-ghost btn-sm btn-block" style={{ marginTop: 10 }} onClick={resend} disabled={busy} data-testid="signup-otp-resend">{t("auth.otp.resend")}</button>
          </div>
          <Copyright />
        </div>
      </div>
    );
  }

  // ---- Create Account form ----
  return (
    <div className="page" data-testid="register-page">
      <div className="container-nk" style={{ maxWidth: 460 }}>
        <div className="glass card-pad fade-up" style={{ padding: 32 }}>
          <h1 style={{ fontSize: 30, marginBottom: 6 }}>{t("auth.reg.title1")} <span className="neon">{t("auth.reg.title2")}</span></h1>
          <p className="muted" style={{ marginBottom: 22 }}>{t("auth.reg.sub")}</p>
          {linkRef && ref === linkRef && <div className="glass" style={{ padding: 12, borderRadius: 12, marginBottom: 16, borderColor: "rgba(233,37,70,.4)", fontSize: 13 }} data-testid="ref-banner"><Gift size={14} style={{ verticalAlign: "-2px", color: "#ff5a74" }} /> {t("auth.reg.ref1")} <b>{ref}</b> {t("auth.reg.ref2")}</div>}
          <form onSubmit={startSignup}>
            <div className="field">
              <label>{t("auth.reg.fullName")}</label>
              <input className="input" value={form.name} onChange={set("name")} required data-testid="register-name" placeholder="Sunil Kumar" />
            </div>
            <div className="field">
              <label>{t("auth.reg.email")}</label>
              <input className="input" type="email" value={form.email} onChange={set("email")} required data-testid="register-email" placeholder="you@example.com" autoComplete="email" />
            </div>
            <div className="field">
              <label>{t("auth.reg.phone")}</label>
              <input className="input" value={form.phone} onChange={setPhone} required data-testid="register-phone" placeholder={t("auth.reg.phonePh")} inputMode="numeric" maxLength={10} autoComplete="tel-national" />
            </div>
            <div className="field">
              <label>{t("auth.reg.password")}</label>
              <input className="input" type="password" value={form.password} onChange={set("password")} required minLength={6} data-testid="register-password" placeholder={t("auth.reg.passwordPh")} autoComplete="new-password" />
            </div>
            <div className="field">
              <label>{t("auth.reg.refLabel")}</label>
              <input className="input" value={refCode} onChange={(e) => setRefCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))} data-testid="register-referral" placeholder={t("auth.reg.refPh")} autoCapitalize="characters" autoComplete="off" style={{ letterSpacing: 2 }} />
            </div>
            {err && <p style={{ color: "var(--danger)", fontSize: 14, marginBottom: 12 }} data-testid="register-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="register-submit">
              <UserPlus size={17} /> {busy ? t("auth.reg.creating") : t("auth.reg.create")}
            </button>
            <LegalLine kind="signup" style={{ textAlign: "center" }} />
          </form>
          <p className="muted center" style={{ marginTop: 18, fontSize: 14 }}>
            {t("auth.reg.haveAccount")} <Link to="/login" className="neon" style={{ fontWeight: 700 }}>{t("auth.reg.login")}</Link>
          </p>
        </div>
        <Copyright />
      </div>
    </div>
  );
}
