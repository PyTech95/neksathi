import { useEffect, useState, useRef } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import api from "@/lib/api";
import CameraCapture from "@/components/CameraCapture";
import InAppCall from "@/components/InAppCall";
import { AlertStatus, PlateHeader, WINDOW_TYPES } from "@/components/ScanFlow";
import FirstScanSheet from "@/components/FirstScanSheet";
import ScanLangPicker from "@/components/ScanLangPicker";
import EmergencyHelp from "@/components/EmergencyHelp";
import { Car, ParkingCircle, Siren, ShieldAlert, Phone, BellRing, Loader2, Lock, ArrowLeft, Camera, ImagePlus, X, Ban, Lightbulb, DoorOpen, AlertTriangle, MessageSquare, Key, Bike, Package, Video } from "lucide-react";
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
  { key: "wrong_parking", lkey: "ps.r.wrong_parking", dkey: "ps.r.wrong_parking.d", icon: <ParkingCircle size={26} />, grad: "linear-gradient(100deg,#f59e0b,#f5a524)" },
  { key: "vehicle_blocking", lkey: "ps.r.vehicle_blocking", dkey: "ps.r.vehicle_blocking.d", icon: <Ban size={26} />, grad: "linear-gradient(100deg,#f97316,#fb923c)" },
  { key: "headlight_on", lkey: "ps.r.headlight_on", dkey: "ps.r.headlight_on.d", icon: <Lightbulb size={26} />, grad: "linear-gradient(100deg,#ca8a04,#eab308)" },
  { key: "door_open", lkey: "ps.r.door_open", dkey: "ps.r.door_open.d", icon: <DoorOpen size={26} />, grad: "linear-gradient(100deg,#b3122f,#e92546)" },
  { key: "keys_left", lkey: "ps.r.keys_left", dkey: "ps.r.keys_left.d", icon: <Key size={26} />, grad: "linear-gradient(100deg,#ca8a04,#f59e0b)" },
  { key: "bike_fallen", lkey: "ps.r.bike_fallen", dkey: "ps.r.bike_fallen.d", icon: <Bike size={26} />, grad: "linear-gradient(100deg,#d97706,#f97316)" },
  { key: "load_problem", lkey: "ps.r.load_problem", dkey: "ps.r.load_problem.d", icon: <Package size={26} />, grad: "linear-gradient(100deg,#b45309,#f59e0b)" },
  { key: "emergency", lkey: "ps.r.emergency", dkey: "ps.r.emergency.d", icon: <Siren size={26} />, grad: "linear-gradient(100deg,#e11d48,#ff3b5c)", urgent: true, photoOptional: true },
  { key: "vehicle_damage", lkey: "ps.r.vehicle_damage", dkey: "ps.r.vehicle_damage.d", icon: <AlertTriangle size={26} />, grad: "linear-gradient(100deg,#dc2626,#f97316)" },
  { key: "other", lkey: "ps.r.other", dkey: "ps.r.other.d", icon: <MessageSquare size={26} />, grad: "linear-gradient(100deg,#b3122f,#ff4d67)" },
  { key: "theft", lkey: "ps.r.theft", dkey: "ps.r.theft.d", icon: <ShieldAlert size={26} />, grad: "linear-gradient(100deg,#6d28d9,#ff4d67)" },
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

  const photoBlock = (required) => (
    <div className="glass card-pad" style={{ padding: 18, marginTop: 14 }} data-testid="scan-photo-block">
      <label style={{ display: "block", marginBottom: 10, fontSize: 14, fontWeight: 700 }}>{t("ps.addPhoto")} {required && <span style={{ color: "#ff3b5c" }}>*</span>}</label>
      {carPhoto ? (
        <div className="photo-thumb" data-testid="scan-photo-preview">
          <img src={carPhoto} alt="Vehicle evidence" />
          <button className="cam-x" style={{ position: "absolute", top: 8, right: 8 }} onClick={() => { setCarPhoto(null); setSelfiePhoto(null); }} data-testid="scan-photo-remove"><X size={18} /></button>
        </div>
      ) : (
        <button className="btn btn-ghost btn-block" onClick={() => setShowCam(true)} data-testid="scan-photo-add" style={{ padding: 16, borderColor: required ? "rgba(255,59,92,.5)" : undefined }}>
          <Camera size={18} /> {required ? t("ps.takeRequired") : t("ps.takeOptional")}
        </button>
      )}
      <p className="muted" style={{ fontSize: 12, marginTop: 8 }}><ImagePlus size={12} style={{ verticalAlign: "-2px" }} /> {required ? t("ps.photoReqNote") : t("ps.photoOptNote")}</p>
    </div>
  );

  return (
    <div className="page" data-testid="public-scan-page">
      <FirstScanSheet kind="qr" qrId={qrId} show={!!vehicle?.first_scan && screen === "choose" && !incident} />
      <div className="container-nk" style={{ maxWidth: 540 }}>
        <ScanLangPicker />
        <PlateHeader vehicle={vehicle} tag={headerTag} coords={coords} showLocation={screen !== "waiting"} />
        {vehicle?.owner_note && screen === "choose" && (
          <div className="glass" style={{ padding: "12px 14px", borderRadius: 14, margin: "0 0 16px", border: "1px solid rgba(245,165,36,.6)", display: "flex", gap: 10, alignItems: "flex-start" }} data-testid="scan-owner-note">
            <MessageSquare size={18} style={{ color: "#b7791f", flex: "0 0 auto", marginTop: 3 }} />
            <div style={{ minWidth: 0 }}>
              <div className="muted" style={{ fontSize: 12, fontWeight: 700 }}>{t("ps.ownerNote")}</div>
              <div style={{ fontWeight: 700, fontSize: 15.5, overflowWrap: "anywhere" }}>{vehicle.owner_note}</div>
            </div>
          </div>
        )}

        {screen === "choose" && (
          <div data-testid="scan-choose">
            <h2 className="center" style={{ fontSize: 24, marginBottom: 16 }}>{t("ps.howHelp")}</h2>
            <div className="grid" style={{ gap: 12 }}>
              {reasonsFor(vehicle?.vehicle_type).map((r) => (
                <button key={r.key} className="big-action" style={{ background: r.grad }} onClick={() => { setScreen(r.key); setShowCam(true); }} data-testid={`choose-${r.key}`}>
                  {r.icon} {t(r.lkey)}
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
              {!r.urgent && (
                <div className="glass card-pad" style={{ padding: 14, display: "flex", alignItems: "center", gap: 12 }} data-testid="scan-reason-card">
                  <span className="ps-reason-icon" style={{ background: r.grad }}>{r.icon}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: 16 }}>{t(r.lkey)}</div>
                    <div className="muted" style={{ fontSize: 13, lineHeight: 1.45 }}>{t(r.dkey)}</div>
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={goChoose} data-testid="scan-reason-change">{t("ps.change")}</button>
                </div>
              )}
              {r.urgent && <button className="nav-link" style={{ display: "inline-flex", marginBottom: 8 }} onClick={goChoose}><ArrowLeft size={15} /> {t("common.back")}</button>}
              {r.urgent ? (
                <div className="glass card-pad center" style={{ padding: 26, borderColor: "rgba(255,59,92,.5)" }}>
                  <Siren size={48} color="#ff3b5c" />
                  <h2 style={{ fontSize: 26, margin: "12px 0 6px", color: "#ff3b5c" }}>{t(r.lkey)}</h2>
                  <p className="muted">{t(r.dkey)}</p>
                </div>
              ) : null}
              {r.urgent && <EmergencyHelp bloodGroup={vehicle?.blood_group} />}
              {photoBlock(needPhoto)}
              <div className="glass card-pad" style={{ padding: 18, marginTop: 14 }} data-testid="scan-note-block">
                <label htmlFor="scan-note" style={{ display: "block", marginBottom: 8, fontSize: 14, fontWeight: 700 }}>{t("ps.msgOwner")}</label>
                <textarea
                  id="scan-note"
                  className="input"
                  data-testid="scan-note-input"
                  value={note}
                  onChange={(e) => setNote(e.target.value.slice(0, 300))}
                  rows={3}
                  style={{ resize: "vertical", width: "100%" }}
                />
                <label htmlFor="scan-phone" style={{ display: "block", margin: "12px 0 8px", fontSize: 14, fontWeight: 700 }}>{t("ps.yourMobile")}</label>
                <input
                  id="scan-phone"
                  className="input"
                  data-testid="scan-phone-input"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/[^\d+ ]/g, "").slice(0, 16))}
                  inputMode="tel"
                  type="tel"
                  autoComplete="tel"
                  style={{ width: "100%" }}
                />
              </div>
              <div style={{ display: "grid", gap: 10, marginTop: 14 }}>
                <button className="big-action" style={{ background: r.grad, opacity: needPhoto && !carPhoto ? 0.55 : 1 }} disabled={busy || (needPhoto && !carPhoto)} onClick={() => createIncident(r.key)} data-testid={`alert-${r.key}-btn`}>
                  {busy ? <Loader2 size={24} className="spin" /> : (r.urgent ? <Siren size={26} /> : <BellRing size={26} />)}
                  {r.urgent ? ` ${t("ps.sendEmergency")}` : ` ${t("ps.alertOwner")}`}
                </button>
                {/* Wrong parking / blocking: the call comes after the owner's time is over (mobile number needed then). */}
                {!windowed && (
                  <>
                    <button className="big-action" style={{ background: "linear-gradient(100deg,#b3122f,#e92546)" }} onClick={() => { setCallVideo(false); setShowCall(true); }} data-testid={`call-${r.key}-btn`}>
                      <Phone size={24} /> {t("ps.callOwner")}
                    </button>
                    <button className="big-action" style={{ background: "linear-gradient(100deg,#1d4ed8,#2563eb)" }} onClick={() => { setCallVideo(true); setShowCall(true); }} data-testid={`videocall-${r.key}-btn`}>
                      <Video size={24} /> {t("ps.videoCall")}
                    </button>
                  </>
                )}
              </div>
              {needPhoto && !carPhoto && <p className="center muted" style={{ fontSize: 12, marginTop: 8 }}>{windowed ? t("ps.takePhotoFirstShort") : t("ps.takePhotoFirst")}</p>}
              {windowed && <p className="muted ps-iconline" style={{ fontSize: 12, marginTop: 8 }}><Lock size={12} /> <span>{t("ps.ownerPrivate")}</span></p>}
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

        <p className="center muted" style={{ marginTop: 26, fontSize: 12 }}>{t("ps.poweredBy")}</p>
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
