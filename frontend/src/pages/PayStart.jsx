// Paying from the Nek Sathi app.
//
// A page inside the app has the address https://localhost, and Cashfree only
// opens checkout for an approved website address. So the app opens THIS page of
// the website in the phone's browser (/pay/start#sid=…): it starts Cashfree's
// own checkout page. After the payment Cashfree sends the customer to
// /pay/return, which (for a payment that began in the app) shows "Back to the
// Nek Sathi app". The app then asks the server whether the order is paid.
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, AlertTriangle, ShieldCheck, Smartphone } from "lucide-react";
import { useT } from "@/lib/i18n";
import { openAppUrl } from "@/lib/appLink";
import { loadScript } from "@/lib/pay";

const FLAG = "ns_pay_app";
const FRESH_MS = 45 * 60 * 1000;
function markFromApp() { try { localStorage.setItem(FLAG, String(Date.now())); } catch { /* private window */ } }
// Did the payment that just came back begin in the app (in this browser, a short while ago)?
export function cameFromApp() {
  try { const at = Number(localStorage.getItem(FLAG)); return at > 0 && Date.now() - at < FRESH_MS; } catch { return false; }
}

const card = { padding: 30, textAlign: "center", marginTop: 30 };

export default function PayStart() {
  const { t } = useT();
  const [err, setErr] = useState("");
  const begun = useRef(false);
  const q = new URLSearchParams(String(window.location.hash || "").replace(/^#/, ""));
  const sid = q.get("sid") || "";
  const mode = q.get("mode") === "production" ? "production" : "sandbox";
  const fromApp = q.get("app") === "1";

  const open = useCallback(async () => {
    setErr("");
    if (!/^[A-Za-z0-9_.-]{20,400}$/.test(sid)) { setErr(t("pay.badLink")); return; }
    if (fromApp) markFromApp();
    const ok = await loadScript("https://sdk.cashfree.com/js/v3/cashfree.js");
    if (!ok || !window.Cashfree) { setErr(t("pay.noLoad")); return; }
    try { await window.Cashfree({ mode }).checkout({ paymentSessionId: sid, redirectTarget: "_self" }); }
    catch { setErr(t("pay.noLoad")); }
  }, [sid, mode, fromApp, t]);

  useEffect(() => { if (!begun.current) { begun.current = true; open(); } }, [open]);

  return (
    <div className="page" data-testid="pay-start-page">
      <div className="container-nk" style={{ maxWidth: 480 }}>
        <div className="glass card-pad" style={card}>
          {!err ? (
            <>
              <Loader2 size={40} className="spin" style={{ margin: "0 auto" }} />
              <h2 style={{ fontSize: 21, marginTop: 12 }} data-testid="pay-start-opening">{t("pay.opening")}</h2>
              <p className="muted">{t("pay.openingSub")}</p>
            </>
          ) : (
            <>
              <AlertTriangle size={46} color="#e92546" style={{ margin: "0 auto" }} />
              <h2 style={{ fontSize: 21, marginTop: 12 }}>{t("pay.notOpened")}</h2>
              <p className="muted" style={{ marginBottom: 16 }} data-testid="pay-start-error">{err}</p>
              <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-primary" onClick={open} data-testid="pay-start-retry">{t("pay.tryAgain")}</button>
                {fromApp && <a className="btn btn-ghost" href={openAppUrl("back")} data-testid="pay-start-back"><Smartphone size={16} /> {t("pay.backBtn")}</a>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// Shown on /pay/return in the phone's browser after a payment that began in the app.
export function PayBackToApp({ orderId }) {
  const { t } = useT();
  const good = /^[A-Za-z0-9_-]{6,64}$/.test(orderId || "");
  const link = openAppUrl(good ? `pay/return?order_id=${orderId}` : "back");
  // Try once by itself; a browser that only follows such a link after a tap does
  // nothing here (this try has no Play Store fall-back), and the button stays.
  useEffect(() => {
    if (!good || !link.startsWith("intent://")) return undefined;
    const quiet = link.replace(/;S\.browser_fallback_url=[^;]*/, "");
    const id = setTimeout(() => { try { window.location.href = quiet; } catch { /* the button is there */ } }, 700);
    return () => clearTimeout(id);
  }, [good, link]);
  return (
    <div className="page" data-testid="pay-back-page">
      <div className="container-nk" style={{ maxWidth: 480 }}>
        <div className="glass card-pad" style={card}>
          <ShieldCheck size={50} color="#10b981" style={{ margin: "0 auto" }} />
          <h2 style={{ fontSize: 22, marginTop: 12 }} data-testid="pay-back-title">{t("pay.backTitle")}</h2>
          <p className="muted" style={{ marginBottom: 18 }}>{t("pay.backSub")}</p>
          <a className="btn btn-primary btn-block" href={link} style={{ minHeight: 52, fontSize: 16 }} data-testid="pay-back-btn"><Smartphone size={18} /> {t("pay.backBtn")}</a>
          {good && <p style={{ marginTop: 14, fontSize: 13 }}><a className="muted" href={`/pay/return?order_id=${orderId}&web=1`} style={{ textDecoration: "underline" }} data-testid="pay-back-web">{t("pay.backWeb")}</a></p>}
        </div>
      </div>
    </div>
  );
}
