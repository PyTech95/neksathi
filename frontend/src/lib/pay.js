// Checkout helper for the active payment gateway (Razorpay or Cashfree).
// Works in DRY-RUN (no keys) for local testing: when createResp.dry_run is true
// we resolve immediately so the verify step completes the journey without any
// real payment. The server always confirms a payment with the gateway itself;
// nothing returned here is trusted as proof of payment.

function loadScript(src) {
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
async function cashfreeCheckout(createResp) {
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
