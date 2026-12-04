// Settings: every setting of the app on one short page. The profile sits on
// top with its own "Edit profile" screen; everything else is a row that opens
// a small sheet (notifications, call ringtone, look, language, password…), so
// nothing is spread out and nothing needs long scrolling.
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Bell, Phone, ShieldCheck, Sun, Moon, Monitor, Languages, KeyRound, Wallet as WalletIcon, Receipt, Gift,
  LifeBuoy, QrCode, Package, LogOut, Trash2, ChevronRight, UserCog, Camera, CheckCircle2, ShieldAlert,
  Loader2, Save, MessageSquare, Mail, Gauge, Megaphone, Pencil, Check, FileText, Fingerprint,
} from "lucide-react";
import { lockOn, setLock, lockStatus, askFinger } from "@/lib/appLock";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import Copyright from "@/components/Copyright";
import BottomSheet from "@/components/BottomSheet";
import Modal from "@/components/Modal";
import CallRingtoneSheet, { useCallRingtoneLabel } from "@/components/CallRingtone";
import { TopBar } from "@/components/ShopBits";
import { openCallSetup, isNativeApp } from "@/lib/callsetup";
import { getThemePref, setThemePref } from "@/lib/theme";
import { useT, LANGS } from "@/lib/i18n";

const DEFAULT_PREFS = { whatsapp: true, email: true, push: true, incident_alerts: true, speed_alerts: true, doc_reminders: true, marketing: false, ringtone: "classic" };

const PREF_ROWS = [
  { key: "push", Icon: Bell, tkey: "sett.pref.push", dkey: "sett.pref.push.d" },
  { key: "whatsapp", Icon: MessageSquare, tkey: "sett.pref.whatsapp", dkey: "sett.pref.whatsapp.d" },
  { key: "email", Icon: Mail, tkey: "sett.pref.email", dkey: "sett.pref.email.d" },
  { key: "incident_alerts", Icon: ShieldAlert, tkey: "sett.pref.incident", dkey: "sett.pref.incident.d" },
  { key: "speed_alerts", Icon: Gauge, tkey: "sett.pref.speed", dkey: "sett.pref.speed.d" },
  { key: "doc_reminders", Icon: FileText, tkey: "sett.pref.docs", dkey: "sett.pref.docs.d" },
  { key: "marketing", Icon: Megaphone, tkey: "sett.pref.marketing", dkey: "sett.pref.marketing.d" },
];
const THEMES = [["light", "sett.themeLight", Sun], ["dark", "sett.themeDark", Moon], ["system", "sett.themeSystem", Monitor]];

function Toggle({ on, onClick, testid, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onClick} data-testid={testid}
      style={{ width: 50, height: 30, borderRadius: 999, border: "none", cursor: "pointer", flexShrink: 0,
        background: on ? "#1f8a52" : "rgba(127,127,140,.35)", position: "relative", transition: "background .2s" }}>
      <span style={{ position: "absolute", top: 3, left: on ? 23 : 3, width: 24, height: 24, borderRadius: "50%", background: "#fff", transition: "left .2s", boxShadow: "0 1px 3px rgba(0,0,0,.3)" }} />
    </button>
  );
}

