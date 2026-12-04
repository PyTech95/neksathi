// App lock (Android app only): with it on, Nek Sathi opens with the phone's own
// fingerprint or face unlock. The cover shows when the app is opened with a
// saved sign-in, and again after the app was away for a minute or more.
// "Sign in another way" signs this phone out and goes to the sign-in screen, so
// nobody is ever shut out by a finger that will not read.
// Never covered: a scanned QR page, a live link, the sign-in screens, and the
// crash and incoming-call screens (they are drawn above it or outside it).
//
// Once, after a sign-in on a phone that has a fingerprint or face set, a small
// card offers to switch the lock on. It is also under Settings → App.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { Fingerprint, Lock, Loader2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";
import { lockOn, setLock, lockChosen, lockStatus, askFinger, neverLocked, offerShown, markOfferShown, RELOCK_AFTER_MS } from "@/lib/appLock";

const savedSignIn = () => { try { return !!localStorage.getItem("nk_token"); } catch (_) { return false; } };

export default function AppLock() {
  const { t } = useT();
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const nav = useNavigate();
  const [locked, setLocked] = useState(() => lockOn() && savedSignIn());      // the app was opened with a saved sign-in
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  const [offer, setOffer] = useState(false);
  const asking = useRef(false);
  const leftAt = useRef(0);

  const unlock = useCallback(async () => {
    if (asking.current) return;
    asking.current = true; setBusy(true); setWhy("");
    const r = await askFinger(t("lock.promptTitle"), t("lock.promptSub"));
    asking.current = false; setBusy(false);
    if (r.ok) setLocked(false); else setWhy(r.why);
  }, [t]);

  // Away from the app for a minute or more: lock again when it comes back.
  useEffect(() => {
    let handle; let gone = false;
    (async () => {
      let App;
      try { ({ App } = await import("@capacitor/app")); } catch (_) { return; }
      if (gone) return;
      try {
        handle = await App.addListener("appStateChange", ({ isActive }) => {
          if (!isActive) { if (!asking.current) leftAt.current = Date.now(); return; }
          if (lockOn() && leftAt.current && Date.now() - leftAt.current >= RELOCK_AFTER_MS) setLocked(true);
          leftAt.current = 0;
        });
      } catch (_) { /* a website: no such event */ }
    })();
    return () => { gone = true; try { handle && handle.remove(); } catch (_) { /* gone */ } };
  }, []);

  const show = locked && !!user && !neverLocked(pathname);
  // Ask at once when the cover comes up; the button asks again.
  useEffect(() => { if (show) unlock(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [show]);
  // Signed out (or the lock was switched off): nothing to cover.
  useEffect(() => { if (!user && locked && !savedSignIn()) setLocked(false); }, [user, locked]);

  // The one-time offer after a sign-in.
  useEffect(() => {
    if (!user || user.is_admin || locked || lockChosen() || offerShown() || neverLocked(pathname)) return;
    let live = true;
    lockStatus().then((s) => { if (live && s.available) setOffer(true); });
    return () => { live = false; };
  }, [user, locked, pathname]);
  const answerOffer = async (yes) => {
    markOfferShown(); setOffer(false);
    if (!yes) return;
    const r = await askFinger(t("lock.promptTitle"), t("lock.turnOnSub"));
    if (r.ok) setLock(true);
  };
  const otherWay = () => { setLocked(false); setWhy(""); logout(); nav("/otp-login", { replace: true }); };

  if (typeof document === "undefined") return null;
  if (show) {
    return createPortal(
      <div data-testid="app-lock" role="dialog" aria-modal="true" aria-label={t("lock.title")}
        style={{ position: "fixed", inset: 0, zIndex: 9000, background: "var(--bg)", color: "var(--text)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, padding: 28, textAlign: "center" }}>
        <img src="/website/logo-icon.png" alt="" style={{ width: 72, height: 72, borderRadius: 20 }} />
        <h1 style={{ fontSize: 24, margin: "6px 0 0", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, flexWrap: "wrap" }}><Lock size={20} style={{ flex: "0 0 auto" }} /> <span>{t("lock.title")}</span></h1>
        <p className="ns-sub" style={{ margin: 0, maxWidth: 320, fontSize: 14.5 }}>{t("lock.sub")}</p>
        {why && why !== "cancel" && <div className="ns-bad" style={{ padding: "10px 12px", borderRadius: 12, fontSize: 13.5, fontWeight: 700, maxWidth: 340 }} role="alert" data-testid="app-lock-error">{t(why === "lockout" ? "lock.lockout" : "lock.failed")}</div>}
        <button type="button" className="ns-btn" style={{ minHeight: 56, minWidth: 240, fontSize: 16 }} onClick={unlock} disabled={busy} data-testid="app-lock-unlock">
          {busy ? <Loader2 size={20} className="spin" /> : <Fingerprint size={22} />} {t("lock.unlock")}
        </button>
        <button type="button" className="ns-link" style={{ background: "none", border: 0, padding: 10, font: "inherit", fontSize: 14, cursor: "pointer" }} onClick={otherWay} data-testid="app-lock-other">{t("lock.other")}</button>
      </div>, document.body);
  }
  if (offer && user) {
    return createPortal(
      <div data-testid="app-lock-offer" role="dialog" aria-label={t("lock.offerTitle")}
        style={{ position: "fixed", left: 12, right: 12, bottom: "calc(86px + env(safe-area-inset-bottom, 0px))", zIndex: 800, maxWidth: 460, margin: "0 auto" }}>
        <div className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10, boxShadow: "0 10px 30px rgba(0,0,0,.25)", border: "2px solid #1f8a52" }}>
          <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
            <span className="ns-tile tone-green" style={{ flex: "0 0 auto" }}><Fingerprint size={22} /></span>
            <div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 15.5 }}>{t("lock.offerTitle")}</b><div className="ns-sub" style={{ fontSize: 13 }}>{t("lock.offerSub")}</div></div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="ns-btn" style={{ flex: 1, minHeight: 46 }} onClick={() => answerOffer(true)} data-testid="app-lock-offer-yes">{t("lock.turnOn")}</button>
            <button type="button" className="ns-btn ns-btn-ghost" style={{ flex: 1, minHeight: 46 }} onClick={() => answerOffer(false)} data-testid="app-lock-offer-no">{t("lock.notNow")}</button>
          </div>
        </div>
      </div>, document.body);
  }
  return null;
}
