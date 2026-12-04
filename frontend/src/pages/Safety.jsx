import { useEffect, useRef, useState } from "react";
import api, { PUBLIC_WEB } from "@/lib/api";
import { torch, flashWithSos, setFlashWithSos } from "@/lib/torch";
import SafeTimerCard from "@/components/SafeTimerCard";
import FakeCallCard from "@/components/FakeCallCard";
import DrivingWeekCard from "@/components/DrivingWeekCard";
import { ShieldAlert, Plus, Trash2, Pencil, X, Phone, Siren, Volume2, VolumeX, Users, MapPin, Star, Loader2, CheckCircle2, Ambulance, Flame, Shield, Baby, VenetianMask, Landmark, Train, ShieldQuestion, RadioTower, Copy, Share2, Square, Building2, Navigation, Smartphone, ChevronRight, Camera, Mic, Play, Radar, Flashlight, Hospital, Timer, PhoneIncoming } from "lucide-react";
import { loadLeaflet } from "@/lib/leaflet";
import { getPosition, captureFrontPhoto, captureSosPhoto, startSosTracking, stopSosTracking } from "@/lib/native";
import { Link } from "react-router-dom";
import SosActions from "@/components/SosActions";
import PhotoView from "@/components/PhotoView";
import { API } from "@/lib/api";
import { setCallAuth } from "@/lib/callsetup";
import { isNativeApp, volumeSosStatus, setVolumeSos, testVolumeSos, requestSosPermissions } from "@/lib/volumesos";
import SosDisplayCard from "@/components/SosDisplayCard";
import CrashDetectionCard from "@/components/CrashDetectionCard";
import ServiceGate, { ServiceOffer } from "@/components/ServiceGate";
import { useServices } from "@/lib/services";
import { cacheGet, cacheSet } from "@/lib/cache";
import { useT } from "@/lib/i18n";
import Fold, { useFoldActive } from "@/components/Fold";
import SosMedia from "@/components/SosMedia";