// One settings row: icon, name, current value, arrow.
function Row({ Icon, tone = "red", title, value, onClick, testid, danger }) {
  return (
    <button type="button" className="ns-setrow" onClick={onClick} data-testid={testid}>
      <span className={`ns-tile tone-${tone}`} style={{ width: 38, height: 38, borderRadius: 11 }}><Icon size={18} /></span>
      <span style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: 15, color: danger ? "var(--danger)" : "var(--text)" }}>{title}</span>
      {value && <span className="ns-sub" style={{ fontSize: 13, maxWidth: "42%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value}</span>}
      {!danger && <ChevronRight size={18} className="ns-sub" style={{ flex: "0 0 auto" }} />}
    </button>
  );
}

// The app lock: open Nek Sathi with the phone's fingerprint or face unlock. Switching it on or
// off asks for the fingerprint first, so only the phone's owner can change it.
function AppLockRow({ t }) {
  const [on, setOn] = useState(lockOn());
  const [st, setSt] = useState(null);           // what the phone has: { available, reason }
  const [msg, setMsg] = useState("");
  useEffect(() => { lockStatus().then(setSt); }, []);
  const flip = async () => {
    setMsg("");
    const s = await lockStatus(); setSt(s);
    if (!on && !s.available) { setMsg(t(s.reason === "none_enrolled" ? "lock.none" : s.reason === "unavailable" ? "lock.oldApp" : "lock.noSensor")); return; }
    const r = await askFinger(t("lock.promptTitle"), t(on ? "lock.turnOffSub" : "lock.turnOnSub"));
    if (!r.ok) { if (r.why !== "cancel") setMsg(t(r.why === "lockout" ? "lock.lockout" : "lock.failed")); return; }
    setLock(!on); setOn(!on);
  };
  const line = msg || (on ? t("lock.onLine") : st && !st.available ? t(st.reason === "none_enrolled" ? "lock.none" : st.reason === "unavailable" ? "lock.oldApp" : "lock.noSensor") : t("lock.offLine"));
  return (
    <div className="ns-setrow" style={{ cursor: "default" }} data-testid="row-applock">
      <span className="ns-tile tone-green" style={{ width: 38, height: 38, borderRadius: 11 }}><Fingerprint size={18} /></span>
      <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
        <b style={{ display: "block", fontSize: 15 }}>{t("lock.row")}</b>
        <span className="ns-sub" style={{ fontSize: 12.5 }} data-testid="applock-line">{line}</span>
      </span>
      <Toggle on={on} onClick={flip} testid="applock-toggle" label={t("lock.row")} />
    </div>
  );
}

function Group({ title, children }) {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {title && <h2 className="ns-sub" style={{ margin: "0 4px", fontSize: 12.5, fontWeight: 800, letterSpacing: ".04em", textTransform: "uppercase" }}>{title}</h2>}
      <div className="ns-card ns-setgroup">{children}</div>
    </section>
  );
}

function Badge({ ok, t, testid }) {
  return ok
    ? <span data-testid={testid} style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 12, fontWeight: 800, color: "var(--ok)" }}><CheckCircle2 size={13} /> {t("sett.verified")}</span>
    : <span data-testid={testid} style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 12, fontWeight: 800, color: "var(--warn)" }}><ShieldAlert size={13} /> {t("sett.notVerified")}</span>;
}

function Avatar({ src, name, size }) {
  return (
    <span data-testid="avatar-preview" style={{ width: size, height: size, borderRadius: "50%", flex: "0 0 auto", background: "linear-gradient(135deg,#b3122f,#e92546)", color: "#fff", display: "grid", placeItems: "center", overflow: "hidden", fontFamily: "'Chakra Petch', sans-serif", fontSize: size * 0.4, fontWeight: 700 }}>
      {src ? <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : ((name || "?").trim()[0] || "?").toUpperCase()}
    </span>
  );
}

