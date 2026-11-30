import { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { Capacitor } from "@capacitor/core";

// Android hardware back button -> backward navigation instead of closing the app.
// Example: Home -> Safety -> Family -> QR, then back unwinds QR -> Family ->
// Safety -> Home, one page per press. The app only exits (double-press) when
// already on a home/root screen. An open overlay/modal closes first.
export default function BackButtonHandler() {
  const nav = useNavigate();
  const loc = useLocation();
  const locRef = useRef(loc);
  locRef.current = loc;
  const [exitHint, setExitHint] = useState(false);

  useEffect(() => {
    let native = false;
    try { native = Capacitor.isNativePlatform(); } catch (_) { native = false; }
    if (!native) return undefined;

    let handle;
    let cancelled = false;
    let lastBackAt = 0;

    (async () => {
      let App;
      try { ({ App } = await import("@capacitor/app")); } catch (_) { return; }
      if (cancelled) return;
      handle = await App.addListener("backButton", ({ canGoBack }) => {
        // 1) Close any open overlay/modal first (don't navigate underneath it).
        const overlay = document.querySelector(".modal-overlay");
        if (overlay) { try { overlay.click(); } catch (_) { /* noop */ } return; }

        const path = locRef.current.pathname;
        const atHome = path === "/" || path === "/dashboard";

        if (!atHome) {
          // A deeper screen -> go back one page, or fall back to the home screen.
          if (canGoBack) window.history.back();
          else nav("/dashboard");
          return;
        }
        // On the home screen: require a second press within 2s to exit.
        const now = Date.now();
        if (now - lastBackAt < 2000) {
          try { App.exitApp(); } catch (_) { /* noop */ }
        } else {
          lastBackAt = now;
          setExitHint(true);
          setTimeout(() => setExitHint(false), 2000);
        }
      });
    })();

    return () => { cancelled = true; if (handle) { try { handle.remove(); } catch (_) { /* noop */ } } };
  }, [nav]);

  if (!exitHint) return null;
  return (
    <div data-testid="exit-hint" style={{
      position: "fixed", left: "50%", bottom: 90, transform: "translateX(-50%)",
      background: "rgba(20,20,28,.92)", color: "#fff", padding: "9px 16px", borderRadius: 20,
      fontSize: 13.5, zIndex: 100000, boxShadow: "0 8px 24px -8px rgba(0,0,0,.6)", pointerEvents: "none",
    }}>Press back again to exit</div>
  );
}
