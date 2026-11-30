import { useEffect } from "react";

// Best-effort OTP auto-fill. Two mechanisms, both safe no-ops where unsupported:
//   1. The `autocomplete="one-time-code"` attribute on the input (set at the call
//      site) lets the mobile keyboard surface the SMS code as a suggestion — this
//      is what works in most Android WebViews / Capacitor.
//   2. The Web OTP API (navigator.credentials.get with `otp`) auto-fills without a
//      tap on Chrome for Android when the SMS ends with the site's domain + code.
//      It throws/str rejects where unavailable (iOS, many WebViews), so we swallow.
//
// Call this hook while the OTP step is on screen; it aborts cleanly when the step
// closes or the component unmounts. `onCode` receives the 6-digit string.
export function useOtpAutofill(active, onCode) {
  useEffect(() => {
    if (!active) return undefined;
    if (typeof window === "undefined" || !("OTPCredential" in window)) return undefined;
    const ac = new AbortController();
    navigator.credentials
      .get({ otp: { transport: ["sms"] }, signal: ac.signal })
      .then((otp) => {
        const code = (otp && otp.code ? String(otp.code) : "").replace(/\D/g, "").slice(0, 6);
        if (code) onCode(code);
      })
      .catch(() => { /* unsupported / aborted / no SMS — ignore */ });
    return () => { try { ac.abort(); } catch { /* noop */ } };
  }, [active, onCode]);
}
