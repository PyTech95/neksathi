import { useCallback, useState } from "react";
import Copyright from "@/components/Copyright";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";
import api from "@/lib/api";
import { useOtpAutofill } from "@/lib/otpAutofill";
import { UserPlus, Gift, ShieldCheck, Check, Loader2 } from "lucide-react";

export default function Register() {
  const { register } = useAuth();
  const { t } = useT();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const ref = (params.get("ref") || "").trim().toUpperCase();
  const [form, setForm] = useState({ name: "", email: "", phone: "", password: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  // Phone verify-at-signup state
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [otpStep, setOtpStep] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [devCode, setDevCode] = useState(null);
  const [vBusy, setVBusy] = useState(false);
  const [vErr, setVErr] = useState("");

  const phoneDigits = form.phone;                 // stored as digits only (see onChange)
  const phoneValid = phoneDigits.length === 10 && "6789".includes(phoneDigits[0]);
  const e164 = "+91" + phoneDigits;

  const setPhone = (e) => {
    const digits = e.target.value.replace(/\D/g, "").slice(0, 10);
    // changing the number invalidates any prior verification
    setForm((f) => ({ ...f, phone: digits }));
    setPhoneVerified(false); setOtpStep(false); setOtpCode(""); setDevCode(null); setVErr("");
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const sendOtp = async () => {
    setVErr("");
    if (!phoneValid) { setVErr(t("auth.reg.enterPhoneFirst")); return; }
    setVBusy(true);
    try {
      const r = await api.post("/auth/signup/otp/request", { phone: e164 });
      setDevCode(r.data?.dev_code || null);
      setOtpStep(true);
    } catch (e) { setVErr(e?.response?.data?.detail || t("auth.otp.sendErr")); }
    finally { setVBusy(false); }
  };

  const confirmOtp = async () => {
    setVErr("");
    if (otpCode.length !== 6) return;
    setVBusy(true);
    try {
      await api.post("/auth/signup/otp/verify", { phone: e164, code: otpCode.trim() });
      setPhoneVerified(true); setOtpStep(false); setDevCode(null);
    } catch (e) { setVErr(e?.response?.data?.detail || t("auth.reg.verifyFailed")); }
    finally { setVBusy(false); }
  };

  // Auto-fill the OTP from the SMS while the code box is on screen.
  const onAutoCode = useCallback((code) => { setOtpCode(code); }, []);
  useOtpAutofill(otpStep, onAutoCode);

  const submit = async (e) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      // Send the number in +91XXXXXXXXXX form so it matches the verification proof
      // and the OTP-login path's stored shape.
      await register({ ...form, email: form.email.trim(), phone: e164 });
      if (ref) { try { await api.post("/me/referral/apply", { code: ref }); } catch {} }
      nav("/dashboard");
    } catch (e) {
      setErr(e?.response?.data?.detail || t("auth.reg.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page" data-testid="register-page">
      <div className="container-nk" style={{ maxWidth: 460 }}>
        <div className="glass card-pad fade-up" style={{ padding: 32 }}>
          <h1 style={{ fontSize: 30, marginBottom: 6 }}>{t("auth.reg.title1")} <span className="neon">{t("auth.reg.title2")}</span></h1>
          <p className="muted" style={{ marginBottom: 22 }}>{t("auth.reg.sub")}</p>
          {ref && <div className="glass" style={{ padding: 12, borderRadius: 12, marginBottom: 16, borderColor: "rgba(233,37,70,.4)", fontSize: 13 }} data-testid="ref-banner"><Gift size={14} style={{ verticalAlign: "-2px", color: "#ff5a74" }} /> {t("auth.reg.ref1")} <b>{ref}</b> {t("auth.reg.ref2")}</div>}
          <form onSubmit={submit}>
            <div className="field">
              <label>{t("auth.reg.fullName")}</label>
              <input className="input" value={form.name} onChange={set("name")} required data-testid="register-name" placeholder="Aarav Sharma" />
            </div>
            <div className="field">
              <label>{t("auth.reg.email")}</label>
              <input className="input" type="email" value={form.email} onChange={set("email")} required data-testid="register-email" placeholder="you@example.com" autoComplete="email" />
            </div>

            {/* Phone + inline Verify */}
            <div className="field">
              <label>{t("auth.reg.phone")}</label>
              <div style={{ display: "flex", gap: 8 }}>
                <input className="input" style={{ flex: 1 }} value={form.phone} onChange={setPhone} required data-testid="register-phone" placeholder={t("auth.reg.phonePh")} inputMode="numeric" maxLength={10} autoComplete="tel-national" />
                {phoneVerified ? (
                  <span data-testid="phone-verified-badge" style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "0 12px", borderRadius: 10, background: "rgba(52,211,153,.15)", color: "#34d399", fontSize: 13, fontWeight: 700, whiteSpace: "nowrap" }}><Check size={15} /> {t("auth.reg.verified")}</span>
                ) : (
                  <button type="button" className="btn btn-ghost" style={{ whiteSpace: "nowrap" }} onClick={sendOtp} disabled={vBusy || otpStep} data-testid="phone-verify-btn">
                    {vBusy ? <Loader2 className="spin" size={15} /> : <ShieldCheck size={15} />} {t("auth.reg.verify")}
                  </button>
                )}
              </div>
              {!phoneVerified && !otpStep && <p className="muted" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>{t("auth.reg.verifyHint")}</p>}
              {phoneVerified && <p style={{ fontSize: 12, marginTop: 6, marginBottom: 0, color: "#34d399" }} data-testid="phone-verified-note">{t("auth.reg.verifiedNote")}</p>}
            </div>

            {/* OTP step (appears after Verify) */}
            {otpStep && !phoneVerified && (
              <div className="glass" style={{ padding: 14, borderRadius: 12, marginBottom: 14, borderColor: "rgba(233,37,70,.3)" }} data-testid="signup-otp-box">
                {devCode ? (
                  <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>{t("auth.otp.previewNote")} <b style={{ color: "#fff", letterSpacing: 2 }}>{devCode}</b></p>
                ) : (
                  <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>{t("auth.reg.codeSentTo")}<b>{e164}</b></p>
                )}
                <div style={{ display: "flex", gap: 8 }}>
                  <input className="input" style={{ flex: 1, letterSpacing: 3, fontWeight: 700 }} value={otpCode} onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="signup-otp-code" placeholder="••••••" inputMode="numeric" maxLength={6} autoComplete="one-time-code" />
                  <button type="button" className="btn btn-primary" style={{ whiteSpace: "nowrap" }} onClick={confirmOtp} disabled={vBusy || otpCode.length !== 6} data-testid="signup-otp-confirm">
                    {vBusy ? <Loader2 className="spin" size={15} /> : <Check size={15} />} {t("auth.reg.confirm")}
                  </button>
                </div>
                <button type="button" className="btn btn-ghost btn-sm btn-block" style={{ marginTop: 8 }} onClick={sendOtp} disabled={vBusy} data-testid="signup-otp-resend">{t("auth.otp.resend")}</button>
              </div>
            )}
            {vErr && <p style={{ color: "var(--danger)", fontSize: 13, marginTop: -6, marginBottom: 12 }} data-testid="phone-verify-error">{vErr}</p>}

            <div className="field">
              <label>{t("auth.reg.password")}</label>
              <input className="input" type="password" value={form.password} onChange={set("password")} required minLength={6} data-testid="register-password" placeholder={t("auth.reg.passwordPh")} autoComplete="new-password" />
            </div>
            {err && <p style={{ color: "var(--danger)", fontSize: 14, marginBottom: 12 }} data-testid="register-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="register-submit">
              <UserPlus size={17} /> {busy ? t("auth.reg.creating") : t("auth.reg.create")}
            </button>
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
