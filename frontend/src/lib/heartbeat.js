// Lightweight presence heartbeat: POST /me/heartbeat every 60s while the app is
// open and visible, so the super-admin dashboard can show Live / Active users.
// Best-effort — failures are ignored and it is a no-op when the tab is hidden.
import api from "@/lib/api";

let _timer = null;

export function startHeartbeat() {
  stopHeartbeat();
  const ping = () => {
    try { if (typeof document !== "undefined" && document.hidden) return; } catch (_) { /* ignore */ }
    api.post("/me/heartbeat").catch(() => {});
  };
  ping();
  _timer = setInterval(ping, 60000);
}

export function stopHeartbeat() {
  if (_timer) { clearInterval(_timer); _timer = null; }
}
