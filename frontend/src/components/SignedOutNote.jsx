// Shown on the sign-in screens after this phone was signed out because the
// account was signed in on another phone (one sign-in at a time).
import { useState } from "react";
import { LogOut, X } from "lucide-react";
import { SIGNED_OUT_KEY } from "@/lib/api";
import { useT } from "@/lib/i18n";

export default function SignedOutNote() {
  const { t } = useT();
  const [show, setShow] = useState(() => { try { return localStorage.getItem(SIGNED_OUT_KEY) === "elsewhere"; } catch (_) { return false; } });
  if (!show) return null;
  const close = () => { try { localStorage.removeItem(SIGNED_OUT_KEY); } catch (_) { /* fine */ } setShow(false); };
  return (
    <div role="alert" data-testid="signed-out-note" style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "12px 14px", borderRadius: 14, marginBottom: 16, background: "rgba(245,165,36,.12)", border: "1px solid rgba(245,165,36,.5)", textAlign: "left" }}>
      <LogOut size={18} style={{ flex: "0 0 auto", marginTop: 2 }} />
      <div style={{ flex: 1, minWidth: 0, fontSize: 13.5, lineHeight: 1.45 }}>
        <b>{t("auth.signedOut.title")}</b>
        <div className="muted" style={{ marginTop: 2 }}>{t("auth.signedOut.text")}</div>
      </div>
      <button type="button" onClick={close} aria-label={t("common.close")} data-testid="signed-out-note-close" style={{ background: "none", border: "none", cursor: "pointer", color: "inherit", padding: 4, flex: "0 0 auto" }}><X size={16} /></button>
    </div>
  );
}
