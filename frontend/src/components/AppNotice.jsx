// Notices the Super Admin can switch on (System page): a maintenance line at
// the top of the app, and asking an old Android app to update. Neither ever
// covers SOS, scanning or a public QR page.
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import api from "@/lib/api";
import { Wrench, Download, X, Siren } from "lucide-react";

// "1.10.2" vs "1.9.0" -> -1 / 0 / 1 (numbers, not text).
export function cmpVersion(a, b) {
  const pa = String(a || "").split(".").map((n) => parseInt(n, 10) || 0), pb = String(b || "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
  }
  return 0;
}
// Pages that must never be covered by the update screen.
const ALWAYS_OPEN = ["/safety", "/sos", "/scan", "/v/", "/t/", "/s/", "/helplines", "/login", "/admin"];

export default function AppNotice() {
  const { pathname } = useLocation();
  const [cfg, setCfg] = useState(null);
  const [version, setVersion] = useState(null);
  const [closed, setClosed] = useState({});

  useEffect(() => {
    let live = true;
    const load = () => api.get("/public/app-config").then((r) => { if (live) setCfg(r.data); }).catch(() => {});
    load();
    const t = setInterval(load, 10 * 60 * 1000);
    if (Capacitor.isNativePlatform()) {
      import("@capacitor/app").then(({ App }) => App.getInfo()).then((i) => { if (live) setVersion(i?.version || null); }).catch(() => {});
    }
    return () => { live = false; clearInterval(t); };
  }, []);

  if (!cfg) return null;
  const up = cfg.update || {};
  const must = version && up.min_version && cmpVersion(version, up.min_version) < 0;
  const newer = version && !must && up.latest_version && cmpVersion(version, up.latest_version) < 0;
  const open = ALWAYS_OPEN.some((p) => pathname === p || pathname.startsWith(p));

  if (must && !open) {
    return (
      <div className="nk-modal" style={{ zIndex: 4000 }} data-testid="update-required">
        <div className="glass card-pad nk-modal-card" style={{ maxWidth: 420, textAlign: "center" }}>
          <Download size={34} style={{ color: "var(--accent)", margin: "0 auto 10px" }} />
          <h2 style={{ fontSize: 22, marginBottom: 6 }}>Please update Nek Sathi</h2>
          <p className="muted" style={{ fontSize: 14, lineHeight: 1.5, marginBottom: 16 }}>{up.message || "This version is old. Update the app to keep everything working."}</p>
          <a className="btn btn-primary btn-block" href={up.store_url} target="_blank" rel="noreferrer" data-testid="update-now">Update now</a>
          <Link className="btn btn-ghost btn-block" style={{ marginTop: 10 }} to="/safety" data-testid="update-sos"><Siren size={16} /> Emergency? Open SOS</Link>
        </div>
      </div>
    );
  }
  const maint = cfg.maintenance?.on && cfg.maintenance.message && !closed.maint;
  if (!maint && !(newer && !closed.update)) return null;
  return (
    <div style={{ position: "relative", zIndex: 60 }} data-testid="app-notice">
      {maint && (
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "10px 14px", background: "#f59e0b", color: "#1a1206", fontSize: 13.5, fontWeight: 600 }} data-testid="maintenance-banner">
          <Wrench size={16} style={{ flex: "0 0 16px", marginTop: 2 }} /><span style={{ flex: 1 }}>{cfg.maintenance.message}</span>
          <button type="button" onClick={() => setClosed((c) => ({ ...c, maint: true }))} aria-label="Close" style={{ border: 0, background: "none", color: "inherit", cursor: "pointer", padding: 0 }}><X size={16} /></button>
        </div>
      )}
      {newer && !closed.update && (
        <div style={{ display: "flex", gap: 10, alignItems: "center", padding: "9px 14px", background: "#e92546", color: "#fff", fontSize: 13.5 }} data-testid="update-banner">
          <Download size={16} style={{ flex: "0 0 16px" }} /><span style={{ flex: 1 }}>A new version of Nek Sathi is ready.</span>
          <a href={up.store_url} target="_blank" rel="noreferrer" style={{ color: "#fff", fontWeight: 700, textDecoration: "underline" }}>Update</a>
          <button type="button" onClick={() => setClosed((c) => ({ ...c, update: true }))} aria-label="Close" style={{ border: 0, background: "none", color: "inherit", cursor: "pointer", padding: 0 }}><X size={16} /></button>
        </div>
      )}
    </div>
  );
}
