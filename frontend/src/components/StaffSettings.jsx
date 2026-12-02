// The settings a distributor or an organisation needs, in the same look as the
// customer's Settings page: Appearance, Language, Change password, Help, Logout.
// Each row opens a small sheet, so the page stays short.
import { useEffect, useState } from "react";
import { Sun, Moon, Monitor, Languages, KeyRound, LogOut, ChevronRight, Check, Loader2, LifeBuoy } from "lucide-react";
import api from "@/lib/api";
import BottomSheet from "@/components/BottomSheet";
import { getThemePref, setThemePref } from "@/lib/theme";
import { useT, LANGS } from "@/lib/i18n";

const THEMES = [["light", "sett.themeLight", Sun], ["dark", "sett.themeDark", Moon], ["system", "sett.themeSystem", Monitor]];

function Row({ Icon, tone = "red", title, value, onClick, href, testid, danger }) {
  const inner = (
    <>
      <span className={`ns-tile tone-${tone}`} style={{ width: 38, height: 38, borderRadius: 11 }}><Icon size={18} /></span>
      <span style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: 15, color: danger ? "var(--danger)" : "var(--text)" }}>{title}</span>
      {value && <span className="ns-sub" style={{ fontSize: 13, maxWidth: "42%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value}</span>}
      {!danger && <ChevronRight size={18} className="ns-sub" style={{ flex: "0 0 auto" }} />}
    </>
  );
  return href
    ? <a className="ns-setrow" href={href} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }} data-testid={testid}>{inner}</a>
    : <button type="button" className="ns-setrow" onClick={onClick} data-testid={testid}>{inner}</button>;
}

export function SettingsGroup({ title, children }) {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 16 }}>
      {title && <h2 className="ns-sub" style={{ margin: "0 4px", fontSize: 12.5, fontWeight: 800, letterSpacing: ".04em", textTransform: "uppercase" }}>{title}</h2>}
      <div className="ns-card ns-setgroup">{children}</div>
    </section>
  );
}

export default function StaffSettings({ onLogout }) {
  const { lang, setLang, t } = useT();
  const [sheet, setSheet] = useState("");
  const [theme, setTheme] = useState(getThemePref());
  const [pwd, setPwd] = useState({ old_password: "", new_password: "" });
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdMsg, setPwdMsg] = useState({ ok: "", err: "" });
  const themeName = t((THEMES.find(([id]) => id === theme) || THEMES[0])[1]);
  const langName = (LANGS.find((l) => l.id === lang) || LANGS[0]).label;
  const [wa, setWa] = useState("");
  // The company's WhatsApp help number (admin sets it), if there is one.
  useEffect(() => {
    api.get("/public/app-config").then((r) => setWa(String(r.data?.whatsapp_chat || "").replace(/\D/g, ""))).catch(() => {});
  }, []);

  const changePassword = async (e) => {
    e.preventDefault(); setPwdBusy(true); setPwdMsg({ ok: "", err: "" });
    try {
      await api.post("/auth/change-password", pwd);
      setPwd({ old_password: "", new_password: "" });
      setPwdMsg({ ok: t("sett.pwdChanged"), err: "" });
    } catch (e2) { setPwdMsg({ ok: "", err: (typeof e2?.response?.data?.detail === "string" && e2.response.data.detail) || t("sett.pwdErr") }); }
    finally { setPwdBusy(false); }
  };

  return (
    <div data-testid="staff-settings">
      <SettingsGroup title={t("set2.g.app")}>
        <Row Icon={theme === "dark" ? Moon : theme === "system" ? Monitor : Sun} tone="amber" title={t("sett.appearance")} value={themeName} onClick={() => setSheet("theme")} testid="row-theme" />
        <Row Icon={Languages} tone="violet" title={t("set.language")} value={langName} onClick={() => setSheet("lang")} testid="row-language" />
      </SettingsGroup>
      <SettingsGroup title={t("set2.g.account")}>
        <Row Icon={KeyRound} tone="violet" title={t("sett.changePwd")} onClick={() => { setPwdMsg({ ok: "", err: "" }); setSheet("pwd"); }} testid="row-password" />
        {wa && <Row Icon={LifeBuoy} tone="green" title={t("help.title")} href={`https://wa.me/${wa}`} testid="row-help" />}
        <Row Icon={LogOut} title={t("sett.logout")} danger onClick={onLogout} testid="row-logout" />
      </SettingsGroup>

      <BottomSheet open={sheet === "theme"} onClose={() => setSheet("")} title={t("sett.appearance")}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 8 }} role="radiogroup" aria-label={t("sett.appearance")}>
          {THEMES.map(([id, k, Icon]) => (
            <button key={id} type="button" className="ns-radio" role="radio" aria-checked={theme === id} onClick={() => { setTheme(id); setThemePref(id); setSheet(""); }} data-testid={`theme-${id}`}>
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
            <button key={id} type="button" className="ns-radio" role="radio" aria-checked={lang === id} onClick={() => { setLang(id); setSheet(""); }} data-testid={`lang-${id}`}>
              <span className="ns-tile tone-violet" style={{ width: 36, height: 36, borderRadius: 10, fontWeight: 800 }}>{id === "hi" ? "अ" : "A"}</span>
              <span style={{ flex: 1 }}><b>{label}</b></span>
              {lang === id && <Check size={18} color="#1f8a52" />}
            </button>
          ))}
        </div>
      </BottomSheet>

      <BottomSheet open={sheet === "pwd"} onClose={() => setSheet("")} title={t("sett.changePwd")}>
        <form onSubmit={changePassword} style={{ display: "flex", flexDirection: "column", gap: 10, paddingBottom: 8 }}>
          <div className="ns-field"><label htmlFor="spw-old">{t("sett.currentPwd")}</label><input id="spw-old" className="input" type="password" autoComplete="current-password" value={pwd.old_password} onChange={(e) => setPwd({ ...pwd, old_password: e.target.value })} required data-testid="staff-old-password" /></div>
          <div className="ns-field"><label htmlFor="spw-new">{t("auth.fp.newPw")}</label><input id="spw-new" className="input" type="password" autoComplete="new-password" value={pwd.new_password} onChange={(e) => setPwd({ ...pwd, new_password: e.target.value })} required minLength={6} placeholder={t("sett.min6")} data-testid="staff-new-password" /></div>
          {pwdMsg.ok && <div className="ns-ok" style={{ padding: 10, borderRadius: 12, fontWeight: 700, fontSize: 13 }} data-testid="staff-password-notice">{pwdMsg.ok}</div>}
          {pwdMsg.err && <div className="ns-bad" style={{ padding: 10, borderRadius: 12, fontWeight: 700, fontSize: 13 }} data-testid="staff-password-error">{pwdMsg.err}</div>}
          <button className="ns-btn ns-btn-block" disabled={pwdBusy} data-testid="staff-change-password">{pwdBusy ? <Loader2 size={16} className="spin" /> : <KeyRound size={16} />} {pwdBusy ? t("sett.updating") : t("sett.updatePwd")}</button>
        </form>
      </BottomSheet>
    </div>
  );
}
