import axios from "axios";

// Set REACT_APP_BACKEND_URL to an origin, e.g. http://127.0.0.1:8000.
// Empty uses the same origin; trim trailing slashes and avoid duplicate /api.
const BACKEND_URL = (process.env.REACT_APP_BACKEND_URL || "").trim().replace(/\/+$/, "");
export const API = BACKEND_URL.endsWith("/api") ? BACKEND_URL : `${BACKEND_URL}/api`;

// Public website origin for shareable links / QR codes. On the native app the
// page origin is https://localhost, which must NOT appear in a shared link, so
// we use the configured public web URL when set, falling back to the origin.
const _pub = (process.env.REACT_APP_PUBLIC_WEB_URL || "").trim().replace(/\/+$/, "");
export const PUBLIC_WEB =
  _pub || (typeof window !== "undefined" ? window.location.origin : "");

const api = axios.create({ baseURL: API });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("nk_token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// One sign-in at a time. When this account is signed in on another phone, the
// server refuses this phone's token with 401 and `code: "signed_in_elsewhere"`.
// The token is dropped and the app is told (AuthContext signs out; the sign-in
// screens say why). Nothing is forced to another page from here: a page that
// needs no account (a scan page) stays where it is.
export const SIGNED_OUT_KEY = "nk_signed_out";
export function signedOutElsewhere(error) {
  return error?.response?.status === 401 && error.response?.data?.code === "signed_in_elsewhere";
}
api.interceptors.response.use((r) => r, (error) => {
  try {
    const held = localStorage.getItem("nk_token");
    // only when the refused token is the one still held: a late answer to an
    // old request must not sign out a sign-in made a moment ago on this phone
    if (signedOutElsewhere(error) && held && String(error.config?.headers?.Authorization || "") === `Bearer ${held}`) {
      localStorage.removeItem("nk_token");
      localStorage.setItem(SIGNED_OUT_KEY, "elsewhere");
      window.dispatchEvent(new CustomEvent("nk-signed-out"));
    }
  } catch (_) { /* storage switched off: the page still gets its error */ }
  return Promise.reject(error);
});

export default api;