export default function Settings() {
  const { user, setUser, logout } = useAuth();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const { lang, setLang, t } = useT();
  const editing = sp.get("edit") === "profile";

  const [prefs, setPrefs] = useState({ ...DEFAULT_PREFS, ...(user?.notify_prefs || {}) });
  useEffect(() => { setPrefs({ ...DEFAULT_PREFS, ...(user?.notify_prefs || {}) }); }, [user?.notify_prefs]);
  const [prefErr, setPrefErr] = useState("");
  const [sheet, setSheet] = useState("");          // notif | ring | theme | lang | pwd | delete
  const [notice, setNotice] = useState("");
  const [theme, setTheme] = useState(getThemePref());
  const ring = useCallRingtoneLabel();

  const [pwd, setPwd] = useState({ old_password: "", new_password: "" });
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdMsg, setPwdMsg] = useState({ ok: "", err: "" });

  const nameIncomplete = !user?.name || user.name.trim() === "" || user.name.trim() === "Nek Sathi User";
  const emailIncomplete = !user?.email || !user?.email_verified;
  const showComplete = sp.get("complete") === "1" || nameIncomplete || emailIncomplete;

  // Notification switches save straight away.
  const togglePref = async (k) => {
    const prev = prefs;
    const next = { ...prefs, [k]: !prefs[k] };
    setPrefs(next); setPrefErr("");
    try { const r = await api.put("/auth/me", { notify_prefs: next }); setUser(r.data); }
    catch (e) { setPrefs(prev); setPrefErr(e?.response?.data?.detail || t("sett.saveErr")); }
  };
  const chooseTheme = (v) => { setTheme(v); setThemePref(v); setSheet(""); };
  const chooseLang = (v) => { setLang(v); setSheet(""); };
  const changePassword = async (e) => {
    e.preventDefault(); setPwdBusy(true); setPwdMsg({ ok: "", err: "" });
    try {
      await api.post("/auth/change-password", pwd);
      setPwd({ old_password: "", new_password: "" });
      setPwdMsg({ ok: t("sett.pwdChanged"), err: "" });
    } catch (e2) { setPwdMsg({ ok: "", err: e2?.response?.data?.detail || t("sett.pwdErr") }); }
    finally { setPwdBusy(false); }
  };

  if (editing) {
    return <EditProfile onDone={(msg) => { setNotice(msg || ""); navigate("/settings", { replace: true }); }} />;
  }

  const onCount = PREF_ROWS.filter((r) => prefs[r.key]).length;
  const themeName = t((THEMES.find(([id]) => id === theme) || THEMES[0])[1]);
  const langName = (LANGS.find((l) => l.id === lang) || LANGS[0]).label;
  const phoneShown = (user?.phone || "").replace(/^\+91/, "");

  return (
    <div className="ns-page" data-testid="settings-page">
      <h1 className="ns-h1" style={{ fontSize: 26, margin: "2px 4px 0" }}>{t("set2.title")}</h1>

      {/* Profile: name, mobile, email; changes on its own screen */}
      <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} data-testid="profile-card">
        <div className="ns-row" style={{ alignItems: "center" }}>
          <Avatar src={user?.avatar_base64} name={user?.name} size={60} />
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            <b style={{ fontSize: 17, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} data-testid="profile-name">{user?.name || "—"}</b>
            <span className="ns-row" style={{ gap: 6, fontSize: 13.5, flexWrap: "wrap" }}>{phoneShown || "—"} <Badge ok={!!user?.phone_verified} t={t} testid={user?.phone_verified ? "phone-verified-badge" : "phone-unverified-badge"} /></span>
            <span className="ns-sub" style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user?.email || t("set2.noEmail")}</span>
          </div>
        </div>
        {showComplete && (
          <div className="ns-warn" style={{ padding: "10px 12px", borderRadius: 12, fontSize: 13, lineHeight: 1.45 }} data-testid="complete-profile-banner">
            <b>{t("sett.completeTitle")}</b>: {nameIncomplete && t("sett.addName")}{nameIncomplete && emailIncomplete && ", "}{emailIncomplete && t("sett.addEmail")}.
          </div>
        )}
        {!user?.phone_verified && <div className="ns-bad" style={{ padding: "10px 12px", borderRadius: 12, fontSize: 13 }}>{t("set2.verifyPhoneNote")}</div>}
        <button type="button" className="ns-btn ns-btn-ghost ns-btn-block" style={{ minHeight: 46 }} onClick={() => navigate("/settings?edit=profile")} data-testid="edit-profile">
          <Pencil size={16} /> {t("set2.editProfile")}
        </button>
        {notice && <div className="ns-ok" style={{ padding: 10, borderRadius: 12, fontWeight: 700, fontSize: 13 }} role="status" data-testid="settings-notice">{notice}</div>}
      </section>

      <Group title={t("set2.g.notif")}>
        <Row Icon={Bell} title={t("set2.notifications")} value={t("set2.onOf", { n: onCount, total: PREF_ROWS.length })} onClick={() => setSheet("notif")} testid="row-notifications" />
        <Row Icon={Phone} tone="green" title={t("snd.callTitle")} value={ring.label} onClick={() => setSheet("ring")} testid="ringtone-open" />
        {isNativeApp() && <Row Icon={ShieldCheck} tone="blue" title={t("sett.lockCalls")} onClick={openCallSetup} testid="open-callsetup" />}
      </Group>

      <Group title={t("set2.g.app")}>
        <Row Icon={theme === "dark" ? Moon : theme === "system" ? Monitor : Sun} tone="amber" title={t("sett.appearance")} value={themeName} onClick={() => setSheet("theme")} testid="row-theme" />
        <Row Icon={Languages} tone="violet" title={t("set.language")} value={langName} onClick={() => setSheet("lang")} testid="row-language" />
        {isNativeApp() && <AppLockRow t={t} />}
      </Group>

      <Group title={t("set2.g.money")}>
        <Row Icon={QrCode} title={t("plans.title")} onClick={() => navigate("/my-plans")} testid="go-my-plans" />
        <Row Icon={Package} tone="blue" title={t("more.orders")} onClick={() => navigate("/orders")} testid="go-orders" />
        <Row Icon={WalletIcon} tone="amber" title={t("sett.wallet")} onClick={() => navigate("/wallet")} testid="go-wallet" />
        <Row Icon={Receipt} tone="blue" title={t("sett.transactions")} onClick={() => navigate("/transactions")} testid="go-transactions" />
        <Row Icon={Gift} tone="green" title={t("sett.refer")} onClick={() => navigate("/referral")} testid="go-referral" />
      </Group>

      <Group title={t("set2.g.account")}>
        <Row Icon={UserCog} title={t("set2.editProfile")} onClick={() => navigate("/settings?edit=profile")} testid="row-edit-profile" />
        <Row Icon={KeyRound} tone="violet" title={t("sett.changePwd")} onClick={() => { setPwdMsg({ ok: "", err: "" }); setSheet("pwd"); }} testid="row-password" />
        <Row Icon={LifeBuoy} tone="green" title={t("help.title")} onClick={() => navigate("/get-help")} testid="go-help" />
      </Group>

      <Group>
        <Row Icon={LogOut} title={t("sett.logout")} danger onClick={() => { logout(); navigate("/login"); }} testid="settings-logout" />
        <Row Icon={Trash2} title={t("sett.deleteAccount")} danger onClick={() => setSheet("delete")} testid="row-delete" />
      </Group>

      <Copyright />

      {/* ---- sheets ---- */}
      <BottomSheet open={sheet === "notif"} onClose={() => setSheet("")} title={t("set2.notifications")}>
        <div style={{ display: "flex", flexDirection: "column", paddingBottom: 8 }} data-testid="notif-sheet">
          <div className="ns-sub" style={{ fontSize: 13, marginBottom: 6 }}>{t("set2.notifSub")}</div>
          {PREF_ROWS.map(({ key, Icon, tkey, dkey }) => (
            <div key={key} className="ns-row" style={{ padding: "10px 0", borderTop: "1px solid var(--panel-brd)" }} data-testid={`pref-row-${key}`}>
              <span className="ns-tile tone-red" style={{ width: 36, height: 36, borderRadius: 10 }}><Icon size={17} /></span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14.5 }}>{t(tkey)}</div>
                <div className="ns-sub" style={{ fontSize: 12.5 }}>{t(dkey)}</div>
              </div>
              <Toggle on={!!prefs[key]} onClick={() => togglePref(key)} testid={`pref-toggle-${key}`} label={t(tkey)} />
            </div>
          ))}
          <button type="button" className="ns-setrow" style={{ borderTop: "1px solid var(--panel-brd)", paddingLeft: 0, paddingRight: 0 }} onClick={() => setSheet("ring")}>
            <span className="ns-tile tone-green" style={{ width: 36, height: 36, borderRadius: 10 }}><Phone size={17} /></span>
            <span style={{ flex: 1, fontWeight: 700 }}>{t("snd.callTitle")}</span>
            <span className="ns-sub" style={{ fontSize: 13 }}>{ring.label}</span>
            <ChevronRight size={18} className="ns-sub" />
          </button>
          <div className="ns-sub" style={{ fontSize: 12, lineHeight: 1.45, padding: "4px 0 8px" }}>{t("set2.soundTip")}</div>
          {prefErr && <div className="ns-bad" style={{ padding: 10, borderRadius: 12, fontSize: 13, fontWeight: 700 }} role="alert">{prefErr}</div>}
          <button type="button" className="ns-btn ns-btn-block" onClick={() => setSheet("")}>{t("snd.done")}</button>
        </div>
      </BottomSheet>

      <CallRingtoneSheet open={sheet === "ring"} onClose={() => setSheet("")} onChanged={ring.reload} />

      <BottomSheet open={sheet === "theme"} onClose={() => setSheet("")} title={t("sett.appearance")}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 8 }} role="radiogroup" aria-label={t("sett.appearance")}>
          {THEMES.map(([id, k, Icon]) => (
            <button key={id} type="button" className="ns-radio" role="radio" aria-checked={theme === id} onClick={() => chooseTheme(id)} data-testid={`theme-${id}`}>
              <span className="ns-tile tone-amber" style={{ width: 36, height: 36, borderRadius: 10 }}><Icon size={17} /></span>
              <span style={{ flex: 1 }}><b>{t(k)}</b><span className="ns-sub" style={{ display: "block", fontSize: 12 }}>{t(`${k}.d`)}</span></span>
              {theme === id && <Check size={18} color="#1f8a52" />}
            </button>
          ))}
        </div>
      </BottomSheet>

      <BottomSheet open={sheet === "lang"} onClose={() => setSheet("")} title={t("set.language")}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 8 }} role="radiogroup" aria-label={t("set.language")}>
          {LANGS.map(({ id, label }) => (
            <button key={id} type="button" className="ns-radio" role="radio" aria-checked={lang === id} onClick={() => chooseLang(id)} data-testid={`lang-${id}`}>
              <span className="ns-tile tone-violet" style={{ width: 36, height: 36, borderRadius: 10, fontWeight: 800 }}>{id === "hi" ? "अ" : "A"}</span>
              <span style={{ flex: 1 }}><b>{label}</b></span>
              {lang === id && <Check size={18} color="#1f8a52" />}
            </button>
          ))}
        </div>
      </BottomSheet>

      <BottomSheet open={sheet === "pwd"} onClose={() => setSheet("")} title={t("sett.changePwd")}>
        <form onSubmit={changePassword} style={{ display: "flex", flexDirection: "column", gap: 10, paddingBottom: 8 }}>
          <div className="ns-field"><label htmlFor="pw-old">{t("sett.currentPwd")}</label><input id="pw-old" className="input" type="password" autoComplete="current-password" value={pwd.old_password} onChange={(e) => setPwd({ ...pwd, old_password: e.target.value })} required data-testid="settings-old-password" /></div>
          <div className="ns-field"><label htmlFor="pw-new">{t("auth.fp.newPw")}</label><input id="pw-new" className="input" type="password" autoComplete="new-password" value={pwd.new_password} onChange={(e) => setPwd({ ...pwd, new_password: e.target.value })} required minLength={6} placeholder={t("sett.min6")} data-testid="settings-new-password" /></div>
          {pwdMsg.ok && <div className="ns-ok" style={{ padding: 10, borderRadius: 12, fontWeight: 700, fontSize: 13 }} data-testid="password-notice">{pwdMsg.ok}</div>}
          {pwdMsg.err && <div className="ns-bad" style={{ padding: 10, borderRadius: 12, fontWeight: 700, fontSize: 13 }} data-testid="password-error">{pwdMsg.err}</div>}
          <button className="ns-btn ns-btn-block" disabled={pwdBusy} data-testid="change-password-btn">{pwdBusy ? <Loader2 size={16} className="spin" /> : <KeyRound size={16} />} {pwdBusy ? t("sett.updating") : t("sett.updatePwd")}</button>
          <div className="ns-sub" style={{ fontSize: 12 }}>{t("set2.pwdNote")}</div>
        </form>
      </BottomSheet>

      <BottomSheet open={sheet === "delete"} onClose={() => setSheet("")} title={t("sett.deleteAccount")}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, paddingBottom: 8 }}>
          <p className="ns-sub" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>{t("sett.deleteBody")}</p>
          <button type="button" className="ns-btn ns-btn-block" style={{ background: "#b3122f" }} onClick={() => navigate("/support")} data-testid="settings-delete-account"><Trash2 size={16} /> {t("sett.requestDeletion")}</button>
          <button type="button" className="ns-btn ns-btn-ghost ns-btn-block" onClick={() => setSheet("")}>{t("common.cancel")}</button>
        </div>
      </BottomSheet>
    </div>
  );
}

