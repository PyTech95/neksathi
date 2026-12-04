import { useState } from "react";
import Copyright from "@/components/Copyright";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";
import SignedOutNote from "@/components/SignedOutNote";
import { LogIn, Smartphone, Compass } from "lucide-react";

export default function Login() {
  const { login, enterGuest, loginWithToken } = useAuth();
  const { t } = useT();
  const nav = useNavigate();
  const loc = useLocation();
  const next = new URLSearchParams(loc.search).get("next");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState(null);     // admin second step: {ticket, sent_to}
  const [code, setCode] = useState("");
  const goHome = (u) => nav(next || (u?.is_dealer ? "/dealer" : u?.is_org ? "/org" : u?.is_admin ? "/admin" : "/dashboard"));

  const submit = async (e) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      goHome(await login(email.trim(), password));
    } catch (e) {
      const d = e?.response?.data?.detail;
      if (d && typeof d === "object" && d.code === "otp_required") { setOtp(d); setCode(""); }
      else setErr((typeof d === "string" && d) || t("auth.loginFailed"));
    } finally {
      setBusy(false);
    }
  };

  // Admin accounts: the 6-digit code sent to the admin's email.
  const submitOtp = async (e) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const r = await api.post("/auth/login/otp", { ticket: otp.ticket, code: code.trim() });
      goHome(loginWithToken(r.data.access_token, r.data.user));
    } catch (e) {
      const d = e?.response?.data?.detail;
      setErr((typeof d === "string" && d) || t("auth.loginFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page" data-testid="login-page">
      <div className="container-nk" style={{ maxWidth: 440 }}>
        <div className="glass card-pad fade-up" style={{ padding: 32 }}>
          <h1 style={{ fontSize: 30, marginBottom: 6 }}>{t("auth.welcome1")} <span className="neon">{t("auth.welcome2")}</span></h1>
          <p className="muted" style={{ marginBottom: 22 }}>{t("auth.loginSub")}</p>
          <SignedOutNote />
          {otp && (
            <form onSubmit={submitOtp} data-testid="login-otp-form">
              <p style={{ fontSize: 14, marginBottom: 12 }}>{t("auth.adminOtpSent")} <b>{otp.sent_to}</b></p>
              <div className="field">
                <label>{t("auth.adminOtpLabel")}</label>
                <input className="input" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} required autoFocus data-testid="login-otp-code" style={{ letterSpacing: 6, fontSize: 20 }} placeholder="••••••" />
              </div>
              {err && <p style={{ color: "var(--danger)", fontSize: 14, marginBottom: 12 }} data-testid="login-otp-error">{err}</p>}
              <button className="btn btn-primary btn-block" disabled={busy || code.length < 6} data-testid="login-otp-submit"><LogIn size={17} /> {busy ? t("auth.signingIn") : t("auth.signIn")}</button>
              <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 10 }} onClick={() => { setOtp(null); setErr(""); }} data-testid="login-otp-back">{t("auth.reg.back")}</button>
            </form>
          )}
          {!otp && <>
          <form onSubmit={submit}>
            <div className="field">
              <label>{t("auth.emailOrMobile")}</label>
              <input className="input" type="text" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required data-testid="login-email" placeholder="you@example.com  or  9876543210" />
            </div>
            <div className="field">
              <label>{t("auth.password")}</label>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required data-testid="login-password" placeholder="••••••••" />
              <div style={{ textAlign: "right", marginTop: 8 }}>
                <Link to="/forgot-password" className="neon" style={{ fontSize: 13, fontWeight: 700 }} data-testid="login-forgot-password-link">{t("auth.forgot")}</Link>
              </div>
            </div>
            {err && <p style={{ color: "var(--danger)", fontSize: 14, marginBottom: 12 }} data-testid="login-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="login-submit">
              <LogIn size={17} /> {busy ? t("auth.signingIn") : t("auth.signIn")}
            </button>
          </form>
          <Link to="/otp-login" className="btn btn-ghost btn-block" style={{ marginTop: 12 }} data-testid="otp-login-link">
            <Smartphone size={16} /> {t("auth.otpLoginBtn")}
          </Link>
          <p className="muted center" style={{ marginTop: 18, fontSize: 14 }}>
            {t("auth.noAccount")} <Link to="/register" className="neon" style={{ fontWeight: 700 }}>{t("auth.createOne")}</Link>
          </p>
          <div style={{ display: "flex", alignItems: "center", gap: 12, margin: "16px 0 4px" }}>
            <span style={{ flex: 1, height: 1, background: "var(--panel-brd)" }} />
            <span className="muted" style={{ fontSize: 12 }}>{t("common.or")}</span>
            <span style={{ flex: 1, height: 1, background: "var(--panel-brd)" }} />
          </div>
          <button type="button" className="btn btn-ghost btn-block" data-testid="explore-guest"
            onClick={() => { enterGuest(); nav("/explore"); }}>
            <Compass size={16} /> {t("auth.explore")}
          </button>
          </>}
        </div>
        <Copyright />
      </div>
    </div>
  );
}
