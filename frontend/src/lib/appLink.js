// Links from a web page into the Nek Sathi Android app.
//
// openAppUrl(path) gives ONE link that opens the app on `path` when the app is
// on the phone, and the Play Store when it is not. `ref` rides along to the
// Play Store, and the freshly installed app reads it on its first start (see
// components/DeepLinks.jsx), so a new sticker scanned before the install is
// still the one being activated after it.
export const APP_ID = "com.neksathi.app";
export const PLAY_URL = `https://play.google.com/store/apps/details?id=${APP_ID}`;

const ua = () => (typeof navigator === "undefined" ? "" : navigator.userAgent || "");
export const isAndroid = () => /android/i.test(ua());
export const isIOS = () => /iphone|ipad|ipod/i.test(ua());
// A page shown inside another app (a scanner app's own browser): such a view
// cannot follow an "open the app" link, so it gets the plain Play Store link.
export const isWebView = () => /\bwv\b|; wv\)/i.test(ua());

export const playUrl = (ref) => (ref ? `${PLAY_URL}&referrer=${encodeURIComponent(ref)}` : PLAY_URL);

export function openAppUrl(path, ref) {
  const fallback = playUrl(ref);
  if (!isAndroid() || isWebView()) return fallback;
  const p = String(path || "/").replace(/^\/+/, "");
  return `intent://open/${p}#Intent;scheme=neksathi;package=${APP_ID};S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
}

// The in-app page for a link that opened the app ("neksathi://open/claim/NS-1",
// "https://neksathi.in/claim/NS-1"), or "" when it is not one of ours.
export function appPathFromUrl(url) {
  const s = String(url || "");
  const claim = s.match(/[/]claim[/]([A-Za-z0-9][A-Za-z0-9-]{1,40})(?:[/?#]|$)/);
  if (claim) return `/activate?serial=${encodeURIComponent(claim[1])}`;
  const pub = s.match(/[/](scan|t|c)[/]([A-Za-z0-9_-]{2,64})(?:[/?#]|$)/);
  if (pub) return `/${pub[1]}/${pub[2]}`;
  if (/[/]open[/]dashboard(?:[/?#]|$)/.test(s)) return "/dashboard";
  // Back from the payment page in the browser ("neksathi://open/pay/return?order_id=ns_…").
  const paid = s.match(/[/]open[/]pay[/]return[?]order_id=([A-Za-z0-9_-]{6,64})(?:[&#]|$)/);
  if (paid) return `/pay/return?order_id=${paid[1]}`;
  return "";
}

// The sticker in a Play Store install referrer ("claim=NS-1&utm_source=…").
export function claimFromReferrer(referrer) {
  try {
    const v = new URLSearchParams(String(referrer || "")).get("claim") || "";
    return /^[A-Za-z0-9][A-Za-z0-9-]{1,40}$/.test(v) ? v : "";
  } catch { return ""; }
}