// ------------------------------------------------------------- Edit profile
function EditProfile({ onDone }) {
  const { user, setUser } = useAuth();
  const { t } = useT();
  const [name, setName] = useState(user?.name || "");
  const [email, setEmail] = useState(user?.email || "");
  const [phone, setPhone] = useState(user?.phone || "");
  const [avatar, setAvatar] = useState(user?.avatar_base64 || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");
  const fileRef = useRef(null);
  const phoneIsVerified = !!user?.phone_verified && phone.trim() === (user?.phone || "").trim();
  const emailIsVerified = !!user?.email_verified && email.trim().toLowerCase() === (user?.email || "").toLowerCase();

  // mobile number check (OTP)
  const [pv, setPv] = useState({ open: false, step: 1, code: "", dev: null, channel: null, busy: false, err: "" });
  // email check (OTP)
  const [ev, setEv] = useState({ open: false, code: "", dev: null, sent: false, busy: false, err: "" });

  const pickAvatar = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErr("");
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext("2d");
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale, h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        setAvatar(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  const save = async (e) => {
    e.preventDefault(); setBusy(true); setErr(""); setNotice("");
    if (!name.trim()) { setErr(t("set2.needName")); setBusy(false); return; }
    try {
      const r = await api.put("/auth/me", { name: name.trim(), phone: phone.trim(), avatar_base64: avatar || "" });
      setUser(r.data);
      onDone(t("sett.profileUpdated"));
    } catch (e2) { setErr(e2?.response?.data?.detail || t("sett.saveErr")); }
    finally { setBusy(false); }
  };

  const startPhoneVerify = async () => {
    if (!phone.trim()) { setErr(t("sett.enterPhone")); return; }
    setPv({ open: true, step: 1, code: "", dev: null, channel: null, busy: true, err: "" });
    try {
      const r = await api.post("/auth/phone/verify/request", { phone: phone.trim() });
      setPv((s) => ({ ...s, dev: r.data.dev_code, channel: r.data.channel, step: 2, busy: false }));
    } catch (e) { setPv((s) => ({ ...s, err: e?.response?.data?.detail || t("sett.sendErr"), step: 1, busy: false })); }
  };
  const confirmPhoneVerify = async () => {
    setPv((s) => ({ ...s, busy: true, err: "" }));
    try {
      const r = await api.post("/auth/phone/verify/confirm", { phone: phone.trim(), code: pv.code.trim() });
      setUser(r.data);
      setPv((s) => ({ ...s, open: false, code: "", busy: false }));
      setNotice(t("sett.phoneVerified"));
    } catch (e) { setPv((s) => ({ ...s, busy: false, err: e?.response?.data?.detail || t("sett.invalidCode") })); }
  };
  const startEmailVerify = async () => {
    const em = email.trim();
    if (!em || !em.includes("@")) { setErr(t("sett.enterEmail")); return; }
    setEv({ open: true, code: "", dev: null, sent: false, busy: true, err: "" });
    try {
      const r = await api.post("/auth/email/verify/request", { email: em });
      setEv((s) => ({ ...s, dev: r.data.dev_code, sent: !!r.data.email_sent, busy: false }));
    } catch (e) { setEv((s) => ({ ...s, busy: false, err: e?.response?.data?.detail || t("sett.sendErr") })); }
  };
  const confirmEmailVerify = async () => {
    setEv((s) => ({ ...s, busy: true, err: "" }));
    try {
      const r = await api.post("/auth/email/verify/confirm", { email: email.trim(), code: ev.code.trim() });
      setUser(r.data);
      setEv((s) => ({ ...s, open: false, code: "", busy: false }));
      setNotice(t("sett.emailVerified"));
    } catch (e) { setEv((s) => ({ ...s, busy: false, err: e?.response?.data?.detail || t("sett.invalidCode") })); }
  };

  return (
    <div className="ns-page" data-testid="edit-profile-page">
      <TopBar title={t("set2.editProfile")} back="/settings" />
      <form onSubmit={save} className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
          <Avatar src={avatar} name={name || user?.name} size={92} />
          <input ref={fileRef} type="file" accept="image/*" onChange={pickAvatar} style={{ display: "none" }} data-testid="avatar-input" />
          <div className="ns-row" style={{ gap: 8 }}>
            <button type="button" className="ns-btn ns-btn-ghost" style={{ minHeight: 40, fontSize: 13.5 }} onClick={() => fileRef.current?.click()} data-testid="upload-avatar-btn"><Camera size={15} /> {avatar ? t("sett.changePhoto") : t("sett.addPhoto")}</button>
            {avatar && <button type="button" className="ns-btn ns-btn-ghost" style={{ minHeight: 40, fontSize: 13.5 }} onClick={() => setAvatar("")} data-testid="remove-avatar-btn"><Trash2 size={14} /> {t("common.remove")}</button>}
          </div>
        </div>

        <div className="ns-field">
          <label htmlFor="pf-name">{t("sett.fullName")}</label>
          <input id="pf-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="name" data-testid="settings-name" placeholder="Sunil Kumar" />
        </div>

        <div className="ns-field">
          <label htmlFor="pf-phone" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><span>{t("common.phone")}</span><Badge ok={phoneIsVerified} t={t} testid={phoneIsVerified ? "phone-verified-badge" : "phone-unverified-badge"} /></label>
          <input id="pf-phone" className="input" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required autoComplete="tel" data-testid="settings-phone" placeholder="+91 …" />
          {!phoneIsVerified && <button type="button" className="ns-link" style={{ alignSelf: "flex-start" }} onClick={startPhoneVerify} disabled={pv.busy} data-testid="phone-verify-btn"><ShieldAlert size={14} /> {t("sett.verifyNumber")}</button>}
        </div>

        <div className="ns-field">
          <label htmlFor="pf-email" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><span>{t("sett.email")}</span>{email.trim() && <Badge ok={emailIsVerified} t={t} testid={emailIsVerified ? "email-verified-badge" : "email-unverified-badge"} />}</label>
          <input id="pf-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" data-testid="settings-email" placeholder="you@example.com" />
          {!emailIsVerified && email.trim() && <button type="button" className="ns-link" style={{ alignSelf: "flex-start" }} onClick={startEmailVerify} disabled={ev.busy} data-testid="email-verify-btn"><ShieldAlert size={14} /> {t("sett.verifyEmail")}</button>}
          <span className="ns-sub" style={{ fontSize: 12 }}>{t("set2.emailNote")}</span>
        </div>

        {notice && <div className="ns-ok" style={{ padding: 10, borderRadius: 12, fontWeight: 700, fontSize: 13 }} role="status">{notice}</div>}
        {err && <div className="ns-bad" style={{ padding: 10, borderRadius: 12, fontWeight: 700, fontSize: 13 }} role="alert" data-testid="settings-error">{err}</div>}
        <button className="ns-btn ns-btn-block" disabled={busy} data-testid="save-settings">{busy ? <Loader2 size={16} className="spin" /> : <Save size={16} />} {busy ? t("common.saving") : t("common.save")}</button>
      </form>

      <Modal open={pv.open} onClose={() => setPv((s) => ({ ...s, open: false, err: "" }))} title={t("sett.verifyPhoneTitle")}>
        <div style={{ display: "grid", gap: 12 }}>
          <p className="muted" style={{ fontSize: 13.5, margin: 0 }}>{t("sett.verifyPhoneBody1")} <b style={{ color: "var(--text)" }}>{phone.trim()}</b>{t("sett.verifyPhoneBody2")}</p>
          {pv.dev ? (
            <div className="glass" style={{ padding: 12 }} data-testid="phone-verify-dev-code"><p className="muted" style={{ fontSize: 12, margin: 0 }}>{t("sett.previewLive")}</p><p className="neon head" style={{ fontSize: 26, letterSpacing: 4, margin: "4px 0 0" }}>{pv.dev}</p></div>
          ) : pv.step === 2 ? (
            <div className="glass" style={{ padding: "10px 12px", fontSize: 13 }} data-testid="phone-verify-sent">{pv.channel === "whatsapp" ? t("sett.codeSentWa") : t("sett.codeSentSms")}</div>
          ) : null}
          <div className="field" style={{ margin: 0 }}><label>{t("auth.otp.enterCode")}</label><input className="input" value={pv.code} onChange={(e) => setPv((s) => ({ ...s, code: e.target.value }))} inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" data-testid="phone-verify-code" /></div>
          {pv.err && <p style={{ color: "var(--danger)", fontSize: 13, margin: 0 }} data-testid="phone-verify-error">{pv.err}</p>}
          <button type="button" className="btn btn-primary btn-block" onClick={confirmPhoneVerify} disabled={pv.busy || !pv.code.trim()} data-testid="phone-verify-confirm">{pv.busy ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />} {pv.busy ? t("sett.verifying") : t("sett.verifyNumberBtn")}</button>
          <button type="button" className="btn btn-ghost btn-block" onClick={startPhoneVerify} disabled={pv.busy} data-testid="phone-verify-resend">{t("auth.fp.resend")}</button>
        </div>
      </Modal>

      <Modal open={ev.open} onClose={() => setEv((s) => ({ ...s, open: false, err: "" }))} title={t("sett.verifyEmailTitle")}>
        <div style={{ display: "grid", gap: 12 }}>
          <p className="muted" style={{ fontSize: 13.5, margin: 0 }}>{t("sett.verifyEmailBody1")} <b style={{ color: "var(--text)" }}>{email.trim()}</b>{t("sett.verifyEmailBody2")}</p>
          {ev.dev ? (
            <div className="glass" style={{ padding: 12 }} data-testid="email-verify-dev-code"><p className="muted" style={{ fontSize: 12, margin: 0 }}>{t("sett.previewEmail")}</p><p className="neon head" style={{ fontSize: 26, letterSpacing: 4, margin: "4px 0 0" }}>{ev.dev}</p></div>
          ) : ev.sent ? (
            <div className="glass" style={{ padding: "10px 12px", fontSize: 13 }} data-testid="email-verify-sent">{t("sett.emailSent")}</div>
          ) : null}
          <div className="field" style={{ margin: 0 }}><label>{t("auth.otp.enterCode")}</label><input className="input" value={ev.code} onChange={(e) => setEv((s) => ({ ...s, code: e.target.value }))} inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" data-testid="email-verify-code" /></div>
          {ev.err && <p style={{ color: "var(--danger)", fontSize: 13, margin: 0 }} data-testid="email-verify-error">{ev.err}</p>}
          <button type="button" className="btn btn-primary btn-block" onClick={confirmEmailVerify} disabled={ev.busy || !ev.code.trim()} data-testid="email-verify-confirm">{ev.busy ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />} {ev.busy ? t("sett.verifying") : t("sett.verifyEmailBtn")}</button>
          <button type="button" className="btn btn-ghost btn-block" onClick={startEmailVerify} disabled={ev.busy} data-testid="email-verify-resend">{t("auth.fp.resend")}</button>
        </div>
      </Modal>
    </div>
  );
}
