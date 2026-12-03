import { useEffect, useLayoutEffect, useState, useRef } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import api from "@/lib/api";
import CameraCapture from "@/components/CameraCapture";
import InAppCall from "@/components/InAppCall";
import { AlertStatus, PlateHeader, WINDOW_TYPES } from "@/components/ScanFlow";
import FirstScanSheet from "@/components/FirstScanSheet";
import EmergencyHelp from "@/components/EmergencyHelp";
import PhotoView from "@/components/PhotoView";
import { Car, ParkingCircle, Siren, ShieldAlert, Phone, BellRing, Loader2, Lock, Camera, CheckCircle2, X, Ban, Lightbulb, DoorOpen, AlertTriangle, MessageSquare, Key, Bike, Package, Video } from "lucide-react";
import { useT } from "@/lib/i18n";

// Reliable scan location. In the native app the Capacitor Geolocation plugin
// is used (much more dependable inside the WebView); otherwise the browser API
// with a high-accuracy attempt, then a quick cached/low-accuracy fallback.
const _navPos = (opts) => new Promise((res, rej) => {
  if (!navigator.geolocation) return rej(new Error("no geolocation"));
  navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), rej, opts);
});
// fast=true (used at submit time) accepts a quick network/cached fix so the
// report is never held up for long; the slow high-accuracy pass runs on mount.
async function getLocation(fast = false) {
  const hi = { enableHighAccuracy: !fast, timeout: fast ? 6000 : 10000, maximumAge: fast ? 300000 : 30000 };
  try {
    if (Capacitor.isNativePlatform()) {
      const { Geolocation } = await import("@capacitor/geolocation");
      try { await Geolocation.requestPermissions(); } catch (_) {}
      const p = await Geolocation.getCurrentPosition(hi);
      return { lat: p.coords.latitude, lng: p.coords.longitude };
    }
  } catch (_) {}
  try { return await _navPos(hi); } catch (_) {}
  try { return await _navPos({ enableHighAccuracy: false, timeout: 5000, maximumAge: 300000 }); } catch (_) {}
  return null;
}
const geo = (setC) => {
  getLocation().then((c) => { if (c) setC(c); });
};

// Masked-call routing is paused for now. The scan flow currently only alerts the
// owner. The call feature (web/portal -> owner via Vobiz, and later the internal
// web<->mobile-app call) is kept in code and can be re-enabled by flipping this flag.
const CALL_ENABLED = false;

const REASONS = [
  { key: "wrong_parking", tone: "amber", lkey: "ps.r.wrong_parking", dkey: "ps.r.wrong_parking.d", icon: <ParkingCircle size={26} />, grad: "linear-gradient(100deg,#f59e0b,#f5a524)" },
  { key: "vehicle_blocking", tone: "coral", lkey: "ps.r.vehicle_blocking", dkey: "ps.r.vehicle_blocking.d", icon: <Ban size={26} />, grad: "linear-gradient(100deg,#f97316,#fb923c)" },
  { key: "headlight_on", tone: "yellow", lkey: "ps.r.headlight_on", dkey: "ps.r.headlight_on.d", icon: <Lightbulb size={26} />, grad: "linear-gradient(100deg,#ca8a04,#eab308)" },
  { key: "door_open", tone: "blue", lkey: "ps.r.door_open", dkey: "ps.r.door_open.d", icon: <DoorOpen size={26} />, grad: "linear-gradient(100deg,#b3122f,#e92546)" },
  { key: "keys_left", tone: "tan", lkey: "ps.r.keys_left", dkey: "ps.r.keys_left.d", icon: <Key size={26} />, grad: "linear-gradient(100deg,#ca8a04,#f59e0b)" },
  { key: "bike_fallen", tone: "orange", lkey: "ps.r.bike_fallen", dkey: "ps.r.bike_fallen.d", icon: <Bike size={26} />, grad: "linear-gradient(100deg,#d97706,#f97316)" },
  { key: "load_problem", tone: "tan", lkey: "ps.r.load_problem", dkey: "ps.r.load_problem.d", icon: <Package size={26} />, grad: "linear-gradient(100deg,#b45309,#f59e0b)" },
  { key: "emergency", tone: "red", lkey: "ps.r.emergency", dkey: "ps.r.emergency.d", icon: <Siren size={26} />, grad: "linear-gradient(100deg,#e11d48,#ff3b5c)", urgent: true, photoOptional: true },
  { key: "vehicle_damage", tone: "orange", lkey: "ps.r.vehicle_damage", dkey: "ps.r.vehicle_damage.d", icon: <AlertTriangle size={26} />, grad: "linear-gradient(100deg,#dc2626,#f97316)" },
  { key: "other", tone: "grey", lkey: "ps.r.other", dkey: "ps.r.other.d", icon: <MessageSquare size={26} />, grad: "linear-gradient(100deg,#b3122f,#ff4d67)" },
  { key: "theft", tone: "purple", lkey: "ps.r.theft", dkey: "ps.r.theft.d", icon: <ShieldAlert size={26} />, grad: "linear-gradient(100deg,#6d28d9,#ff4d67)" },
];

