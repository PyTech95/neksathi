import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ShieldCheck, Siren, Loader2, CheckCircle2, Video } from "lucide-react";
import api from "@/lib/api";
import { sendSos, gatherTelemetry } from "@/lib/sos";
import { getPosition, captureSosPhoto, recordSosVideo } from "@/lib/native";
import { startCrashWatch, ensureMotionPermission } from "@/lib/crash";
import { startCrashRecording, uploadClip, recordingLine } from "@/lib/crashVideo";

const KEY = "nk_crash_on";
const COUNTDOWN = 20; // seconds before an un-cancelled crash auto-sends SOS

export const crashEnabled = () => { try { return localStorage.getItem(KEY) === "1"; } catch (_) { return false; } };
export const setCrashEnabled = (on) => {
  try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (_) {}
  try { window.dispatchEvent(new Event("nk-crash-change")); } catch (_) {}
};

// Mounted once (in the Shell). When crash detection is on it watches the
// accelerometer; a possible crash raises a full-screen countdown. "I'm OK"
// cancels; otherwise an SOS auto-sends to the family at zero.
//
// While the countdown runs the phone records a short video: the back camera,
// then the front (a WebView can open only one camera at a time). The screen says
// so. "I'm OK" stops it and nothing is kept. When the SOS is sent the clips go
// with it, for the family circle and the Super Admin.
export default function CrashDetector() {
  const [on, setOn] = useState(crashEnabled());
  const [phase, setPhase] = useState("idle"); // idle | countdown | sending | sent
  const [left, setLeft] = useState(COUNTDOWN);
  const tickRef = useRef(null);
  const recRef = useRef(null);                       // the recording of this crash: { done, cancel }
  const posRef = useRef(null);                       // the place, looked for from the moment of the crash
  const [recStep, setRecStep] = useState(null);      // what the camera is doing, for the screen

  useEffect(() => {
    const onChange = () => setOn(crashEnabled());
    window.addEventListener("nk-crash-change", onChange);
    return () => window.removeEventListener("nk-crash-change", onChange);
  }, []);

  // Attach / detach the accelerometer watcher with the setting.
  useEffect(() => {
    if (!on) return;
    let stop = () => {};
    let alive = true;
    ensureMotionPermission().then((ok) => {
      if (!ok || !alive) return;
      stop = startCrashWatch(() => {
        setPhase((p) => (p === "idle" ? "countdown" : p)); // ignore while already handling one
      });
    });
    return () => { alive = false; try { stop(); } catch (_) {} };
  }, [on]);

  // Countdown → auto-send.
  useEffect(() => {
    if (phase !== "countdown") return;
    setLeft(COUNTDOWN);
    try { navigator.vibrate && navigator.vibrate([400, 200, 400, 200, 400]); } catch (_) {}
    // Find the place now, while the countdown runs, so the SOS does not wait for GPS when it is sent.
    posRef.current = getPosition({ timeout: 15000 }).then((p) => ({ latitude: p.latitude, longitude: p.longitude })).catch(() => null);
    // record from this moment: what happens right after the impact is what matters
    setRecStep(null);
    try { recRef.current = startCrashRecording({ record: recordSosVideo, onStep: setRecStep }); } catch (_) { recRef.current = null; }
    tickRef.current = setInterval(() => {
      setLeft((n) => {
        if (n <= 1) { clearInterval(tickRef.current); sendSos(); return 0; }
        return n - 1;
      });
    }, 1000);
    return () => clearInterval(tickRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const cancel = () => {
    clearInterval(tickRef.current);
    if (recRef.current) { try { recRef.current.cancel(); } catch (_) {} recRef.current = null; }   // nothing is kept
    setRecStep(null); setPhase("idle");
  };

  const sendSos = async () => {
    setPhase("sending");
    // The place was looked for during the countdown: wait at most 1.5 seconds more for it, never longer.
    let coords = {};
    const looking = posRef.current; posRef.current = null;
    try {
      const found = await Promise.race([looking || Promise.resolve(null), new Promise((r) => setTimeout(() => r(null), 1500))]);
      if (found) coords = found;
    } catch (_) {}
    try {
      // Crash telemetry for the alert: speed / battery / network (vehicle filled by server).
      const telemetry = await gatherTelemetry(coords);
      const r = await sendSos({ ...coords, source: "crash", telemetry });
      const ev = r.data;
      // Sent without a place (GPS was still searching): add it to this SOS as soon as it is found.
      if (ev?.id && coords.latitude == null && looking) looking.then((p) => { if (p) api.post(`/me/sos-events/${ev.id}/location`, p).catch(() => {}); }).catch(() => {});
      // Attach a front-camera photo to the crash SOS (best-effort). Native
      // captures + uploads it; on web we grab a selfie. Never blocks the alert.
      if (ev?.id) {
        // The clips go with this SOS once the recording is finished (it may still be
        // running if "Send SOS now" was pressed early). The camera is busy until then,
        // so the photo is taken after it, and only when there is no front clip.
        const rec = recRef.current; recRef.current = null;
        const photo = () => captureSosPhoto(ev.id, "user").then((webPhoto) => {
          if (webPhoto) api.post(`/me/sos-events/${ev.id}/photo`, { photo_base64: webPhoto }).catch(() => {});
        }).catch(() => {});
        const post = (path, body) => api.post(path, body).then((x) => x.data);
        (rec ? rec.done : Promise.resolve([])).then(async (clips) => {
          for (const clip of clips) {
            try { await uploadClip(post, clip, { sosEventId: ev.id, ...coords }); } catch (_) { /* the SOS itself is sent; a clip that cannot be sent is dropped */ }
          }
          if (!clips.some((c) => c.camera === "front")) photo();
        }).catch(() => photo());
      } else if (recRef.current) { try { recRef.current.cancel(); } catch (_) {} recRef.current = null; }
    } catch (_) {
      if (recRef.current) { try { recRef.current.cancel(); } catch (_e) {} recRef.current = null; }   // no SOS went out: keep nothing
    }
    setPhase("sent");
    setTimeout(() => setPhase("idle"), 6000);
  };

  if (phase === "idle") return null;
  if (typeof document === "undefined") return null;

  const node = (
    <div data-testid="crash-overlay" style={{ position: "fixed", inset: 0, zIndex: 9500, background: "rgba(120,10,20,.92)", color: "#fff", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", padding: 24 }}>
      {phase === "countdown" && (
        <>
          <AlertTriangle size={54} />
          <h1 style={{ fontSize: 28, margin: "16px 0 6px" }}>Possible crash detected</h1>
          <p style={{ fontSize: 15, opacity: .9, maxWidth: 340 }}>Sending an SOS with your location to your family in</p>
          <div style={{ fontSize: 68, fontWeight: 800, margin: "10px 0 6px", lineHeight: 1 }} data-testid="crash-countdown">{left}</div>
          <p style={{ fontSize: 14, opacity: .85, marginBottom: 14 }}>Tap "I'm OK" if you're safe.</p>
          {recStep && (
            <p role="status" data-testid="crash-recording" style={{ fontSize: 13.5, margin: "0 0 20px", maxWidth: 340, display: "flex", gap: 8, alignItems: "flex-start", justifyContent: "center", textAlign: "left", lineHeight: 1.45 }}>
              {recStep.state === "recording"
                ? <span aria-hidden="true" style={{ width: 11, height: 11, borderRadius: "50%", background: "#fff", flex: "0 0 auto", marginTop: 4, animation: "nkpulse 1.2s infinite" }} />
                : <Video size={16} style={{ flex: "0 0 auto", marginTop: 2 }} />}
              <span><b>{recordingLine(recStep)}</b><br /><span style={{ opacity: .85 }}>It is sent with the SOS to your family and Nek Sathi. "I'm OK" deletes it.</span></span>
            </p>
          )}
          <button onClick={cancel} data-testid="crash-cancel" style={{ width: "100%", maxWidth: 340, padding: "16px", borderRadius: 14, border: "none", cursor: "pointer", background: "#fff", color: "#b3122f", fontWeight: 800, fontSize: 17, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, marginBottom: 12 }}>
            <ShieldCheck size={20} /> I'm OK — cancel
          </button>
          <button onClick={() => { clearInterval(tickRef.current); sendSos(); }} data-testid="crash-send-now" style={{ width: "100%", maxWidth: 340, padding: "14px", borderRadius: 14, border: "1px solid rgba(255,255,255,.5)", cursor: "pointer", background: "transparent", color: "#fff", fontWeight: 700, fontSize: 15, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
            <Siren size={18} /> Send SOS now
          </button>
        </>
      )}
      {phase === "sending" && (<><Loader2 size={46} className="spin" /><h1 style={{ fontSize: 24, marginTop: 16 }}>Sending SOS…</h1></>)}
      {phase === "sent" && (<><CheckCircle2 size={54} /><h1 style={{ fontSize: 26, margin: "16px 0 6px" }}>SOS sent</h1><p style={{ opacity: .9 }}>Your family has been alerted with your location.</p></>)}
    </div>
  );
  return createPortal(node, document.body);
}
