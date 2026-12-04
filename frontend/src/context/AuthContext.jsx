import { createContext, useContext, useEffect, useState } from "react";
import api, { SIGNED_OUT_KEY } from "@/lib/api";
import { initPush } from "@/lib/push";
import { startHeartbeat, stopHeartbeat } from "@/lib/heartbeat";
import { cacheClear } from "@/lib/cache";

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  // Guest mode: a visitor who tapped "Explore the app" can look around without
  // an account. Persisted per device so reopening keeps them in explore mode.
  const [isGuest, setIsGuest] = useState(() => {
    try { return !localStorage.getItem("nk_token") && localStorage.getItem("nk_guest") === "1"; } catch (_) { return false; }
  });
  const enterGuest = () => { try { localStorage.setItem("nk_guest", "1"); } catch (_) {} setIsGuest(true); };
  const exitGuest = () => { try { localStorage.removeItem("nk_guest"); } catch (_) {} setIsGuest(false); };

  useEffect(() => {
    const t = localStorage.getItem("nk_token");
    if (!t) {
      setLoading(false);
      return;
    }
    api
      .get("/auth/me")
      .then((r) => {
        setUser(r.data);
        // Keep the account's language in sync with this device's explicit choice
        // so server-side messages (e.g. renewal reminders) match what the user
        // sees. Only when the device has a saved choice. Best-effort.
        try {
          const l = localStorage.getItem("nk_lang");
          if ((l === "hi" || l === "en") && r.data?.lang !== l) api.put("/auth/me", { lang: l }).catch(() => {});
        } catch { /* ignore */ }
        // Sliding session: every time the app opens, swap the still-valid token
        // for a fresh one so an active user is never logged out just because the
        // app sat closed for a while. Best-effort — ignore if it fails.
        api
          .post("/auth/refresh")
          .then((rr) => {
            if (rr?.data?.access_token) localStorage.setItem("nk_token", rr.data.access_token);
          })
          .catch(() => {});
      })
      .catch((e) => {
        const status = e?.response?.status;
        // Only log out when the token is actually rejected (invalid/expired).
        // On a network/server hiccup keep the token so the session survives an
        // app restart instead of logging the user out by default.
        if (status === 401 || status === 403) localStorage.removeItem("nk_token");
      })
      .finally(() => setLoading(false));
  }, []);

  // Signed in on another phone: this phone is signed out (lib/api.js dropped the
  // token and left a note for the sign-in screen).
  useEffect(() => {
    const out = () => { cacheClear(); setUser(null); };
    window.addEventListener("nk-signed-out", out);
    return () => window.removeEventListener("nk-signed-out", out);
  }, []);
  const signedIn = () => { try { localStorage.removeItem(SIGNED_OUT_KEY); } catch (_) { /* fine */ } };

  useEffect(() => { if (user?.id) initPush(user.id); }, [user?.id]);
  // Presence heartbeat for the admin dashboard's Live / Active counts.
  useEffect(() => {
    if (user?.id) { startHeartbeat(); return () => stopHeartbeat(); }
    stopHeartbeat();
  }, [user?.id]);

  const login = async (email, password) => {
    const r = await api.post("/auth/login", { email, password });
    localStorage.setItem("nk_token", r.data.access_token);
    signedIn();
    exitGuest();
    setUser(r.data.user);
    return r.data.user;
  };

  const register = async (payload) => {
    const r = await api.post("/auth/register", payload);
    localStorage.setItem("nk_token", r.data.access_token);
    signedIn();
    exitGuest();
    setUser(r.data.user);
    return r.data.user;
  };

  const logout = () => {
    localStorage.removeItem("nk_token");
    exitGuest();
    cacheClear(); // drop cached tab data so the next account never sees it
    setUser(null);
  };

  const loginWithToken = (token, u) => {
    localStorage.setItem("nk_token", token);
    signedIn();
    exitGuest();
    setUser(u);
    return u;
  };

  return (
    <AuthCtx.Provider value={{ user, loading, isGuest, enterGuest, exitGuest, login, register, logout, loginWithToken, setUser }}>
      {children}
    </AuthCtx.Provider>
  );
}

export const useAuth = () => useContext(AuthCtx);
