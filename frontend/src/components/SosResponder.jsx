import React, { useEffect, useState } from "react";
import { CheckCircle2, Footprints, ShieldCheck, XCircle, Loader2 } from "lucide-react";
import api from "@/lib/api";

// Status + action control shown inside an SOS in the alert feed.
//  • A FAMILY member sees "I'm coming" (and then who else is coming) + "Resolved".
//  • The OWNER sees "I'm safe", "False alarm" and "Resolved".
// It reads /me/sos-events/{id}/status and calls the lifecycle endpoints.
const LABEL = {
  pending: "Waiting for help", help_coming: "Help is on the way",
  safe: "Marked safe", resolved: "Resolved", false_alarm: "False alarm",
};
const TONE = {
  pending: "#ff5a74", help_coming: "#f59e0b", safe: "#10b981",
  resolved: "#10b981", false_alarm: "#8a8a99",
};

export default function SosResponder({ sosId }) {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const load = async () => {
    try { setS((await api.get(`/me/sos-events/${sosId}/status`)).data); }
    catch { /* not allowed / gone — hide */ setS(null); }
  };
  useEffect(() => { if (sosId) load(); /* eslint-disable-next-line */ }, [sosId]);

  const act = async (key, path) => {
    setBusy(key); setErr("");
    try { await api.post(`/me/sos-events/${sosId}/${path}`); await load(); }
    catch (e) { setErr(e?.response?.data?.detail || "Could not update. Try again."); }
    finally { setBusy(""); }
  };

  if (!s) return null;
  const done = s.status === "safe" || s.status === "resolved" || s.status === "false_alarm";
  const coming = (s.responders || []).map((r) => r.name).filter(Boolean);

  return (
    <div data-testid={`sos-status-${sosId}`} style={{ display: "grid", gap: 8, borderTop: "1px solid rgba(255,255,255,.08)", paddingTop: 10 }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: TONE[s.status] || "#ff5a74", display: "inline-flex", alignItems: "center", gap: 6 }}>
        <span style={{ width: 8, height: 8, borderRadius: "50%", background: TONE[s.status] || "#ff5a74", display: "inline-block" }} />
        {LABEL[s.status] || s.status}
        {s.responder_count > 0 && <span className="muted" style={{ fontWeight: 600 }}>· {s.responder_count} coming</span>}
      </div>
      {coming.length > 0 && <div className="muted" style={{ fontSize: 12 }} data-testid={`sos-coming-list-${sosId}`}>On the way: {coming.join(", ")}</div>}
      {err && <div style={{ fontSize: 12, color: "#ff5a74" }}>{err}</div>}
      {!done && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {!s.is_owner && !s.i_responded && (
            <button className="btn btn-primary btn-sm" disabled={busy === "coming"} onClick={() => act("coming", "respond")} data-testid={`sos-coming-${sosId}`}>
              {busy === "coming" ? <Loader2 size={14} className="spin" /> : <Footprints size={14} />} I'm coming
            </button>
          )}
          {!s.is_owner && s.i_responded && <span className="muted" style={{ fontSize: 12, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 5 }}><CheckCircle2 size={14} color="#10b981" /> You're on the way</span>}
          {s.is_owner && (
            <button className="btn btn-primary btn-sm" disabled={busy === "safe"} onClick={() => act("safe", "ack")} data-testid={`sos-safe-${sosId}`}>
              {busy === "safe" ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} />} I'm safe
            </button>
          )}
          {s.is_owner && (
            <button className="btn btn-ghost btn-sm" disabled={busy === "false"} onClick={() => act("false", "false-alarm")} data-testid={`sos-false-${sosId}`}>
              {busy === "false" ? <Loader2 size={14} className="spin" /> : <XCircle size={14} />} False alarm
            </button>
          )}
          <button className="btn btn-ghost btn-sm" disabled={busy === "resolve"} onClick={() => act("resolve", "resolve")} data-testid={`sos-resolve-${sosId}`}>
            {busy === "resolve" ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />} Resolved
          </button>
        </div>
      )}
    </div>
  );
}
