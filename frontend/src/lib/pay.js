// Checkout helper for the active payment gateway (Razorpay or Cashfree).
// Works in DRY-RUN (no keys) for local testing: when createResp.dry_run is true
// we resolve immediately so the verify step completes the journey without any
// real payment. The server always confirms a payment with the gateway itself;
// nothing returned here is trusted as proof of payment.

import { Capacitor } from "@capacitor/core";
import { PUBLIC_WEB } from "./api";
import { COMPANY } from "./company";

const inApp = () => { try { return Capacitor.isNativePlatform(); } catch { return false; } };

// True while the app is waiting for the customer to come back from the payment
// page in the phone's browser (see cashfreeFromApp). A "back to the app" link
// then only brings the app to the front; the waiting screen finishes the order.
let waiting = false;
export const isCheckoutWaiting = () => waiting;

// The payment page on our website. A page inside the app has the address
// https://localhost, which Cashfree refuses ("is not enabled or approved"), so
// the app pays on the approved website address in the phone's browser.
export function payPageUrl(createResp) {
  const fromServer = String(createResp?.pay_page || "");
  const site = /^https:\/\/(?!localhost\b)/i.test(PUBLIC_WEB) ? PUBLIC_WEB : COMPANY.site;
  const page = /^https:\/\/(?!localhost\b)[^\s#?]+$/i.test(fromServer) ? fromServer : `${site}/pay/start`;
  const q = new URLSearchParams({ sid: String(createResp?.payment_session_id || ""), mode: createResp?.cf_mode === "production" ? "production" : "sandbox", app: "1" });
  return `${page}#${q.toString()}`;      // after "#": the browser does not send it to any server
}

// In the app: open the website's payment page in the phone's browser and wait
// until the customer is back in the app. The caller's verify step then asks the
// server, and the server asks Cashfree, whether the order is really paid.
function cashfreeFromApp(createResp) {
  return new Promise((resolve, reject) => {
    let left = false; let done = false; let timer = null;
    const handles = [];
    const finish = (fn, v) => {
      if (done) return;
      done = true; waiting = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      handles.forEach((h) => { try { h?.remove?.(); } catch { /* ignore */ } });
      fn(v);
    };
    const onLeft = () => { left = true; };
    const onBack = () => { if (left) setTimeout(() => finish(resolve, { cashfree: true }), 900); };
    function onVisible() { if (document.visibilityState === "hidden") onLeft(); else onBack(); }
    waiting = true;
    document.addEventListener("visibilitychange", onVisible);
    import("@capacitor/app").then(async ({ App }) => {
      for (const [name, fn] of [["pause", onLeft], ["resume", onBack]]) {
        try { const h = await App.addListener(name, fn); if (done) h?.remove?.(); else handles.push(h); } catch { /* an older app build */ }
      }
    }).catch(() => {});
    // The browser did not open (no browser on the phone): do not wait for ever.
    timer = setTimeout(() => { if (!left) finish(reject, new Error("Could not open the payment page. Please try again.")); }, 8000);
    window.location.assign(payPageUrl(createResp));     // an outside address: Android opens it in the browser
  });
}

export function loadScript(src) {
  return new Promise((resolve) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve(true);
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

// Cashfree: open checkout with the payment_session_id the server created.
// Whatever happens in the pop-up, the caller's verify step asks the server,
// and the server asks Cashfree, whether the order is really paid.
// On the website it opens as a pop-up on the page; in the app, see cashfreeFromApp.
async function cashfreeCheckout(createResp) {
  if (inApp()) return cashfreeFromApp(createResp);
  const ok = await loadScript("https://sdk.cashfree.com/js/v3/cashfree.js");
  if (!ok || !window.Cashfree) throw new Error("Could not load Cashfree. Check your connection.");
  const cashfree = window.Cashfree({ mode: createResp.cf_mode === "production" ? "production" : "sandbox" });
  const result = await cashfree.checkout({ paymentSessionId: createResp.payment_session_id, redirectTarget: "_modal" });
  if (result?.redirect) {
    // The pop-up could not open here (some in-app browsers): Cashfree takes the
    // customer to our return page, which finishes the order. Stop this flow.
    return new Promise(() => {});
  }
  return { cashfree: true };
}

// createResp = response from /orders/create, /me/recharge/create and the other
// "create" calls. Resolves with the verify payload (empty for dry-run and
// Cashfree), rejects if the customer cancelled a Razorpay payment.
export async function runCheckout(createResp) {
  if (createResp.dry_run) {
    return { dry: true };
  }
  if (createResp.provider === "free") {
    return { dry: true };     // fully paid from the wallet: nothing to pay at the gateway
  }
  if (createResp.provider === "cashfree") {
    return cashfreeCheckout(createResp);
  }
  const ok = await loadScript("https://checkout.razorpay.com/v1/checkout.js");
  if (!ok) throw new Error("Could not load Razorpay. Check your connection.");
  return new Promise((resolve, reject) => {
    const rzp = new window.Razorpay({
      key: createResp.key_id,
      amount: createResp.amount_paise,
      currency: createResp.currency || "INR",
      name: createResp.name || "Nek Sathi",
      description: createResp.description || "",
      order_id: createResp.provider_order_id,
      prefill: createResp.prefill || {},
      theme: { color: "#e92546" },
      handler: (resp) =>
        resolve({
          razorpay_payment_id: resp.razorpay_payment_id,
          razorpay_order_id: resp.razorpay_order_id,
          razorpay_signature: resp.razorpay_signature,
        }),
      modal: { ondismiss: () => reject(new Error("Payment cancelled")) },
    });
    rzp.open();
  });
}

export const rupee = (paise) => `₹${(((paise || 0) / 100)).toLocaleString("en-IN")}`;