// Which reasons show for which vehicle type. Universal reasons (parking,
// blocking, headlight, damage, emergency, theft, other) appear for all; the
// rest are type-specific so a bike never shows "Door open" and a truck can
// report a cargo problem. Falls back to the car set for unknown types.
const REASON_ORDER = {
  car:        ["emergency", "wrong_parking", "vehicle_blocking", "headlight_on", "door_open", "vehicle_damage", "theft", "other"],
  bike:       ["emergency", "wrong_parking", "vehicle_blocking", "headlight_on", "keys_left", "bike_fallen", "vehicle_damage", "theft", "other"],
  tractor:    ["emergency", "wrong_parking", "vehicle_blocking", "headlight_on", "keys_left", "vehicle_damage", "theft", "other"],
  commercial: ["emergency", "wrong_parking", "vehicle_blocking", "headlight_on", "door_open", "load_problem", "vehicle_damage", "theft", "other"],
  other:      ["emergency", "wrong_parking", "vehicle_blocking", "headlight_on", "vehicle_damage", "theft", "other"],
};
const REASON_MAP = Object.fromEntries(REASONS.map((r) => [r.key, r]));
function reasonsFor(vtype) {
  return (REASON_ORDER[vtype] || REASON_ORDER.car).map((k) => REASON_MAP[k]).filter(Boolean);
}

