import { useEffect, useState, useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Bell } from "lucide-react";
import api from "@/lib/api";

// The bell opens the Alert feed page in one tap (each alert opens in place
// there with "View details"). The red count shows how many alerts arrived
// since the feed was last opened.
const SEEN_KEY = "nk_notif_seen_at";
const getSeen = () => { try { return localStorage.getItem(SEEN_KEY) || ""; } catch (_) { return ""; } };
export const markAlertsSeen = () => { try { localStorage.setItem(SEEN_KEY, new Date().toISOString()); } catch (_) { /* ignore */ } };

export default function NotificationBell() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [unread, setUnread] = useState(0);

  const refreshBadge = useCallback(async () => {
    try {
      const r = await api.get("/alerts/count", { params: { since: getSeen() || undefined } });
      setUnread(r.data.unread || 0);
    } catch (_) { /* offline: keep the last count */ }
  }, []);

  useEffect(() => {
    refreshBadge();
    const t = setInterval(refreshBadge, 60000);
    return () => clearInterval(t);
  }, [refreshBadge]);

  // Being on the feed counts as having seen everything.
  useEffect(() => {
    if (pathname === "/alerts") { markAlertsSeen(); setUnread(0); }
  }, [pathname]);

  const open = () => {
    markAlertsSeen();
    setUnread(0);
    if (pathname !== "/alerts") nav("/alerts");
  };
  const badge = unread > 9 ? "9+" : String(unread);

  return (
    <div className="nk-bell" style={{ position: "relative" }} data-testid="notif-bell">
      <button
        type="button"
        onClick={open}
        aria-label={unread > 0 ? `Alert feed, ${unread} new` : "Alert feed"}
        data-testid="notif-bell-btn"
        style={{ position: "relative", background: "none", border: "none", cursor: "pointer", color: "var(--text)", display: "grid", placeItems: "center", width: 44, height: 44, borderRadius: 12 }}
      >
        <Bell size={21} />
        {/* Anchored from the left so a wide badge ("9+") grows away from the bell instead of covering it. */}
        {unread > 0 && (
          <span
            data-testid="notif-bell-badge"
            style={{ position: "absolute", top: 3, left: 24, minWidth: 17, height: 17, padding: "0 4px", borderRadius: 999, background: "#ff3b5c", color: "#fff", fontSize: 10.5, fontWeight: 800, lineHeight: "17px", textAlign: "center", boxShadow: "0 0 0 2px var(--bg)" }}
          >
            {badge}
          </span>
        )}
      </button>
    </div>
  );
}