// App-only card: opt-in "SOS by volume button". Volume-up x3 within 5s on the
// lock screen (or app closed) sends an SOS with location to the chosen family
// members. Sender's phone: a short vibration only. This card switches it on/off,
// shows what's missing, and can fire a test SOS.
function VolumeSosCard({ recipientCount, onSent }) {
  const { t } = useT();
  const svc = useServices();
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const refresh = async () => setSt(await volumeSosStatus());
  useEffect(() => {
    try { setCallAuth(API, localStorage.getItem("nk_token")); } catch (_) {}
    refresh();
    const onVis = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  if (!st || !st.supported) return null;
  // Part of "SOS plus". Someone who already has it switched on can still switch it off.
  if (!svc.has("sos_plus") && !st.enabled) return <div style={{ marginTop: 18 }}><ServiceOffer service="sos_plus" compact /></div>;
  const toggle = async () => { setBusy("toggle"); setSt(await setVolumeSos(!st.enabled)); setBusy(""); };
  const test = async () => {
    setBusy("test"); setMsg(t("sf.vs.testSending"));
    await testVolumeSos();
    setTimeout(async () => { await refresh(); setBusy(""); setMsg(t("sf.vs.testSent")); onSent && onSent(); }, 6000);
  };
  const alive = st.enabled && st.running;
  return (
    <div className="glass" style={{ padding: 18, borderRadius: 18, marginTop: 18, borderColor: alive ? "rgba(52,211,153,.4)" : "rgba(255,255,255,.08)" }} data-testid="volume-sos-card">
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <Volume2 size={22} style={{ color: alive ? "#34d399" : undefined }} className={alive ? "" : "neon"} />
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>{t("sf.vs.title")} {alive ? <span style={{ color: "#34d399", fontSize: 12.5, marginLeft: 6 }}>● {t("sf.vs.active")}</span> : <span className="muted" style={{ fontSize: 12.5, marginLeft: 6 }}>{t("common.off")}</span>}</div>
          <div className="muted" style={{ fontSize: 12.5 }}>{t("sf.vs.desc1")} <b>{t("sf.vs.descBold")}</b> {t("sf.vs.desc2")}</div>
        </div>
        <button className={`btn btn-sm ${st.enabled ? "btn-ghost" : "btn-primary"}`} onClick={toggle} disabled={!!busy} data-testid="volume-sos-toggle">{busy === "toggle" ? <Loader2 className="spin" size={14} /> : st.enabled ? t("sf.vs.turnOff") : t("sf.vs.turnOn")}</button>
      </div>
      {st.enabled && (
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap", alignItems: "center" }}>
          <button className="btn btn-ghost btn-sm" onClick={test} disabled={!!busy || !st.auth || recipientCount === 0} data-testid="volume-sos-test">{busy === "test" ? <Loader2 className="spin" size={14} /> : <Siren size={14} />} {t("sf.vs.sendTest")}</button>
          {!st.auth && <span className="muted" style={{ fontSize: 12 }}>{t("sf.vs.signInAgain")}</span>}
          {st.auth && recipientCount === 0 && <span className="muted" style={{ fontSize: 12 }}>{t("sf.vs.pickRecipients")}</span>}
          {st.pending && <span className="muted" style={{ fontSize: 12 }}>{t("sf.vs.pending")}</span>}
          {msg && <span className="muted" style={{ fontSize: 12 }} data-testid="volume-sos-msg">{msg}</span>}
        </div>
      )}
      {st.enabled && st.camera === false && (
        <div style={{ marginTop: 10, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} data-testid="volume-sos-camera-warn">
          <span className="muted" style={{ fontSize: 12 }}>{t("sf.vs.camWarn")}</span>
          <button className="btn btn-ghost btn-sm" onClick={async () => { await requestSosPermissions(); setTimeout(refresh, 1200); }}>{t("sf.vs.grantCam")}</button>
        </div>
      )}
      {st.enabled && (
        <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>
          {t("sf.vs.trayNote")}
        </div>
      )}
    </div>
  );
}

const HELPLINES = [
  { num: "112", label: "All-in-one Emergency", icon: <ShieldAlert size={18} />, tone: "#ff3b5c" },
  { num: "100", label: "Police", icon: <Shield size={18} />, tone: "#e92546" },
  { num: "101", label: "Fire Brigade", icon: <Flame size={18} />, tone: "#f5a524" },
  { num: "102", label: "Ambulance", icon: <Ambulance size={18} />, tone: "#34d399" },
  { num: "108", label: "Emergency / Disaster", icon: <Ambulance size={18} />, tone: "#34d399" },
  { num: "1091", label: "Women Helpline", icon: <VenetianMask size={18} />, tone: "#ff6b81" },
  { num: "1098", label: "Child Helpline", icon: <Baby size={18} />, tone: "#ff4d67" },
  { num: "1930", label: "Cyber Crime", icon: <ShieldQuestion size={18} />, tone: "#f472b6" },
  { num: "1073", label: "Road Accident", icon: <ShieldAlert size={18} />, tone: "#fb7185" },
  { num: "14567", label: "Senior Citizen", icon: <Landmark size={18} />, tone: "#a3e635" },
  { num: "139", label: "Railway Enquiry", icon: <Train size={18} />, tone: "#e92546" },
];

function useSiren() {
  const ctxRef = useRef(null);
  const nodesRef = useRef(null);
  const [on, setOn] = useState(false);

  const stop = () => {
    if (nodesRef.current) {
      try { nodesRef.current.osc1.stop(); nodesRef.current.osc2.stop(); } catch (_) {}
      nodesRef.current = null;
    }
    setOn(false);
  };
  const start = () => {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!ctxRef.current) ctxRef.current = new AC();
    const ctx = ctxRef.current;
    ctx.resume();
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    gain.gain.exponentialRampToValueAtTime(0.6, ctx.currentTime + 0.05);
    gain.connect(ctx.destination);
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = "sawtooth"; osc2.type = "square";
    // Wailing sweep 600<->1400 Hz
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 2; lfoGain.gain.value = 400;
    lfo.connect(lfoGain); lfoGain.connect(osc1.frequency); lfoGain.connect(osc2.frequency);
    osc1.frequency.value = 1000; osc2.frequency.value = 700;
    osc1.connect(gain); osc2.connect(gain);
    osc1.start(); osc2.start(); lfo.start();
    nodesRef.current = { osc1, osc2, lfo, gain };
    setOn(true);
  };
  useEffect(() => () => stop(), []);
  return { on, toggle: () => (on ? stop() : start()) };
}

function Sos({ recipientCount, inFamily, onSent }) {
  const { t } = useT();
  const [phase, setPhase] = useState("idle");   // idle | capturing | sending | nophoto | done
  const [prog, setProg] = useState(0);          // ring fill 0..1
  const [gotLoc, setGotLoc] = useState(false);
  const [gotPhoto, setGotPhoto] = useState(false);
  const [noPhoto, setNoPhoto] = useState("");   // why the photo could not be taken
  const [result, setResult] = useState(null);
  const [acked, setAcked] = useState(false);
  const cancelRef = useRef(false);
  const rafRef = useRef(null);
  const coordsRef = useRef({});

  // The SOS goes out WITH the front-camera photo, in one request, so the family
  // sees the photo in the alert at once. The ring fills while the photo and the
  // location are taken; it sends the moment the photo is ready (location is
  // waited for up to CAP_MS). Without a proper photo (camera blocked, only black
  // frames) the SOS is NOT sent by itself: the person sees why, with
  // "Try again" and "Send SOS without photo".
  const CAP_MS = 8000;
  const stopRing = () => { if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; } };

  const send = async (photo) => {
    stopRing(); setProg(1); setPhase("sending");
    try {
      const body = { ...coordsRef.current };
      if (photo) body.photo_base64 = photo;
      const r = await api.post("/me/sos", body);
      const ev = r.data;
      if (flashWithSos()) torch("sos");          // people nearby can see where help is needed
      setResult({ ...ev, _photo: photo || null }); onSent && onSent();
      startSosTracking((p) => api.post("/me/location", p));
      if (!photo && isNativeApp()) {
        // Sent without a photo: the phone's own camera may still add one (unlocked screen only).
        captureSosPhoto(ev.id, "user").then((wp) => {
          if (wp) api.post(`/me/sos-events/${ev.id}/photo`, { photo_base64: wp })
            .then(() => setResult((x) => (x && x.id === ev.id ? { ...x, _photo: wp } : x))).catch(() => {});
        }).catch(() => {});
      }
      setPhase("done");
    } catch (e) {
      setResult({ error: e?.response?.data?.detail || t("sf.sosErr") });
      setPhase("idle");
    } finally { setProg(0); }
  };

  const start = async () => {
    if (phase !== "idle" && phase !== "nophoto") return;
    if (!inFamily) { setResult({ error: t("sf.needFamily") }); return; }
    if (recipientCount === 0) { setResult({ error: t("sf.needRecipients") }); return; }
    cancelRef.current = false;
    setResult(null); setAcked(false); setGotLoc(false); setGotPhoto(false); setNoPhoto("");
    setPhase("capturing"); setProg(0);
    try { navigator.vibrate && navigator.vibrate(40); } catch (_) {}

    // Clockwise ring fills over the capture window.
    const t0 = performance.now();
    const tick = (now) => {
      setProg(Math.min((now - t0) / CAP_MS, 1));
      if (!cancelRef.current && (now - t0) < CAP_MS) rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);

    // Location and photo in parallel.
    coordsRef.current = {};
    const locP = getPosition({ timeout: CAP_MS, enableHighAccuracy: true })
      .then((p) => { coordsRef.current = { latitude: p.latitude, longitude: p.longitude }; setGotLoc(true); })
      .catch(() => {});
    const shot = await captureFrontPhoto({ timeoutMs: CAP_MS });
    if (cancelRef.current) return;
    if (!shot.photo) {
      // No proper photo: do not send by itself. Location keeps coming in meanwhile.
      stopRing(); setProg(0); setNoPhoto(shot.reason || "timeout"); setPhase("nophoto");
      return;
    }
    setGotPhoto(true);
    // Photo ready: wait for the location only for what is left of the window.
    const left = Math.max(0, CAP_MS - (performance.now() - t0));
    await Promise.race([locP, new Promise((r) => setTimeout(r, left))]);
    if (cancelRef.current) return;
    await send(shot.photo);
  };

  const cancelCapture = () => { cancelRef.current = true; stopRing(); setPhase("idle"); setProg(0); setNoPhoto(""); };
  const ackSafe = async () => { try { await api.post(`/me/sos-events/${result.id}/ack`); setAcked(true); stopSosTracking(); } catch (_) {} };
  useEffect(() => () => { stopRing(); stopSosTracking(); }, []);

  const capturing = phase === "capturing" || phase === "sending";
  const RING = 2 * Math.PI * 92; // r = 92

  return (
    <div className="glass" style={{ padding: 28, borderRadius: 20, textAlign: "center", position: "relative", overflow: "hidden" }} data-testid="sos-panel">
      <div style={{ position: "absolute", inset: 0, background: "radial-gradient(circle at 50% 0%, rgba(255,59,92,.22), transparent 60%)", pointerEvents: "none" }} />
      <p className="muted" style={{ marginTop: 0, fontSize: 13, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase" }}>{t("sf.sosTitle")}</p>
      <p className="muted" style={{ marginTop: 4, fontSize: 14 }}>{t("sf.sosSub")}</p>

      <div style={{ position: "relative", width: 196, height: 196, margin: "18px auto 8px" }}>
        {capturing && (
          <svg width="196" height="196" viewBox="0 0 196 196" style={{ position: "absolute", inset: 0, transform: "rotate(-90deg)" }} aria-hidden="true">
            <circle cx="98" cy="98" r="92" fill="none" stroke="rgba(255,255,255,.14)" strokeWidth="8" />
            <circle cx="98" cy="98" r="92" fill="none" stroke={phase === "sending" ? "#34d399" : "#fff"} strokeWidth="8" strokeLinecap="round"
              strokeDasharray={RING} strokeDashoffset={RING * (1 - prog)} style={{ transition: "stroke .3s" }} />
          </svg>
        )}
        <button
          data-testid="sos-trigger-btn"
          onClick={start}
          disabled={capturing}
          style={{
            position: "absolute", inset: 14, borderRadius: "50%", border: "none", cursor: capturing ? "default" : "pointer",
            display: "grid", placeItems: "center", color: "#fff", fontWeight: 900, fontSize: 26, letterSpacing: 2,
            background: "radial-gradient(circle at 30% 30%, #ff5a75, #e11d48)",
            boxShadow: "0 0 0 10px rgba(255,59,92,.12), 0 20px 50px -10px rgba(255,59,92,.7)",
            animation: capturing ? "none" : "sosPulse 1.8s ease-in-out infinite",
          }}>
          {phase === "sending" ? <Loader2 className="spin" size={40} />
            : capturing ? (<div data-testid="sos-capturing" style={{ textAlign: "center" }}><Camera size={34} /><div style={{ fontSize: 12, opacity: .9, marginTop: 4 }}>{t("sf.sosCapturing")}</div></div>)
            : (<><ShieldAlert size={44} /><span style={{ marginTop: 6, fontSize: 22 }}>SOS</span></>)}
        </button>
      </div>

      {capturing ? (
        <>
          <div style={{ display: "flex", gap: 16, justifyContent: "center", fontSize: 12.5, marginTop: 4 }} data-testid="sos-capture-status">
            <span style={{ color: gotLoc ? "#34d399" : "var(--muted)", fontWeight: 600 }}>{gotLoc ? "✓" : "…"} {t("sf.sosLoc")}</span>
            <span style={{ color: gotPhoto ? "#34d399" : "var(--muted)", fontWeight: 600 }}>{gotPhoto ? "✓" : "…"} {t("sf.sosPhoto")}</span>
          </div>
          <button className="btn btn-ghost" data-testid="sos-cancel-btn" onClick={cancelCapture} style={{ margin: "12px auto 0" }}>{t("common.cancel")}</button>
        </>
      ) : phase === "nophoto" ? (
        <div className="glass" data-testid="sos-nophoto" role="alert" style={{ marginTop: 14, padding: 14, borderRadius: 14, borderColor: "rgba(255,59,92,.45)", textAlign: "left" }}>
          <div style={{ fontWeight: 800, color: "#ff5a74", display: "flex", alignItems: "center", gap: 8 }}><Camera size={17} /> {t("sf.noPhotoTitle")}</div>
          <p className="muted" style={{ fontSize: 13, margin: "6px 0 12px", lineHeight: 1.5 }} data-testid="sos-nophoto-reason">{t(`sf.noPhoto.${noPhoto}`)}</p>
          <div style={{ display: "grid", gap: 8 }}>
            <button className="btn btn-primary btn-block" onClick={start} data-testid="sos-photo-retry"><Camera size={16} /> {t("sf.photoRetry")}</button>
            <button className="btn btn-ghost btn-block" onClick={() => send(null)} data-testid="sos-send-without-photo" style={{ color: "#ff5a74" }}><ShieldAlert size={16} /> {t("sf.sendWithoutPhoto")}</button>
            <button className="btn btn-ghost btn-block btn-sm" onClick={cancelCapture} data-testid="sos-nophoto-cancel">{t("common.cancel")}</button>
          </div>
        </div>
      ) : phase === "idle" && (
        <>
          <p className="muted" data-testid="sos-photo-note" style={{ fontSize: 12.5, marginTop: 10, display: "flex", alignItems: "flex-start", justifyContent: "center", gap: 6, maxWidth: 330, marginLeft: "auto", marginRight: "auto", textAlign: "left" }}>
            <Camera size={14} style={{ flexShrink: 0, marginTop: 1 }} /> <span>{t("sf.photoNote", { side: t("sf.frontLower") })}</span>
          </p>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>{t("sf.countdownNote")}</p>
        </>
      )}

      {result && !result.error && (
        <div data-testid="sos-result" className="glass" style={{ marginTop: 16, padding: "12px 14px", borderRadius: 12, borderColor: "rgba(52,211,153,.4)", color: "#34d399", fontWeight: 700 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "center" }}><CheckCircle2 size={18} /> {t("sf.sosSentTo", { n: result.notified })}{(result.channels || []).length ? ` · ${result.channels.map((c) => t(`sf.ch.${c}`)).join(", ")}` : ""}</div>
          {result._photo && <div style={{ marginTop: 10, maxWidth: 260, marginLeft: "auto", marginRight: "auto" }}><PhotoView src={result._photo} alt={t("sf.sosPhoto")} testid="sos-result-photo" maxHeight={320} /></div>}
          {/* The person in trouble can call for help themselves, too. */}
          <div style={{ marginTop: 12 }}><SosActions sos={result} compact testPrefix="sos-own" /></div>
          <div style={{ marginTop: 12, fontWeight: 500, color: "var(--text)", fontSize: 12.5 }}>
            {acked ? (
              <span style={{ color: "#34d399", display: "inline-flex", alignItems: "center", gap: 6 }} data-testid="sos-acked"><CheckCircle2 size={14} /> {t("sf.markedSafe")}</span>
            ) : (
              <>
                <p className="muted" style={{ margin: "0 0 8px" }}>{t("sf.escalateNote", { n: 3 })}</p>
                <button className="btn btn-ghost btn-sm" onClick={ackSafe} data-testid="sos-ack-btn"><CheckCircle2 size={14} /> {t("sf.imSafe")}</button>
              </>
            )}
          </div>
        </div>
      )}
      {result?.error && (
        <div data-testid="sos-error" style={{ marginTop: 16, color: "#ff7591", fontWeight: 700, fontSize: 14 }}>{result.error}</div>
      )}
    </div>
  );
}

function LiveShare() {
  const { t } = useT();
  const [shares, setShares] = useState([]);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const watchRef = useRef(null);
  const postTimer = useRef(null);
  const lastPos = useRef(null);

  const active = shares[0];
  const url = active ? `${PUBLIC_WEB}/live/${active.token}` : "";

  const load = async () => {
    try { setShares((await api.get("/me/live-shares")).data); } catch (_) {}
  };
  useEffect(() => { load(); }, []);

  const pushLoop = () => {
    const send = async () => {
      if (!lastPos.current) return;
      try { await api.post("/me/location", lastPos.current); } catch (_) {}
    };
    watchRef.current = navigator.geolocation.watchPosition(
      (pos) => { lastPos.current = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy }; send(); },
      () => {}, { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
    postTimer.current = setInterval(send, 8000);
  };
  const stopLoop = () => {
    if (watchRef.current != null) { navigator.geolocation.clearWatch(watchRef.current); watchRef.current = null; }
    if (postTimer.current) { clearInterval(postTimer.current); postTimer.current = null; }
  };
  useEffect(() => () => stopLoop(), []);
  useEffect(() => { if (active && watchRef.current == null) pushLoop(); if (!active) stopLoop(); /* eslint-disable-next-line */ }, [active]);

  const start = async () => {
    setBusy(true);
    try { await api.post("/me/live-share", { duration_min: 60 }); await load(); } finally { setBusy(false); }
  };
  const stop = async () => {
    if (!active) return;
    setBusy(true);
    try { await api.post(`/me/live-share/${active.id}/stop`); stopLoop(); await load(); } finally { setBusy(false); }
  };
  useFoldActive(!!active);                 // its row on the Safety page shows "On" and opens while sharing
  const copy = () => { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  const shareWa = () => window.open(`https://wa.me/?text=${encodeURIComponent(t("sf.ls.waText", { url }))}`, "_blank");

  return (
    <div className="glass" style={{ padding: 22, borderRadius: 18, marginTop: 18 }} data-testid="live-share-panel">
      <div className="fold-head" style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <RadioTower size={20} className="neon" />
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>{t("sf.ls.title")}</h2>
          <p className="muted" style={{ margin: "2px 0 0", fontSize: 12.5 }}>{t("sf.ls.sub")}</p>
        </div>
      </div>

      {!active ? (
        <button className="btn btn-primary" onClick={start} disabled={busy} data-testid="live-share-start-btn">
          {busy ? <Loader2 className="spin" size={16} /> : <><RadioTower size={16} /> {t("sf.ls.start")}</>}
        </button>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="glass" style={{ padding: "12px 14px", borderRadius: 12, display: "flex", alignItems: "center", gap: 10 }} data-testid="live-share-active">
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#34d399", boxShadow: "0 0 0 4px rgba(52,211,153,.25)", flexShrink: 0 }} />
            <span style={{ fontWeight: 700 }}>{t("sf.ls.active")}</span>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input className="input" readOnly value={url} data-testid="live-share-url" style={{ flex: "1 1 240px", minWidth: 0 }} />
            <button className="btn btn-ghost" onClick={copy} data-testid="live-share-copy-btn">{copied ? <><CheckCircle2 size={16} /> {t("common.copied")}</> : <><Copy size={16} /> {t("common.copy")}</>}</button>
            <button className="btn btn-ghost" onClick={shareWa} data-testid="live-share-wa-btn"><Share2 size={16} /> WhatsApp</button>
            <button className="btn btn-danger" onClick={stop} disabled={busy} data-testid="live-share-stop-btn">{busy ? <Loader2 className="spin" size={16} /> : <><Square size={15} /> {t("sf.ls.stop")}</>}</button>
          </div>
          <p className="muted" style={{ fontSize: 12, margin: 0 }}>{t("sf.ls.note")}</p>
        </div>
      )}
    </div>
  );
}

// Police stations or hospitals around the person: a map and the nearest ones in a list.
const PLACES = {
  police: { api: "/safety/nearby-police", Icon: Building2, title: "sf.np.title", sub: "sf.np.sub", denied: "sf.np.denied", err: "sf.np.err", empty: "sf.np.empty", gmaps: "police+station+near+me" },
  hospital: { api: "/safety/nearby-hospitals", Icon: Hospital, title: "sf.nh.title", sub: "sf.nh.sub", denied: "sf.nh.denied", err: "sf.nh.err", empty: "sf.nh.empty", gmaps: "hospital+near+me" },
};

function NearbyPlaces({ kind = "police" }) {
  const P = PLACES[kind];
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [stations, setStations] = useState(null);
  const [err, setErr] = useState("");
  const [here, setHere] = useState(null);        // {lat, lng} of the last search
  const mapEl = useRef(null);
  const mapObj = useRef(null);

  const find = async () => {
    setErr(""); setBusy(true); setStations(null);
    try {
      const pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 8000, enableHighAccuracy: true }));
      const { latitude, longitude } = pos.coords;
      const r = await api.get(`${P.api}?lat=${latitude}&lng=${longitude}&radius=8000`);
      setHere({ lat: latitude, lng: longitude });
      setStations(r.data.stations);
    } catch (e) {
      setErr(e?.code === 1 ? t(P.denied) : (e?.response?.data?.detail || t(P.err)));
    } finally { setBusy(false); }
  };

  // The map is drawn here, after React has put its box on the page. It used to be
  // drawn straight from find(): when the map code was already in memory (a second
  // press, or another map opened earlier in the app) that ran before the box was
  // there, so the box stayed empty while the list below it filled.
  useEffect(() => {
    if (!stations || !here) return undefined;
    let gone = false;
    loadLeaflet().then((L) => {
      if (gone || !mapEl.current) return;
      const map = L.map(mapEl.current, { zoomControl: true }).setView([here.lat, here.lng], 13);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap", maxZoom: 19 }).addTo(map);
      L.circleMarker([here.lat, here.lng], { radius: 8, color: "#e92546", fillColor: "#b3122f", fillOpacity: 1, weight: 3 }).addTo(map).bindPopup(t("sf.np.youHere"));
      stations.forEach((s) => {
        // names come from the public map data: shown as plain text, never as HTML
        const tip = document.createElement("div");
        const name = document.createElement("b");
        name.textContent = s.name;
        tip.append(name, document.createElement("br"), t("sf.np.kmAway", { km: s.distance_km }));
        L.marker([s.latitude, s.longitude]).addTo(map).bindPopup(tip);
      });
      mapObj.current = map;
      // the box may still be settling into the page; measure it once more
      setTimeout(() => { if (!gone) map.invalidateSize(); }, 150);
    });
    return () => { gone = true; if (mapObj.current) { mapObj.current.remove(); mapObj.current = null; } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stations, here]);

  return (
    <div className="glass" style={{ padding: 22, borderRadius: 18, marginTop: 18 }} data-testid={`${kind}-panel`}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
        <div className="fold-head" style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <P.Icon size={20} className="neon" />
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>{t(P.title)}</h2>
            <p className="muted" style={{ margin: "2px 0 0", fontSize: 12.5 }}>{t(P.sub)}</p>
          </div>
        </div>
        <button className="btn btn-primary btn-sm" onClick={find} disabled={busy} data-testid={`${kind}-find-btn`}>
          {busy ? <Loader2 className="spin" size={16} /> : <><Navigation size={16} /> {t("sf.np.find")}</>}
        </button>
      </div>
      {err && <div style={{ color: "#ff7591", fontSize: 13, marginBottom: 10, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }} data-testid={`${kind}-error`}>{err}<button className="btn btn-ghost btn-sm" onClick={find} disabled={busy} data-testid={`${kind}-retry-btn`}>{t("common.retry")}</button>
        {/* our list could not be made: Google Maps can still show the places around the person */}
        <a className="btn btn-ghost btn-sm" href={`https://www.google.com/maps/search/?api=1&query=${P.gmaps}`} target="_blank" rel="noreferrer" data-testid={`${kind}-gmaps`}><Navigation size={14} /> {t("sf.np.gmaps")}</a></div>}
      {stations && (
        <>
          <div ref={mapEl} data-testid={`${kind}-map`} style={{ height: 300, borderRadius: 12, overflow: "hidden", border: "1px solid var(--panel-brd)", marginBottom: 12 }} />
          {stations.length === 0 ? (
            <p className="muted" data-testid={`${kind}-empty`}>{t(P.empty)}</p>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {stations.slice(0, 8).map((s) => (
                <div key={s.id} data-testid={`${kind}-row`} className="glass" style={{ padding: "10px 14px", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{s.name}</div>
                    <div className="muted" style={{ fontSize: 12.5 }}>{t("sf.np.kmAway", { km: s.distance_km })}{s.address ? ` · ${s.address}` : ""}</div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                    {s.phone && <a className="btn btn-ghost btn-sm" href={`tel:${s.phone}`} aria-label={`Call ${s.name}`}><Phone size={14} /></a>}
                    <a className="btn btn-ghost btn-sm" href={`https://maps.google.com/?q=${s.latitude},${s.longitude}`} target="_blank" rel="noreferrer" aria-label={`Directions to ${s.name}`}><Navigation size={14} /></a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function AudioRecorder() {
  const { t } = useT();
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const recRef = useRef(null);
  const chunks = useRef([]);
  const startTs = useRef(0);
  const tick = useRef(null);
  const audioRef = useRef(null);

  const load = async () => { try { setItems((await api.get("/me/audio-evidence")).data); } catch (_) {} };
  useEffect(() => { load(); return () => { if (tick.current) clearInterval(tick.current); }; }, []);

  const start = async () => {
    setErr("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunks.current = [];
      mr.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      mr.onstop = async () => {
        stream.getTracks().forEach((trk) => trk.stop());
        const blob = new Blob(chunks.current, { type: "audio/webm" });
        const dur = Date.now() - startTs.current;
        const reader = new FileReader();
        reader.onloadend = async () => {
          setBusy(true);
          try { await api.post("/me/audio-evidence", { audio_base64: reader.result, duration_ms: dur, mime: "audio/webm" }); await load(); }
          catch (e) { setErr(e?.response?.data?.detail || t("sf.au.saveErr")); }
          finally { setBusy(false); }
        };
        reader.readAsDataURL(blob);
      };
      mr.start(); recRef.current = mr; startTs.current = Date.now(); setElapsed(0); setRecording(true);
      tick.current = setInterval(() => setElapsed(Math.floor((Date.now() - startTs.current) / 1000)), 500);
    } catch (_) { setErr(t("sf.au.micDenied")); }
  };
  const stop = () => { if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop(); if (tick.current) clearInterval(tick.current); setRecording(false); };
  const playRec = async (id) => {
    const r = await api.get(`/me/audio-evidence/${id}/play`);
    if (audioRef.current) { audioRef.current.src = r.data.audio_base64; audioRef.current.play(); }
  };
  const remove = async (id) => { if (!window.confirm(t("sf.au.delConfirm"))) return; await api.delete(`/me/audio-evidence/${id}`); load(); };
  useFoldActive(recording);

  return (
    <div className="glass" style={{ padding: 22, borderRadius: 18, marginTop: 18 }} data-testid="audio-panel">
      <div className="fold-head" style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <Mic size={20} className="neon" />
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>{t("sf.au.title")}</h2>
          <p className="muted" style={{ margin: "2px 0 0", fontSize: 12.5 }}>{t("sf.au.sub")}</p>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        {!recording ? (
          <button className="btn btn-primary" onClick={start} disabled={busy} data-testid="audio-start-btn">{busy ? <Loader2 className="spin" size={16} /> : <><Mic size={16} /> {t("sf.au.start")}</>}</button>
        ) : (
          <button className="btn btn-danger" onClick={stop} data-testid="audio-stop-btn"><Square size={15} /> {t("sf.au.stop", { n: elapsed })}</button>
        )}
        {recording && <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#ff3b5c", fontWeight: 700 }}><span style={{ width: 10, height: 10, borderRadius: "50%", background: "#ff3b5c", animation: "sosPulse 1s infinite" }} /> {t("sf.au.recording")}</span>}
      </div>
      {err && <div style={{ color: "#ff7591", fontSize: 13, marginTop: 10 }} data-testid="audio-error">{err}</div>}
      <audio ref={audioRef} style={{ display: "none" }} />
      {items.length > 0 && (
        <div style={{ display: "grid", gap: 8, marginTop: 14 }}>
          {items.map((a) => (
            <div key={a.id} data-testid={`audio-row-${a.id}`} className="glass" style={{ padding: "10px 14px", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <span style={{ fontSize: 13.5 }}>{t("sf.au.recordingLabel")} · {a.duration_ms ? `${Math.round(a.duration_ms / 1000)}s` : "—"} · {new Date(a.created_at).toLocaleString()}</span>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="btn btn-ghost btn-sm" onClick={() => playRec(a.id)} data-testid={`audio-play-${a.id}`}><Play size={14} /></button>
                <button className="btn btn-ghost btn-sm" onClick={() => remove(a.id)} data-testid={`audio-delete-${a.id}`}><Trash2 size={14} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Who in the family circle gets this user's SOS. SOS is sent ONLY to the ticked
// members; if none are ticked, the SOS button won't fire. Lives on the Safety
// page so the panic button and its recipients sit together.
function SosRecipients({ data, onChange }) {
  const { t } = useT();
  const [sel, setSel] = useState(() => new Set((data.items || []).filter((m) => m.selected).map((m) => m.user_id)));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setSel(new Set((data.items || []).filter((m) => m.selected).map((m) => m.user_id))); }, [data]);
  if (!data.in_family) {
    return (
      <div className="glass" style={{ padding: 18, borderRadius: 18, marginTop: 18, border: "1px solid rgba(245,165,36,.4)" }} data-testid="sos-recipients-panel">
        <h2 style={{ margin: "0 0 6px", fontSize: 18, display: "flex", alignItems: "center", gap: 8 }}><ShieldAlert size={17} style={{ color: "#f5a524" }} /> {t("sf.sr.title")}</h2>
        <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>{t("sf.sr.needFamily1")} <b>{t("sf.sr.familyCircle")}</b> {t("sf.sr.needFamily2")}</p>
      </div>
    );
  }
  const toggle = (id) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setSel(n); setSaved(false); };
  const save = async () => {
    setBusy(true);
    try { await api.put("/me/sos-recipients", { user_ids: [...sel] }); setSaved(true); onChange && onChange(); }
    finally { setBusy(false); }
  };
  return (
    <div className="glass" style={{ padding: 18, borderRadius: 18, marginTop: 18, border: sel.size ? "1px solid rgba(52,211,153,.35)" : "1px solid rgba(255,59,92,.45)" }} data-testid="sos-recipients-panel">
      <h2 className="fold-head" style={{ margin: "0 0 4px", fontSize: 18, display: "flex", alignItems: "center", gap: 8 }}><ShieldAlert size={17} style={{ color: "#ff3b5c" }} /> {t("sf.sr.title")}</h2>
      <p className="muted" style={{ margin: "0 0 12px", fontSize: 13 }}>{t("sf.sr.tick")} {sel.size === 0 && <b style={{ color: "#ff7591" }}>{t("sf.sr.pickOne")}</b>}</p>
      <div style={{ display: "grid", gap: 8 }}>
        {(data.items || []).map((m) => (
          <label key={m.user_id} data-testid={`sos-rec-${m.user_id}`} onClick={() => toggle(m.user_id)} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 10, cursor: "pointer", background: sel.has(m.user_id) ? "rgba(52,211,153,.1)" : "rgba(255,255,255,.04)", border: `1px solid ${sel.has(m.user_id) ? "rgba(52,211,153,.4)" : "var(--panel-brd)"}` }}>
            <span style={{ width: 22, height: 22, borderRadius: 6, display: "grid", placeItems: "center", background: sel.has(m.user_id) ? "linear-gradient(100deg,#059669,#34d399)" : "transparent", border: sel.has(m.user_id) ? "none" : "1px solid var(--panel-brd)" }}>{sel.has(m.user_id) && <CheckCircle2 size={14} color="#fff" />}</span>
            <span style={{ flex: 1, fontWeight: 600 }}>{m.name}{m.is_guardian ? " 👑" : ""}</span>
            <span className="muted" style={{ fontSize: 12 }}>{m.relation || t("sf.sr.family")}</span>
          </label>
        ))}
      </div>
      <button className="btn btn-primary btn-sm" onClick={save} disabled={busy} data-testid="sos-rec-save" style={{ marginTop: 12 }}>
        {busy ? <Loader2 className="spin" size={14} /> : <CheckCircle2 size={14} />} {saved ? t("common.saved") : t("sf.sr.save")}
      </button>
    </div>
  );
}

export default function Safety() {
  const { t } = useT();
  // Stale-while-revalidate: show the last Safety data instantly on revisit
  // instead of a spinner + full refetch every time the tab is opened.
  const _cached = cacheGet("safety:v1");
  const [contacts, setContacts] = useState(_cached?.contacts ?? []);
  const [loading, setLoading] = useState(!_cached);
  const [show, setShow] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ name: "", phone: "", relation: "", is_primary: false });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(_cached?.history ?? []);
  const [sosRec, setSosRec] = useState(_cached?.sosRec ?? { in_family: false, items: [] });
  const siren = useSiren();

  const load = async () => {
    if (!cacheGet("safety:v1")) setLoading(true);
    try {
      const [c, h, sr] = await Promise.all([
        api.get("/me/emergency-contacts"),
        api.get("/me/sos-events"),
        api.get("/me/sos-recipients").catch(() => ({ data: { in_family: false, items: [] } })),
      ]);
      const srd = sr.data || { in_family: false, items: [] };
      setContacts(c.data); setHistory(h.data); setSosRec(srd);
      cacheSet("safety:v1", { contacts: c.data, history: h.data, sosRec: srd });
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  const recipientCount = (sosRec.items || []).filter((m) => m.selected).length;
  const openSos = history.filter((e) => !e.acknowledged).length;

  const openAdd = () => { setEditing(null); setForm({ name: "", phone: "", relation: "", is_primary: false }); setErr(""); setShow(true); };
  const openEdit = (c) => { setEditing(c.id); setForm({ name: c.name, phone: c.phone, relation: c.relation || "", is_primary: c.is_primary }); setErr(""); setShow(true); };

  const save = async (e) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      if (editing) await api.put(`/me/emergency-contacts/${editing}`, form);
      else await api.post("/me/emergency-contacts", form);
      setShow(false); load();
    } catch (e) { setErr(e?.response?.data?.detail || t("sf.contactSaveErr")); } finally { setBusy(false); }
  };
  const remove = async (id) => {
    if (!window.confirm(t("sf.removeContactConfirm"))) return;
    await api.delete(`/me/emergency-contacts/${id}`); load();
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="page" data-testid="safety-page" style={{ maxWidth: 1080, margin: "0 auto", padding: "28px 20px 80px" }}>
      <style>{`@keyframes sosPulse{0%,100%{box-shadow:0 0 0 10px rgba(255,59,92,.12),0 20px 50px -10px rgba(255,59,92,.7)}50%{box-shadow:0 0 0 22px rgba(255,59,92,0),0 20px 50px -10px rgba(255,59,92,.7)}}.spin{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}`}</style>

      <div style={{ marginBottom: 22 }}>
        <h1 style={{ margin: 0, fontSize: 30, fontWeight: 800 }}>{t("sf.center")}</h1>
        <p className="muted" style={{ marginTop: 6 }}>{t("sf.centerSub")}</p>
      </div>

      <Link to="/helplines" data-testid="safety-helplines-link" className="glass glass-hover" style={{ display: "flex", alignItems: "center", gap: 13, padding: "14px 16px", borderRadius: 16, marginBottom: 18, textDecoration: "none", color: "var(--text)", border: "1px solid var(--panel-brd)" }}>
        <span style={{ width: 44, height: 44, borderRadius: 12, flexShrink: 0, display: "grid", placeItems: "center", background: "rgba(255,59,92,.14)", color: "#ff3b5c", border: "1px solid rgba(255,59,92,.4)" }}><Phone size={20} /></span>
        <span style={{ flex: 1 }}><b style={{ fontSize: 15.5 }}>{t("sf.helplinesCard")}</b><div className="muted" style={{ fontSize: 13 }}>{t("sf.helplinesCardSub")}</div></span>
        <ChevronRight size={18} className="muted" />
      </Link>

      {isNativeApp() && <VolumeSosCard recipientCount={recipientCount} onSent={load} />}
      {isNativeApp() && <SosDisplayCard />}

      <div style={{ display: "grid", gridTemplateColumns: "1.1fr 1fr", gap: 18, alignItems: "start", marginTop: isNativeApp() ? 18 : 0 }} className="safety-grid">
        <Sos recipientCount={recipientCount} inFamily={sosRec.in_family} onSent={load} />

        {/* Siren */}
        <div className="glass" style={{ padding: 24, borderRadius: 20, textAlign: "center" }} data-testid="siren-panel">
          <p className="muted" style={{ marginTop: 0, fontSize: 13, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase" }}>{t("sf.sirenTitle")}</p>
          <p className="muted" style={{ marginTop: 4, fontSize: 14 }}>{t("sf.sirenSub")}</p>
          <button
            data-testid="siren-toggle-btn"
            onClick={siren.toggle}
            style={{
              width: 130, height: 130, borderRadius: "50%", border: "none", cursor: "pointer", margin: "18px auto 10px",
              display: "grid", placeItems: "center", color: "#fff",
              background: siren.on ? "radial-gradient(circle at 30% 30%,#f5a524,#e0770a)" : "radial-gradient(circle at 30% 30%,#b3122f,#8c0f24)",
              boxShadow: siren.on ? "0 0 0 10px rgba(245,165,36,.2)" : "0 14px 40px -10px rgba(233,37,70,.6)",
              animation: siren.on ? "sosPulse 0.7s ease-in-out infinite" : "none",
            }}>
            <Siren size={46} />
          </button>
          <div>
            <button className={`btn ${siren.on ? "btn-danger" : "btn-ghost"}`} onClick={siren.toggle} data-testid="siren-label-btn">
              {siren.on ? <><VolumeX size={16} /> {t("sf.stopSiren")}</> : <><Volume2 size={16} /> {t("sf.startSiren")}</>}
            </button>
          </div>
        </div>
      </div>

      {/* From here every part sits behind its own row and opens on a tap: the
          page was very long on a phone with all of them open. SOS and the siren
          above stay open, they must be one tap away. */}
      <Fold id="sf-flash" art="torch" icon={<Flashlight size={22} />} title={t("flash.title")} sub={t("flash.sub")}><FlashCard /></Fold>
      <Fold id="sf-timer" art="timer" icon={<Timer size={22} />} title={t("stm.title")} sub={t("stm.sub")}><SafeTimerCard /></Fold>
      <Fold id="sf-fake" art="ring" icon={<PhoneIncoming size={22} />} title={t("fake.title")} sub={t("fake.sub")}><FakeCallCard /></Fold>

      <div style={{ marginTop: 14 }}><CrashDetectionCard /></div>
      <DrivingWeekCard />

      {/* SOS recipients — who in the family circle receives this user's SOS.
          Nobody ticked means the SOS reaches nobody: then it is open, with a mark. */}
      {sosRec.in_family ? (
        <Fold id="sf-recipients" art="svc_family" icon={<ShieldAlert size={22} />} title={t("sf.sr.title")} sub={t("sf.sr.count", { n: recipientCount })} open={recipientCount === 0}
          badge={recipientCount === 0 ? <span className="pill pill-danger fold-pill" data-testid="fold-warn-sf-recipients">!</span> : null}>
          <SosRecipients data={sosRec} onChange={load} />
        </Fold>
      ) : <SosRecipients data={sosRec} onChange={load} />}

      {/* Live location sharing */}
      <Fold id="sf-live" art="live" icon={<RadioTower size={22} />} title={t("sf.ls.title")} sub={t("sf.ls.sub")}><LiveShare /></Fold>

      {/* Nearby police and hospitals */}
      <Fold id="sf-police" art="police" icon={<Building2 size={22} />} title={t("sf.np.title")} sub={t("sf.np.sub")}><NearbyPlaces kind="police" /></Fold>
      <Fold id="sf-hospital" art="hospital" icon={<Hospital size={22} />} title={t("sf.nh.title")} sub={t("sf.nh.sub")}><NearbyPlaces kind="hospital" /></Fold>

      {/* Surround audio recording */}
      <ServiceGate service="sos_plus" compact spaced>
        <Fold id="sf-audio" art="mic" icon={<Mic size={22} />} title={t("sf.au.title")} sub={t("sf.au.sub")}><AudioRecorder /></Fold>
      </ServiceGate>

      {/* Safe zones / geo-fencing link */}
      <Link to="/safe-zones" data-testid="safe-zones-card" className="glass glass-hover" style={{ display: "flex", alignItems: "center", gap: 14, padding: 20, borderRadius: 18, marginTop: 18, textDecoration: "none", color: "var(--text)" }}>
        <span style={{ width: 46, height: 46, borderRadius: 12, display: "grid", placeItems: "center", background: "rgba(233,37,70,.14)", color: "#e92546", flexShrink: 0 }}><Radar size={22} /></span>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{t("sf.geoTitle")}</div>
          <div className="muted" style={{ fontSize: 13 }}>{t("sf.geoSub")}</div>
        </div>
        <ChevronRight size={20} className="muted" />
      </Link>

      {/* Stolen phone / FIR guide link */}
      <Link to="/stolen-phone" data-testid="stolen-phone-card" className="glass glass-hover" style={{ display: "flex", alignItems: "center", gap: 14, padding: 20, borderRadius: 18, marginTop: 18, textDecoration: "none", color: "var(--text)" }}>
        <span style={{ width: 46, height: 46, borderRadius: 12, display: "grid", placeItems: "center", background: "rgba(179,18,47,.15)", color: "#ff6b81", flexShrink: 0 }}><Smartphone size={22} /></span>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{t("sf.stolenTitle")}</div>
          <div className="muted" style={{ fontSize: 13 }}>{t("sf.stolenSub")}</div>
        </div>
        <ChevronRight size={20} className="muted" />
      </Link>

      {/* Helplines */}
      <Fold id="sf-helplines" art="call" icon={<Phone size={22} />} title={t("sf.helplinesTitle")} sub={t("sf.helplinesSub")}>
      <div className="glass" style={{ padding: 22, borderRadius: 18, marginTop: 18 }} data-testid="helplines-panel">
        <div className="fold-head" style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
          <Phone size={20} className="neon" />
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>{t("sf.helplinesTitle")}</h2>
            <p className="muted" style={{ margin: "2px 0 0", fontSize: 12.5 }}>{t("sf.helplinesSub")}</p>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(100%, 210px),1fr))", gap: 10 }}>
          {HELPLINES.map((h) => (
            <a key={h.num} href={`tel:${h.num}`} data-testid={`helpline-${h.num}`} className="glass glass-hover"
              style={{ padding: "12px 14px", borderRadius: 12, display: "flex", alignItems: "center", gap: 12, textDecoration: "none", color: "var(--text)" }}>
              <span style={{ width: 38, height: 38, borderRadius: 10, flexShrink: 0, display: "grid", placeItems: "center", color: h.tone, background: "rgba(255,255,255,.05)" }}>{h.icon}</span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 18 }}>{h.num}</div>
                <div className="muted" style={{ fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t("sf.hl." + h.num)}</div>
              </div>
            </a>
          ))}
        </div>
      </div>
      </Fold>

      {/* SOS history: open by itself while an SOS is still active (not marked safe) */}
      {history.length > 0 && (
        <Fold id="sf-history" art="clock" icon={<ShieldAlert size={22} />} title={t("sf.historyTitle")} sub={t("sf.historyCount", { n: history.length })} open={openSos > 0}
          badge={openSos > 0 ? <span className="pill pill-danger fold-pill" data-testid="fold-warn-sf-history">{t("sf.historyActive", { n: openSos })}</span> : null}>
        <div className="glass" style={{ padding: 22, borderRadius: 18, marginTop: 18 }} data-testid="sos-history-panel">
          <h2 className="fold-head" style={{ margin: "0 0 12px", fontSize: 18 }}>{t("sf.historyTitle")}</h2>
          <div style={{ display: "grid", gap: 8 }}>
            {history.map((e) => (
              <div key={e.id} data-testid={`sos-event-${e.id}`} className="glass" style={{ padding: "10px 14px", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                {!e.acknowledged && <div style={{ width: "100%" }}><SosActions sos={e} compact testPrefix={`sos-event-${e.id}`} /></div>}
                {/* the photo the phone took and the clips it recorded with this SOS: opened on a press */}
                <SosMedia sosId={e.id} hasPhoto={e.has_photo} videos={e.videos} from="mine" testPrefix={`sos-event-${e.id}`} />
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <ShieldAlert size={16} style={{ color: "#ff3b5c" }} />
                  <span style={{ fontSize: 13.5 }}>{e.source === "crash" ? t("sf.crashSos") : e.source && e.source !== "app" ? t("sf.quickSos") : t("sf.sosLabel")} · {t("sf.alerted", { n: e.notified })}{(e.channels || []).length ? ` · ${e.channels.join(", ")}` : ""}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  {e.latitude != null && (
                    <a href={`https://maps.google.com/?q=${e.latitude},${e.longitude}`} target="_blank" rel="noreferrer" className="muted" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12.5 }}><MapPin size={13} /> {t("sf.map")}</a>
                  )}
                  <span className="muted" style={{ fontSize: 12 }}>{new Date(e.created_at).toLocaleString()}</span>
                  {/* An SOS stays active for the family until it is acknowledged —
                      let the member mark it safe from here too, not only from the
                      box shown right after sending. */}
                  {e.acknowledged
                    ? <span style={{ fontSize: 12, color: "#34d399", display: "inline-flex", alignItems: "center", gap: 4 }} data-testid={`sos-event-acked-${e.id}`}><CheckCircle2 size={13} /> {t("sf.safe")}</span>
                    : <button className="btn btn-primary btn-sm" data-testid={`sos-event-ack-${e.id}`}
                        onClick={async () => { try { await api.post(`/me/sos-events/${e.id}/ack`); } catch (_) {} load(); }}>
                        <CheckCircle2 size={14} /> {t("sf.imSafeShort")}
                      </button>}
                </div>
              </div>
            ))}
          </div>
        </div>
        </Fold>
      )}

      {/* Add / edit modal */}
      {show && (
        <div className="modal-overlay" data-testid="contact-modal" onClick={() => setShow(false)}
          style={{ position: "fixed", inset: 0, background: "rgba(3,3,10,.7)", backdropFilter: "blur(6px)", display: "grid", placeItems: "center", zIndex: 100, padding: 16 }}>
          <form onClick={(e) => e.stopPropagation()} onSubmit={save} className="glass" style={{ width: "100%", maxWidth: 440, padding: 24, borderRadius: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>{editing ? t("sf.editContact") : t("sf.addContactTitle")}</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShow(false)} data-testid="contact-modal-close"><X size={16} /></button>
            </div>
            {err && <div style={{ color: "#ff7591", fontSize: 13, marginBottom: 10 }} data-testid="contact-error">{err}</div>}
            <div className="field" style={{ marginBottom: 12 }}>
              <label>{t("common.name")}</label>
              <input className="input" value={form.name} onChange={set("name")} required data-testid="contact-name-input" placeholder={t("sf.namePh")} />
            </div>
            <div className="field" style={{ marginBottom: 12 }}>
              <label>{t("sf.phoneNum")}</label>
              <input className="input" value={form.phone} onChange={set("phone")} required data-testid="contact-phone-input" placeholder={t("sf.phonePh")} />
            </div>
            <div className="field" style={{ marginBottom: 12 }}>
              <label>{t("sf.relation")}</label>
              <input className="input" value={form.relation} onChange={set("relation")} data-testid="contact-relation-input" placeholder={t("sf.relationPh")} />
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", marginBottom: 18 }} data-testid="contact-primary-toggle" onClick={() => setForm({ ...form, is_primary: !form.is_primary })}>
              <span style={{ width: 20, height: 20, borderRadius: 6, border: "1px solid var(--panel-brd)", background: form.is_primary ? "linear-gradient(100deg,#b3122f,#e92546)" : "transparent", display: "grid", placeItems: "center" }}>{form.is_primary && <CheckCircle2 size={14} color="#fff" />}</span>
              <span style={{ fontSize: 13.5 }}>{t("sf.markPrimary")}</span>
            </label>
            <button className="btn btn-primary btn-block" disabled={busy} type="submit" data-testid="contact-save-btn">
              {busy ? <Loader2 className="spin" size={16} /> : (editing ? t("common.save") : t("sf.addContact"))}
            </button>
          </form>
        </div>
      )}
      <style>{`@media(max-width:820px){.safety-grid{grid-template-columns:1fr!important}}`}</style>
    </div>
  );
}

// Flash light signal: blink the phone's torch so people nearby can see where
// help is needed. It also starts with an SOS unless the person turns that off.
function FlashCard() {
  const { t } = useT();
  const [on, setOn] = useState(false);
  const [withSos, setWithSos] = useState(flashWithSos());
  const [note, setNote] = useState("");
  useEffect(() => () => { torch("off"); }, []);
  const toggle = async () => {
    setNote("");
    if (on) { await torch("off"); setOn(false); return; }
    const ok = await torch("sos");
    if (ok) setOn(true); else setNote(t("flash.none"));
  };
  useFoldActive(on);
  return (
    <div className="glass" style={{ padding: 18, borderRadius: 20, marginTop: 18 }} data-testid="flash-card">
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <span className="fold-head" style={{ width: 44, height: 44, borderRadius: 12, display: "grid", placeItems: "center", background: "rgba(245,165,36,.16)", color: "#b7791f", flex: "0 0 auto" }}><Flashlight size={22} /></span>
        <div className="fold-head" style={{ flex: "1 1 160px", minWidth: 0 }}>
          <b style={{ fontSize: 15.5 }}>{t("flash.title")}</b>
          <div className="muted" style={{ fontSize: 13 }}>{t("flash.sub")}</div>
        </div>
        <button type="button" className={`btn ${on ? "btn-danger" : "btn-ghost"}`} onClick={toggle} aria-pressed={on} data-testid="flash-toggle">{on ? t("flash.stop") : t("flash.start")}</button>
      </div>
      <label style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 12, fontSize: 14, cursor: "pointer" }}>
        <input type="checkbox" checked={withSos} onChange={(e) => { setWithSos(e.target.checked); setFlashWithSos(e.target.checked); }} style={{ width: 20, height: 20, accentColor: "#e92546" }} data-testid="flash-with-sos" />
        {t("flash.withSos")}
      </label>
      {note && <p className="muted" style={{ fontSize: 12.5, margin: "8px 0 0" }} role="status" data-testid="flash-note">{note}</p>}
    </div>
  );
}