export default function PublicScan() {
  const { t } = useT();
  const { qrId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const [vehicle, setVehicle] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [screen, setScreen] = useState("choose"); // choose | wrong_parking | accident | theft | waiting
  const [note, setNote] = useState("");
  const [phone, setPhone] = useState("");
  const [coords, setCoords] = useState(null);
  const [incident, setIncident] = useState(null);
  const [busy, setBusy] = useState(false);
  const [call, setCall] = useState(null);
  const [carPhoto, setCarPhoto] = useState(null);
  const [selfiePhoto, setSelfiePhoto] = useState(null);
  const [showCam, setShowCam] = useState(false);
  const [showCall, setShowCall] = useState(false);
  const [callVideo, setCallVideo] = useState(false);
  // Lets this person (and only them: it is in their link) mark the problem solved and rate us.
  const [ft, setFt] = useState(() => searchParams.get("ft") || "");
  const poll = useRef(null);
  const arrivalAnnounced = useRef(false);
  // Where the reason tiles start on the page. They share the space that is left
  // under the cards, so the whole first screen fits one phone screen.
  const tilesRef = useRef(null);
  const [tilesTop, setTilesTop] = useState(0);
  const [fitTick, setFitTick] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const el = tilesRef.current;
      if (el) setTilesTop(Math.round(el.getBoundingClientRect().top + window.scrollY) + 16);
      setFitTick((n) => n + 1);
    };
    measure();
    const again = setTimeout(measure, 400);       // fonts and the location line settle a moment later
    window.addEventListener("resize", measure);
    return () => { clearTimeout(again); window.removeEventListener("resize", measure); };
  }, [screen, vehicle, coords, loading, t]);
  // A long name (some languages need more room) gets smaller letters, never a cut word.
  useLayoutEffect(() => {
    const root = tilesRef.current;
    if (!root) return;
    root.querySelectorAll(".ps-tile-tx").forEach((el) => {
      el.style.fontSize = "";
      const room = el.parentElement.clientHeight - 8;
      let size = parseFloat(window.getComputedStyle(el).fontSize) || 15;
      while (el.scrollHeight > room && size > 11) { size -= 0.5; el.style.fontSize = `${size}px`; }
    });
  }, [tilesTop, fitTick, screen, vehicle, t]);
  const etaRef = useRef(10);
  etaRef.current = incident?.eta_minutes || 10;

  const speakArrival = () => {
    try {
      if (!window.speechSynthesis) return;
      window.speechSynthesis.cancel();
      const voices = window.speechSynthesis.getVoices();
      const pick = (langRe) => voices.find((x) => langRe.test(x.lang));
      const n = etaRef.current;
      // Hindi first, then English — queued so both play in order.
      const hi = new SpeechSynthesisUtterance(`मालिक ${n} मिनट में आ रहे हैं। कृपया प्रतीक्षा करें।`);
      hi.lang = "hi-IN"; hi.rate = 0.96; hi.volume = 1;
      const hiVoice = pick(/hi[-_]IN/i) || pick(/^hi/i);
      if (hiVoice) hi.voice = hiVoice;
      const en = new SpeechSynthesisUtterance(`The owner is coming in ${n} minutes. Please wait.`);
      en.lang = "en-IN"; en.rate = 0.98; en.volume = 1;
      const enVoice = pick(/en[-_]IN/i) || voices.find((x) => x.lang && x.lang.toLowerCase().startsWith("en"));
      if (enVoice) en.voice = enVoice;
      window.speechSynthesis.speak(hi);
      window.speechSynthesis.speak(en);
    } catch (_) {}
  };

  // Unlock the speech engine on a user gesture so the arrival voice note can
  // auto-play later (browsers block speech without a prior interaction).
  const primeSpeech = () => {
    try {
      if (!window.speechSynthesis) return;
      window.speechSynthesis.getVoices();
      const w = new SpeechSynthesisUtterance(" ");
      w.volume = 0;
      window.speechSynthesis.speak(w);
    } catch (_) {}
  };

  const playArrivalAlarm = () => {
    // Siren via WebAudio (shorter, so the voice note is heard clearly right after)
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        const ctx = new AC();
        const gain = ctx.createGain(); gain.gain.value = 0.32; gain.connect(ctx.destination);
        const osc = ctx.createOscillator(); osc.type = "sawtooth"; osc.connect(gain);
        const lfo = ctx.createOscillator(); const lfoGain = ctx.createGain();
        lfo.frequency.value = 1.7; lfoGain.gain.value = 320; lfo.connect(lfoGain); lfoGain.connect(osc.frequency);
        osc.frequency.value = 720;
        osc.start(); lfo.start();
        setTimeout(() => { try { osc.stop(); lfo.stop(); ctx.close(); } catch (_) {} }, 1700);
      }
    } catch (_) {}
    // Voice note right after the siren (bilingual: Hindi then English).
    setTimeout(speakArrival, 1900);
  };

  // When the owner accepts "I am coming", alert the reporter with a siren + voice note (once).
  useEffect(() => {
    if (incident?.owner_response === "coming" && !arrivalAnnounced.current) {
      arrivalAnnounced.current = true;
      playArrivalAlarm();
    }
    // After "Alert again" the owner answers afresh, so announce again.
    if (incident && incident.owner_response !== "coming") arrivalAnnounced.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incident?.owner_response]);

  useEffect(() => {
    api.get(`/public/qr/${qrId}`).then((r) => setVehicle(r.data)).catch(() => setNotFound(true)).finally(() => setLoading(false));
    geo(setCoords);
    const existing = searchParams.get("incident");
    if (existing) {
      api.get(`/public/incident/${existing}`).then((r) => {
        setIncident(r.data);
        setScreen("waiting");
        if (r.data.status !== "resolved") startPolling(existing);
      }).catch(() => {});
    }
    return () => { if (poll.current) clearInterval(poll.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrId]);

  const startPolling = (id) => {
    if (poll.current) clearInterval(poll.current);
    poll.current = setInterval(async () => {
      try {
        const d = (await api.get(`/public/incident/${id}`)).data;
        setIncident(d);
        if (d.status === "resolved" && poll.current) { clearInterval(poll.current); poll.current = null; }
      } catch { /* noop */ }
    }, 5000);
  };
  // Timer reached 0: ask the server straight away instead of waiting for the next poll.
  const refresh = async () => {
    if (!incident) return;
    try { setIncident((await api.get(`/public/incident/${incident.id}`)).data); } catch { /* noop */ }
  };
  const setIncidentLive = (d) => {
    setIncident(d);
    if (d.status === "resolved") { if (poll.current) { clearInterval(poll.current); poll.current = null; } }
    else if (!poll.current) startPolling(d.id);
  };
  const closeAlert = () => {
    if (poll.current) { clearInterval(poll.current); poll.current = null; }
    setIncident(null); setFt(""); setNote(""); setCarPhoto(null); setSelfiePhoto(null); setCall(null);
    setSearchParams({}, { replace: true });
    setScreen("choose");
  };

  const createIncident = async (type) => {
    setBusy(true);
    primeSpeech();
    try {
      // If GPS hadn't locked yet when the user tapped, try once more now so the
      // owner reliably gets the scan location (the map button on their incident).
      let c = coords;
      if (!c) { c = await getLocation(true); if (c) setCoords(c); }
      const r = await api.post(`/public/qr/${qrId}/incident`, {
        type, scanner_note: note || null, scanner_phone: phone || null,
        scanner_lat: c?.lat ?? null, scanner_lng: c?.lng ?? null,
        evidence_photo_base64: carPhoto || null, reporter_photo_base64: selfiePhoto || null,
      });
      const token = r.data.feedback_token || "";
      setFt(token);
      setIncident(r.data);
      setScreen("waiting");
      setSearchParams(token ? { incident: r.data.id, ft: token } : { incident: r.data.id }, { replace: true });
      startPolling(r.data.id);
    } catch (e) { alert(e?.response?.data?.detail || t("ps.couldNotSend")); } finally { setBusy(false); }
  };

  const goChoose = () => { setScreen("choose"); setCarPhoto(null); setSelfiePhoto(null); };

  const doCall = async () => {
    if (!incident) return;
    setBusy(true);
    try { setCall((await api.post(`/public/incident/${incident.id}/call`, { scanner_phone: phone || null })).data); }
    catch (e) { alert(e?.response?.data?.detail || "Call failed"); } finally { setBusy(false); }
  };

  const dialValid = phone.replace(/\D/g, "").length >= 10;
  const dialPad = () => (
    <>
      <div className="dial-display" data-testid="dial-display">{phone || <span style={{ opacity: 0.4 }}>{t("ps.dialPh")}</span>}</div>
      <div className="dial-grid">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "0", "back"].map((k) => (
          <button
            key={k}
            className="dial-key"
            data-testid={`dial-key-${k}`}
            onClick={() => setPhone((p) => (k === "back" ? p.slice(0, -1) : (p + k).slice(0, 15)))}
          >
            {k === "back" ? "⌫" : k}
          </button>
        ))}
      </div>
    </>
  );

  if (loading) return <div className="page"><div className="spinner" /></div>;
  if (notFound) return (
    <div className="page container-nk center"><div className="glass card-pad" style={{ maxWidth: 460, margin: "40px auto", padding: 40 }} data-testid="scan-not-found">
      <h1 style={{ fontSize: 28 }}>{t("ps.notFound")}</h1><p className="muted">{t("ps.notFoundSub")}</p>
    </div></div>
  );
  // Owner paused this QR: show a neutral "temporarily unavailable" screen and no
  // report form (no personal data, no alert path).
  if (vehicle && vehicle.qr_paused) return (
    <div className="page container-nk center"><div className="glass card-pad" style={{ maxWidth: 460, margin: "40px auto", padding: 40 }} data-testid="scan-paused">
      <div className="brand-badge" style={{ width: 54, height: 54, borderRadius: 14, margin: "0 auto 14px", display: "flex", alignItems: "center", justifyContent: "center" }}><Car size={26} /></div>
      <h1 style={{ fontSize: 24, marginBottom: 10 }}>{t("ps.paused")}</h1>
      <p className="muted" style={{ lineHeight: 1.6 }}>
        {t("ps.pausedSub")}
      </p>
      <p className="muted" style={{ fontSize: 13, marginTop: 14 }}>
        {t("ps.emergencyNote")}
      </p>
    </div></div>
  );
  // Subscription lapsed (past grace): don't offer the report form — the owner
  // must renew before this QR raises alerts again.
  if (vehicle && vehicle.plan_status === "expired") return (
    <div className="page container-nk center"><div className="glass card-pad" style={{ maxWidth: 460, margin: "40px auto", padding: 40 }} data-testid="scan-expired">
      <div className="brand-badge" style={{ width: 54, height: 54, borderRadius: 14, margin: "0 auto 14px", display: "flex", alignItems: "center", justifyContent: "center" }}><Car size={26} /></div>
      <h1 style={{ fontSize: 24, marginBottom: 10 }}>{t("ps.expired")}</h1>
      <p className="muted" style={{ lineHeight: 1.6 }}>
        {t("ps.expiredSub")}
      </p>
      <p className="muted" style={{ fontSize: 13, marginTop: 14 }}>
        {t("ps.emergencyNote")}
      </p>
    </div></div>
  );

  const activeReason = REASONS.find((x) => x.key === (screen === "waiting" ? incident?.type : screen));
  const headerTag = activeReason ? t(activeReason.lkey) : t("ps.secureScan");

  // The photo part of the alert form, kept small: a button before the photo is
  // taken, and afterwards the whole photo in a small box (tap to see it large).
  const photoBlock = (required) => (
    <div className="glass ps-card" style={{ marginTop: 7 }} data-testid="scan-photo-block">
      {carPhoto ? (
        <div className="ps-photo-row" data-testid="scan-photo-preview">
          <div className="ps-photo-box"><PhotoView src={carPhoto} alt={t("ps.addPhoto")} testid="scan-photo-view" height={72} /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 14, color: "var(--ok)" }}><CheckCircle2 size={16} /> {t("ps.photoAdded")}</div>
            <button className="btn btn-ghost btn-sm" style={{ marginTop: 6, whiteSpace: "nowrap" }} onClick={() => { setCarPhoto(null); setSelfiePhoto(null); setShowCam(true); }} data-testid="scan-photo-retake"><Camera size={14} /> {t("ps.retake")}</button>
          </div>
          <button className="btn btn-ghost btn-sm" style={{ padding: 8, flex: "0 0 auto" }} onClick={() => { setCarPhoto(null); setSelfiePhoto(null); }} aria-label={t("common.remove")} data-testid="scan-photo-remove"><X size={16} /></button>
        </div>
      ) : (
        <>
          <button className="btn btn-ghost btn-block" onClick={() => setShowCam(true)} data-testid="scan-photo-add" style={{ minHeight: 44, borderColor: required ? "rgba(255,59,92,.5)" : undefined }}>
            <Camera size={18} /> {required ? t("ps.takeRequired") : t("ps.takeOptional")}{required && <span style={{ color: "#ff3b5c" }}> *</span>}
          </button>
          {required && <p className="muted" style={{ fontSize: 12, margin: "6px 0 0", lineHeight: 1.4 }}>{t("ps.photoReqNote")}</p>}
        </>
      )}
    </div>
  );

  const onForm = !!REASON_MAP[screen];      // the alert form of one reason
  const reasons = reasonsFor(vehicle?.vehicle_type);
  const hasNote = !!vehicle?.owner_note;

  return (
    <div className="page ps-page" data-testid="public-scan-page">
      <FirstScanSheet kind="qr" qrId={qrId} show={!!vehicle?.first_scan && screen === "choose" && !incident} />
      <div className="container-nk" style={{ maxWidth: 540 }}>
        <PlateHeader vehicle={vehicle} tag={headerTag} coords={coords} showLocation={screen !== "waiting"} compact={screen !== "choose"} />
        {hasNote && screen === "choose" && (
          <div className="glass" style={{ padding: "10px 14px", borderRadius: 14, margin: "0 0 12px", border: "1px solid rgba(245,165,36,.6)", display: "flex", gap: 10, alignItems: "flex-start" }} data-testid="scan-owner-note">
            <MessageSquare size={18} style={{ color: "#b7791f", flex: "0 0 auto", marginTop: 3 }} />
            <div style={{ minWidth: 0 }}>
              <div className="muted" style={{ fontSize: 12, fontWeight: 700 }}>{t("ps.ownerNote")}</div>
              <div style={{ fontWeight: 700, fontSize: 15.5, overflowWrap: "anywhere" }}>{vehicle.owner_note}</div>
            </div>
          </div>
        )}

        {screen === "choose" && (
          <div data-testid="scan-choose">
            <h2 className="ps-help-h">{t("ps.howHelp")}</h2>
            <p className="muted ps-help-sub">{t("ps.chooseBelow")}</p>
            <div className="ps-tiles" ref={tilesRef} style={{ "--ps-rows": Math.ceil(reasons.length / 2), "--ps-used": tilesTop ? `${tilesTop}px` : undefined }}>
              {reasons.map((r) => (
                <button key={r.key} type="button" className={`ps-tile ps-t-${r.tone}`} onClick={() => { setScreen(r.key); setShowCam(true); }} data-testid={`choose-${r.key}`}>
                  <span className="ps-tile-ic" aria-hidden="true">{r.icon}</span>
                  <span className="ps-tile-tx">{t(r.lkey)}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {(() => {
          const r = REASONS.find((x) => x.key === screen);
          if (!r) return null;
          const windowed = WINDOW_TYPES.includes(r.key);
          // An emergency must never wait for a photo (the camera may be refused,
          // or there is no time): the photo is asked for, but the alert goes without it.
          const needPhoto = !r.photoOptional;
          return (
            <div data-testid={`scan-${r.key}`}>
              <div className="glass" style={{ padding: "8px 12px", borderRadius: 16, display: "flex", alignItems: "center", gap: 10, borderColor: r.urgent ? "rgba(255,59,92,.55)" : undefined }} data-testid="scan-reason-card">
                <span className="ps-reason-icon" style={{ background: r.grad, width: 38, height: 38 }}>{r.icon}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 15.5, lineHeight: 1.2, color: r.urgent ? "#ff3b5c" : undefined }}>{t(r.lkey)}</div>
                  <div className="muted" style={{ fontSize: 12, lineHeight: 1.3 }}>{t(r.dkey)}</div>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={goChoose} data-testid="scan-reason-change">{t("ps.change")}</button>
              </div>
              {r.urgent && <EmergencyHelp bloodGroup={vehicle?.blood_group} part="top" />}
              {photoBlock(needPhoto)}
              <div className="glass ps-card" style={{ marginTop: 7 }} data-testid="scan-note-block">
                <label htmlFor="scan-note" className="ps-lbl">{t("ps.msgOwner")}</label>
                <textarea
                  id="scan-note"
                  className="input"
                  data-testid="scan-note-input"
                  value={note}
                  onChange={(e) => setNote(e.target.value.slice(0, 300))}
                  rows={r.urgent ? 1 : 2}
                  style={{ resize: "vertical", width: "100%", padding: "6px 12px", minHeight: 0, lineHeight: 1.35 }}
                />
                <label htmlFor="scan-phone" className="ps-lbl" style={{ marginTop: 6 }}>{t("ps.yourMobile")}</label>
                <input
                  id="scan-phone"
                  className="input"
                  data-testid="scan-phone-input"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/[^\d+ ]/g, "").slice(0, 16))}
                  inputMode="tel"
                  type="tel"
                  autoComplete="tel"
                  style={{ width: "100%", padding: "8px 12px" }}
                />
              </div>
              <div style={{ display: "grid", gap: 7, marginTop: 8 }}>
                <button className="big-action ps-send" style={{ background: r.grad, opacity: needPhoto && !carPhoto ? 0.55 : 1 }} disabled={busy || (needPhoto && !carPhoto)} onClick={() => createIncident(r.key)} data-testid={`alert-${r.key}-btn`}>
                  {busy ? <Loader2 size={22} className="spin" /> : (r.urgent ? <Siren size={24} /> : <BellRing size={24} />)}
                  {r.urgent ? ` ${t("ps.sendEmergency")}` : ` ${t("ps.alertOwner")}`}
                </button>
                {/* Wrong parking / blocking: the call comes after the owner's time is over (mobile number needed then). */}
                {!windowed && (
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <button className="big-action ps-half" style={{ background: "linear-gradient(100deg,#b3122f,#e92546)" }} onClick={() => { setCallVideo(false); setShowCall(true); }} data-testid={`call-${r.key}-btn`}>
                      <Phone size={20} /> {t("ps.callOwner")}
                    </button>
                    <button className="big-action ps-half" style={{ background: "linear-gradient(100deg,#1d4ed8,#2563eb)" }} onClick={() => { setCallVideo(true); setShowCall(true); }} data-testid={`videocall-${r.key}-btn`}>
                      <Video size={20} /> {t("ps.videoCall")}
                    </button>
                  </div>
                )}
              </div>
              {r.urgent && <EmergencyHelp part="notes" />}
            </div>
          );
        })()}

        {screen === "waiting" && incident && (
          <>
            <AlertStatus
              incident={incident}
              setIncident={setIncidentLive}
              ft={ft}
              phone={phone}
              setPhone={setPhone}
              onCall={(video) => { setCallVideo(video); setShowCall(true); }}
              onClose={closeAlert}
              onReplay={playArrivalAlarm}
              refresh={refresh}
            />
            {CALL_ENABLED && (call ? (
              <div className="glass card-pad center" style={{ padding: 24, marginTop: 14 }} data-testid="call-connecting">
                {call.status === "calling" ? (
                  <>
                    <Phone size={40} color="#e92546" />
                    <h3 style={{ fontSize: 20, margin: "10px 0 6px" }}>Calling you now…</h3>
                    <p className="muted" style={{ fontSize: 14 }}>{call.note}</p>
                  </>
                ) : call.status === "need_phone" ? (
                  <>
                    <Phone size={40} color="#f5a524" />
                    <h3 style={{ fontSize: 19, margin: "10px 0 6px" }}>Enter your number</h3>
                    <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>We'll call you and connect you privately to the owner.</p>
                    {dialPad()}
                    <button className="btn btn-primary btn-block" disabled={busy || !dialValid} onClick={doCall} data-testid="call-retry-btn" style={{ marginTop: 12 }}><Phone size={15} /> Connect me</button>
                  </>
                ) : (
                  <>
                    <Phone size={40} color="#e92546" />
                    <h3 style={{ fontSize: 20, margin: "10px 0 6px" }}>Connect privately</h3>
                    <p className="muted" style={{ fontSize: 14 }}>{call.note}</p>
                    <a href={`tel:${(call.portal_number || "").replace(/\s/g, "")}`} className="btn btn-primary" style={{ marginTop: 12 }} data-testid="dial-portal"><Phone size={16} /> Dial Nek Sathi portal</a>
                  </>
                )}
              </div>
            ) : (
              (incident.status !== "resolved") && (
                <div className="glass card-pad" style={{ padding: 22, marginTop: 14 }} data-testid="call-dialpad">
                  <h3 style={{ fontSize: 18, marginBottom: 4, textAlign: "center" }}>Call the owner — privately</h3>
                  <p className="muted" style={{ fontSize: 12, textAlign: "center", marginBottom: 12 }}>Enter your number. We'll ring you and connect you to the owner & family. Your number stays hidden.</p>
                  {dialPad()}
                  <button className="btn btn-danger btn-block" style={{ marginTop: 14 }} disabled={busy || !dialValid} onClick={doCall} data-testid="call-owner-btn">
                    <Phone size={18} /> {busy ? "Connecting…" : "Call owner (private)"}
                  </button>
                </div>
              )
            ))}
          </>
        )}

        {!onForm && <p className="center muted ps-foot" style={{ marginTop: 12, fontSize: 12 }}>{t("ps.poweredBy")}</p>}
      </div>
      {showCam && (
        <CameraCapture
          onDone={({ car, selfie }) => { if (car) setCarPhoto(car); if (selfie) setSelfiePhoto(selfie); setShowCam(false); }}
          onCancel={() => setShowCam(false)}
        />
      )}
      {showCall && <InAppCall qrId={qrId} video={callVideo} onClose={() => setShowCall(false)} />}
    </div>
  );
}
