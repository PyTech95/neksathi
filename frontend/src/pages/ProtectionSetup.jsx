import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import NekNative from "@/lib/neknative";

// Protection setup (P6) — the real-world blocker on Xiaomi/Oppo/Vivo etc. is that
// the OS kills background apps and blocks background camera/siren unless the user
// turns a few things on. This screen walks them through it with one-tap buttons
// that deep-link into the right Android settings (via the native plugin), plus
// brand-specific tips. Without these, NO app can reliably protect the phone.
const isNative = () => { try { return Capacitor.isNativePlatform(); } catch (_) { return false; } };

function detectBrand() {
  const ua = (navigator.userAgent || "").toLowerCase();
  if (/(xiaomi|redmi|poco|miui)/.test(ua)) return "Xiaomi / Redmi / POCO (MIUI)";
  if (/(oppo|realme|coloros)/.test(ua)) return "Oppo / Realme (ColorOS)";
  if (/(vivo|funtouch|iqoo)/.test(ua)) return "Vivo / iQOO (Funtouch)";
  if (/samsung/.test(ua)) return "Samsung (One UI)";
  return null;
}

const BRAND_TIPS = {
  "Xiaomi / Redmi / POCO (MIUI)": [
    "Settings → Apps → Nek Sathi → Autostart → ON",
    "Settings → Apps → Nek Sathi → Other permissions → Display pop-up windows while running in background → ON",
    "Recent apps → lock Nek Sathi (padlock) so it isn't cleared",
  ],
  "Oppo / Realme (ColorOS)": [
    "Settings → Apps → Nek Sathi → Allow auto-launch → ON",
    "Settings → Battery → App battery management → Nek Sathi → Allow background activity",
  ],
  "Vivo / iQOO (Funtouch)": [
    "Settings → Battery → High background power consumption → allow Nek Sathi",
    "Settings → Apps → Autostart → Nek Sathi → ON",
  ],
  "Samsung (One UI)": [
    "Settings → Apps → Nek Sathi → Battery → Unrestricted",
    "Settings → Battery → Background usage limits → remove Nek Sathi from 'Sleeping apps'",
  ],
};

export default function ProtectionSetup() {
  const [brand, setBrand] = useState(null);
  const [smsOk, setSmsOk] = useState(null);

  useEffect(() => {
    setBrand(detectBrand());
    (async () => {
      if (!isNative()) return;
      try { const r = await NekNative.hasSmsPermission(); setSmsOk(!!(r && r.granted)); } catch (_) {}
    })();
  }, []);

  const call = async (fn) => { if (!isNative()) return; try { await NekNative[fn](); } catch (_) {} };
  const requestSms = async () => {
    if (!isNative()) return;
    try { await NekNative.sendSms({ numbers: [], text: "" }); } catch (_) {}   // triggers the permission prompt
    try { const r = await NekNative.hasSmsPermission(); setSmsOk(!!(r && r.granted)); } catch (_) {}
  };

  const steps = [
    { title: "Display over other apps", why: "Lets the app open the camera and show the alert from the background / lock screen.", btn: "Open setting", fn: "openOverlaySettings" },
    { title: "Battery → Unrestricted", why: "Stops Android from killing protection in the background.", btn: "Allow", fn: "requestIgnoreBatteryOptimizations" },
    { title: "Full-screen alerts", why: "So SOS / crash / intruder screens pop up over everything.", btn: "Open setting", fn: "openFullScreenIntentSettings" },
    { title: "App settings (autostart, lock-screen, notifications)", why: "Turn on autostart and lock-screen notifications here.", btn: "Open app settings", fn: "openAppInfoSettings" },
  ];

  return (
    <div style={{ maxWidth: 640, margin: "0 auto", padding: 16 }}>
      <h2 style={{ margin: "4px 0 2px", fontSize: 22 }}>Protection setup</h2>
      <p style={{ color: "#6b7280", margin: "0 0 14px", fontSize: 14 }}>
        Turn these on so Nek Sathi can protect your phone even when it’s locked or in the background.
        {!isNative() && " (Open this in the Nek Sathi app to use the one-tap buttons.)"}
      </p>

      {brand && (
        <div style={{ background: "#eff6ff", border: "1px solid #bfdbfe", borderRadius: 12, padding: 14, marginBottom: 16 }}>
          <div style={{ fontWeight: 700, color: "#1e40af" }}>📱 {brand}</div>
          <ul style={{ margin: "8px 0 0", paddingLeft: 18, color: "#1e3a8a", fontSize: 13.5 }}>
            {(BRAND_TIPS[brand] || []).map((t, i) => <li key={i} style={{ marginBottom: 4 }}>{t}</li>)}
          </ul>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {steps.map((s) => (
          <div key={s.fn} style={{ display: "flex", gap: 12, alignItems: "center", padding: 14, background: "#fff",
                                   border: "1px solid #eef0f3", borderRadius: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700 }}>{s.title}</div>
              <div style={{ fontSize: 13, color: "#6b7280", marginTop: 2 }}>{s.why}</div>
            </div>
            <button onClick={() => call(s.fn)} disabled={!isNative()}
              style={{ whiteSpace: "nowrap", padding: "8px 14px", borderRadius: 10, fontWeight: 700, fontSize: 13,
                       border: "none", cursor: isNative() ? "pointer" : "not-allowed",
                       background: isNative() ? "#2563eb" : "#cbd5e1", color: "#fff" }}>
              {s.btn}
            </button>
          </div>
        ))}

        <div style={{ display: "flex", gap: 12, alignItems: "center", padding: 14, background: "#fff",
                      border: "1px solid #eef0f3", borderRadius: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700 }}>SMS permission {smsOk === true && <span style={{ color: "#15803d" }}>✓ on</span>}</div>
            <div style={{ fontSize: 13, color: "#6b7280", marginTop: 2 }}>
              Lets SOS send an SMS to your family from your own number when there’s no internet.
            </div>
          </div>
          <button onClick={requestSms} disabled={!isNative() || smsOk === true}
            style={{ whiteSpace: "nowrap", padding: "8px 14px", borderRadius: 10, fontWeight: 700, fontSize: 13,
                     border: "none", cursor: isNative() && smsOk !== true ? "pointer" : "not-allowed",
                     background: smsOk === true ? "#86efac" : (isNative() ? "#2563eb" : "#cbd5e1"), color: "#fff" }}>
            {smsOk === true ? "Granted" : "Allow SMS"}
          </button>
        </div>
      </div>
    </div>
  );
}
