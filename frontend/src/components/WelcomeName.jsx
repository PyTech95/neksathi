// The only question a new user is asked after logging in with their mobile
// number: their name. One box, one button; "Later" skips it for this visit.
import { useState } from "react";
import { Loader2 } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";
import BottomSheet from "@/components/BottomSheet";
import { useTourDone } from "@/components/AppTour";

export const nameMissing = (user) => {
  const n = (user?.name || "").trim();
  return !!user && (!n || n === "Nek Sathi User");
};
const SKIP = "ns_name_later";

export default function WelcomeName() {
  const { user, setUser } = useAuth();
  const { t } = useT();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [later, setLater] = useState(() => { try { return sessionStorage.getItem(SKIP) === "1"; } catch { return false; } });
  const toured = useTourDone();
  if (!nameMissing(user) || later || !toured) return null;

  const skip = () => { try { sessionStorage.setItem(SKIP, "1"); } catch { /* fine */ } setLater(true); };
  const save = async (e) => {
    e.preventDefault();
    const clean = name.trim().replace(/\s+/g, " ");
    if (clean.length < 2) { setErr(t("welcome.nameShort")); return; }
    setBusy(true); setErr("");
    try {
      const r = await api.put("/auth/me", { name: clean });
      setUser?.(r.data);
    } catch (e2) {
      setErr(typeof e2?.response?.data?.detail === "string" ? e2.response.data.detail : t("welcome.nameErr"));
    } finally { setBusy(false); }
  };

  return (
    <BottomSheet open onClose={skip} title={t("welcome.title")}>
      <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 12, paddingBottom: 10 }} data-testid="welcome-name">
        <p className="ns-sub" style={{ fontSize: 14, margin: 0 }}>{t("welcome.sub")}</p>
        <label htmlFor="welcome-name-input" style={{ fontWeight: 800, fontSize: 14 }}>{t("welcome.label")}</label>
        <input id="welcome-name-input" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80}
          autoComplete="name" autoCapitalize="words" autoFocus placeholder={t("welcome.ph")} data-testid="welcome-name-input"
          style={{ fontSize: 18, minHeight: 54 }} />
        {err && <div className="ns-bad" style={{ padding: 10, borderRadius: 12, fontWeight: 700, fontSize: 13 }} role="alert">{err}</div>}
        <button className="ns-btn ns-btn-block" disabled={busy} style={{ minHeight: 54, fontSize: 16 }} data-testid="welcome-name-save">
          {busy ? <Loader2 size={18} className="spin" /> : null} {t("welcome.save")}
        </button>
        <button type="button" className="ns-link" onClick={skip} style={{ alignSelf: "center", background: "none", border: "none", padding: 6 }} data-testid="welcome-name-later">{t("welcome.later")}</button>
      </form>
    </BottomSheet>
  );
}
