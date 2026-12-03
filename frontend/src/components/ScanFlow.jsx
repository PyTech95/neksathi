// The screens a person sees after scanning a vehicle QR and alerting the owner:
// owner alerted (2 minutes to reply) → owner coming (their minutes) → time over
// (alert again / call, mobile number needed) → problem solved → rate us → chat
// with Nek Sathi on WhatsApp. Wrong parking and vehicle blocking use the timer;
// other reasons keep the simple "owner alerted" screen.
import { useEffect, useRef, useState } from "react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";
import { waNumber } from "@/lib/whatsapp";
import { cleanMobile, fmtPlate } from "@/lib/plate";
import {
  BellRing, CheckCircle2, Clock, Loader2, MapPin, MessageCircle, Phone, PhoneCall, ShieldCheck, Star, Video, Volume2, AlertTriangle, Lock,
} from "lucide-react";

export const WINDOW_TYPES = ["wrong_parking", "vehicle_blocking"];

export { fmtPlate, cleanMobile };

const toDate = (v) => {
  if (!v) return null;
  const s = String(v);
  const d = new Date(/([zZ]|[+-]\d{2}:?\d{2})$/.test(s) ? s : `${s}Z`);
  return Number.isFinite(d.getTime()) ? d : null;
};
export const hhmm = (v) => {
  const d = toDate(v);
  return d ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
};

function softBeep(freq = 880, dur = 0.35) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine"; o.frequency.value = freq; o.connect(g); g.connect(ctx.destination);
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t); o.stop(t + dur + 0.05);
    setTimeout(() => { try { ctx.close(); } catch (_) {} }, (dur + 0.2) * 1000);
  } catch (_) {}
}

// Circular countdown. The end time comes from the server (re-synced on every
// poll, so "Take more time" shows within seconds); soft beeps near the end.
export function CountdownRing({ expiresAt, minutesLeft, total, tone = "red", label, onDone }) {
  const endAt = () => {
    const d = toDate(expiresAt);
    return d ? d.getTime() : Date.now() + (Number(minutesLeft) || 0) * 60000;
  };
  const endRef = useRef(endAt());
  const [left, setLeft] = useState(() => Math.max(0, Math.round((endRef.current - Date.now()) / 1000)));
  const beep60 = useRef(false);
  const beep10 = useRef(false);
  const done = useRef(false);
  useEffect(() => {
    endRef.current = endAt();
    done.current = false;
    const tick = () => setLeft(Math.max(0, Math.round((endRef.current - Date.now()) / 1000)));
    tick();
    const tmr = setInterval(tick, 1000);
    return () => clearInterval(tmr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt, minutesLeft]);
  useEffect(() => {
    if (left <= 60 && left > 10 && !beep60.current) { beep60.current = true; softBeep(760, 0.3); }
    if (left <= 10 && left > 0 && !beep10.current) { beep10.current = true; softBeep(1040, 0.5); }
    if (left === 0 && !done.current) { done.current = true; onDone && onDone(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left]);
  const all = Math.max(1, Number(total) || 120);
  const R = 58, C = 2 * Math.PI * R;
  const frac = Math.max(0, Math.min(1, left / all));
  const urgent = left <= 30;
  const col = tone === "green" && !urgent ? "var(--ok)" : urgent && tone === "green" ? "var(--warn)" : "#e92546";
  const mm = Math.floor(left / 60);
  const ss = String(left % 60).padStart(2, "0");
  return (
    <div data-testid="countdown-ring" style={{ display: "grid", placeItems: "center", margin: "4px 0" }}>
      <svg width="144" height="144" viewBox="0 0 144 144" style={{ transform: "rotate(-90deg)" }} aria-hidden="true">
        <circle cx="72" cy="72" r={R} fill="none" stroke="rgba(127,127,140,.2)" strokeWidth="11" />
        <circle cx="72" cy="72" r={R} fill="none" stroke={col} strokeWidth="11" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - frac)} style={{ transition: "stroke-dashoffset 1s linear, stroke .3s" }} />
      </svg>
      <div style={{ marginTop: -104, height: 64, display: "grid", placeItems: "center", textAlign: "center", marginBottom: 40 }}>
        <div style={{ fontSize: 30, fontWeight: 800, fontFamily: "'Chakra Petch', sans-serif", fontVariantNumeric: "tabular-nums", color: col, lineHeight: 1 }} data-testid="countdown-time">{`${mm}:${ss}`}</div>
        <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{label}</div>
      </div>
    </div>
  );
}

// Top of the scan page: brand, the vehicle's number plate, make and colour.
// The vehicle card on top of every scan screen. `compact` is the small form
// used on the alert form, so the photo, message and send button fit one screen.
export function PlateHeader({ vehicle, tag, coords, showLocation, compact = false }) {
  const { t } = useT();
  const vt = vehicle.vehicle_type ? t(`vtype.${vehicle.vehicle_type}`) : "";
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");
  const sub = [vt.startsWith("vtype.") ? cap(vehicle.vehicle_type) : vt, cap(vehicle.color || "")].filter(Boolean).join(" · ");
  return (
    <div style={{ marginBottom: compact ? 8 : 12 }} data-testid="scan-header">
      <div className={`glass ps-veh ${compact ? "ps-veh-compact" : ""}`}>
        {!compact && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
            <span className="pill pill-info" data-testid="scan-header-tag"><ShieldCheck size={12} /> {tag}</span>
          </div>
        )}
        <div className="ps-veh-main">
          <div className="np-plate" data-testid="scan-plate" aria-label={`Number plate ${vehicle.number_plate}`}>
            <span className="np-ind">IND</span>
            <span className="np-num">{fmtPlate(vehicle.number_plate)}</span>
          </div>
          <div style={{ minWidth: 0 }}>
            {vehicle.make_model && <div className="ps-veh-name">{vehicle.make_model}</div>}
            {sub && <div className="muted ps-veh-sub">{sub}</div>}
          </div>
        </div>
        {compact && !showLocation && tag && (
          <div style={{ marginTop: 6 }}><span className="pill pill-info" data-testid="scan-header-tag"><ShieldCheck size={12} /> {tag}</span></div>
        )}
        {showLocation && (
          <p className="muted ps-veh-status">
            <span>
              <MapPin size={12} style={{ color: coords ? "var(--ok)" : undefined }} />
              {coords ? <b style={{ color: "var(--ok)" }}>{t("ps.locReady")}</b> : <b style={{ color: "var(--warn)", fontWeight: 400 }}>{t("ps.locGetting")}</b>}
            </span>
            <span><Lock size={12} /> {t("ps.ownerPrivate")}</span>
          </p>
        )}
      </div>
    </div>
  );
}

function Thread({ incident }) {
  const { t } = useT();
  const items = [];
  if (incident.scanner_note) items.push({ who: "you", text: incident.scanner_note, at: incident.created_at });
  (incident.messages || []).forEach((m) => items.push({ who: m.from === "owner" ? "owner" : "you", text: m.text, at: m.at }));
  if (!items.length) return null;
  return (
    <div className="glass card-pad ps-thread" style={{ padding: 14, marginTop: 14 }} data-testid="scan-thread">
      {items.map((m, i) => (
        <div key={i} className={`ps-bubble ${m.who === "owner" ? "ps-bubble-owner" : "ps-bubble-you"}`} data-testid={m.who === "owner" ? "scan-owner-message" : "scan-your-message"}>
          <span className="ps-bubble-who">{m.who === "owner" ? t("ps.f.owner") : t("ps.f.you")} · {hhmm(m.at)}</span>
          <div>{m.text}</div>
        </div>
      ))}
    </div>
  );
}

const STAR_WORDS = ["", "ps.f.star1", "ps.f.star2", "ps.f.star3", "ps.f.star4", "ps.f.star5"];

function Stars({ value, onPick, size = 40 }) {
  const { t } = useT();
  return (
    <div role={onPick ? "radiogroup" : "img"} aria-label={onPick ? t("ps.f.rateUs") : t("ps.f.starsOf", { n: value })} style={{ display: "flex", gap: 4, justifyContent: "center" }}>
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= value;
        const icon = <Star size={size} fill={on ? "#f5a524" : "none"} color={on ? "#d98a0b" : "var(--muted)"} strokeWidth={1.6} />;
        return onPick ? (
          <button key={n} type="button" role="radio" aria-checked={n === value} aria-label={t("ps.f.nStars", { n })}
            onClick={() => onPick(n)} className="ps-star" data-testid={`feedback-star-${n}`}>{icon}</button>
        ) : <span key={n} aria-hidden="true">{icon}</span>;
      })}
    </div>
  );
}

function ChatOnWhatsApp({ number }) {
  const { t } = useT();
  if (!number) return null;
  return (
    <div className="glass card-pad center ps-wa" style={{ padding: 20, marginTop: 14 }} data-testid="scan-whatsapp-card">
      <span className="ps-wa-icon"><MessageCircle size={26} color="#fff" /></span>
      <div style={{ fontSize: 17, fontWeight: 800, marginTop: 8 }}>{t("ps.f.talkTitle")}</div>
      <p className="muted" style={{ fontSize: 13.5, lineHeight: 1.5, margin: "6px 0 12px" }}>{t("ps.f.talkSub")}</p>
      <a className="btn btn-block ps-wa-btn" href={`https://wa.me/${number}?text=${encodeURIComponent(t("ps.f.waText"))}`} target="_blank" rel="noopener noreferrer" data-testid="scan-chat-whatsapp">
        <MessageCircle size={18} /> {t("ps.f.chatWa")}
      </a>
      <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>{t("ps.f.waNote")}</p>
    </div>
  );
}

// Solved → "Are you satisfied?" Yes → stars, No → what went wrong → Send → thanks + WhatsApp.
function Solved({ incident, ft, onClose }) {
  const { t } = useT();
  const [satisfied, setSatisfied] = useState(null);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState(null);
  const [chat, setChat] = useState("");
  useEffect(() => {
    api.get("/public/app-config").then((r) => setChat(waNumber(r.data?.whatsapp_chat))).catch(() => {});
  }, []);
  const send = async () => {
    setBusy(true); setErr("");
    try {
      await api.post(`/public/incident/${incident.id}/feedback`, {
        ft, satisfied, stars: satisfied ? stars : null, comment: comment.trim() || null,
      });
      setSent({ satisfied, stars });
    } catch (e) { setErr(e?.response?.data?.detail || t("ps.f.sendFailed")); } finally { setBusy(false); }
  };
  const done = sent || incident.feedback_done;
  const who = incident.resolved_by === "scanner" ? t("ps.f.solvedByYou", { time: hhmm(incident.resolved_at) })
    : incident.resolved_by === "owner" ? t("ps.f.solvedByOwner", { time: hhmm(incident.resolved_at) }) : t("ps.resolvedSub");

  if (done) {
    return (
      <div data-testid="scan-feedback-thanks">
        <div className="glass card-pad center" style={{ padding: 24 }}>
          {sent?.satisfied && <Stars value={sent.stars} size={30} />}
          <h2 style={{ fontSize: 23, margin: "10px 0 6px" }}>{t("ps.f.thanksTitle")}</h2>
          <p className="muted" style={{ fontSize: 14 }}>
            {sent?.satisfied ? t("ps.f.thanksStars", { n: sent.stars }) : sent ? t("ps.f.thanksSorry") : t("ps.f.thanksPlain")}
          </p>
        </div>
        <ChatOnWhatsApp number={chat} />
        <button className="btn btn-ghost btn-block" style={{ marginTop: 14 }} onClick={onClose} data-testid="scan-feedback-close">{t("ps.f.close")}</button>
      </div>
    );
  }
  return (
    <div data-testid="incident-resolved">
      <div className="glass" style={{ padding: "12px 14px", borderRadius: 16, display: "flex", alignItems: "center", gap: 12 }}>
        <span className="ps-ok-dot" style={{ width: 44, height: 44 }}><CheckCircle2 size={26} color="#fff" /></span>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ fontSize: 20, margin: 0 }}>{t("ps.f.solvedTitle")}</h2>
          <p className="muted" style={{ fontSize: 13, lineHeight: 1.4, margin: "2px 0 0" }}>{who}</p>
        </div>
      </div>
      {ft ? (
        <div className="glass card-pad" style={{ padding: 14, marginTop: 10 }} data-testid="scan-feedback">
          <div style={{ fontSize: 16, fontWeight: 800, textAlign: "center", marginBottom: 12 }}>{t("ps.f.satisfied")}</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <button type="button" className={`ps-choice ${satisfied === true ? "ps-choice-yes" : ""}`} aria-pressed={satisfied === true}
              onClick={() => setSatisfied(true)} data-testid="feedback-yes">{t("ps.f.yes")}</button>
            <button type="button" className={`ps-choice ${satisfied === false ? "ps-choice-no" : ""}`} aria-pressed={satisfied === false}
              onClick={() => setSatisfied(false)} data-testid="feedback-no">{t("ps.f.no")}</button>
          </div>
          {satisfied === true && (
            <div style={{ borderTop: "1px solid var(--panel-brd)", marginTop: 14, paddingTop: 12, textAlign: "center" }}>
              {/* Happy with us: one tap takes the person straight to our WhatsApp. */}
              {chat && (
                <a className="btn btn-block ps-wa-btn" style={{ marginBottom: 12 }} href={`https://wa.me/${chat}?text=${encodeURIComponent(t("ps.f.waText"))}`}
                  target="_blank" rel="noopener noreferrer" onClick={() => { if (stars && !busy) send(); }} data-testid="feedback-yes-whatsapp">
                  <MessageCircle size={18} /> {t("ps.f.chatWa")}
                </a>
              )}
              <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>{t("ps.f.rateUs")}</div>
              <Stars value={stars} onPick={setStars} />
              <div className="muted" style={{ fontSize: 13, marginTop: 6, minHeight: 18 }} data-testid="feedback-star-label">
                {stars ? `${t("ps.f.starsOf", { n: stars })} · ${t(STAR_WORDS[stars])}` : ""}
              </div>
            </div>
          )}
          {satisfied === false && (
            <div style={{ marginTop: 14 }}>
              <label htmlFor="ps-feedback-comment" style={{ display: "block", fontSize: 14, fontWeight: 700, marginBottom: 6 }}>{t("ps.f.whatWrong")}</label>
              <textarea id="ps-feedback-comment" className="input" rows={3} value={comment} onChange={(e) => setComment(e.target.value.slice(0, 500))}
                style={{ width: "100%", resize: "vertical" }} data-testid="feedback-comment" />
            </div>
          )}
          {err && <p style={{ color: "var(--danger)", fontSize: 13, marginTop: 10 }} role="alert">{err}</p>}
          <button className="btn btn-primary btn-block" style={{ marginTop: 14 }} data-testid="feedback-send"
            disabled={busy || satisfied === null || (satisfied && !stars)} onClick={send}>
            {busy ? <Loader2 size={16} className="spin" /> : null} {t("ps.f.send")}
          </button>
        </div>
      ) : <ChatOnWhatsApp number={chat} />}
    </div>
  );
}

// Everything after "Alert owner".
export function AlertStatus({ incident, setIncident, ft, phone, setPhone, onCall, onClose, onReplay, refresh }) {
  const { t } = useT();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [confirmSolve, setConfirmSolve] = useState(false);
  const [phoneErr, setPhoneErr] = useState(false);
  const windowed = WINDOW_TYPES.includes(incident.type);
  const phase = incident.phase || (incident.status === "resolved" ? "resolved" : incident.owner_response === "coming" ? "coming" : "sent");

  if (phase === "resolved") return <Solved incident={incident} ft={ft} onClose={onClose} />;

  const run = async (key, fn) => {
    setBusy(key); setErr("");
    try { await fn(); } catch (e) { setErr(e?.response?.data?.detail || t("ps.couldNotSend")); } finally { setBusy(""); }
  };
  const needPhone = () => {
    const ok = cleanMobile(phone);
    setPhoneErr(!ok);
    return ok;
  };
  const alertAgain = () => {
    const ok = needPhone();
    if (!ok) return;
    run("again", async () => setIncident((await api.post(`/public/incident/${incident.id}/realert`, { scanner_phone: ok })).data));
  };
  const call = (video) => {
    const ok = needPhone();
    if (!ok) return;
    run(video ? "video" : "call", async () => {
      await api.post(`/public/incident/${incident.id}/phone`, { scanner_phone: ok });
      onCall(video);
    });
  };
  const solve = () => run("solve", async () => {
    setIncident((await api.post(`/public/incident/${incident.id}/resolve`, { ft })).data);
    setConfirmSolve(false);
  });

  const events = incident.events || [];
  const lastOf = (kind) => [...events].reverse().find((e) => e.kind === kind);
  const ownerMsgs = (incident.messages || []).filter((m) => m.from === "owner");
  const lastOwner = ownerMsgs[ownerMsgs.length - 1];
  const moreTime = events.filter((e) => e.kind === "more_time" && toDate(e.at) >= toDate(lastOf("coming")?.at || incident.created_at));

  const solvedButton = ft ? (
    confirmSolve ? (
      <div className="glass card-pad center" style={{ padding: 16, marginTop: 14 }} data-testid="scan-solve-confirm">
        <div style={{ fontWeight: 800, marginBottom: 10 }}>{t("ps.f.isSolved")}</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <button className="btn btn-primary" disabled={busy === "solve"} onClick={solve} data-testid="scan-solve-yes">
            {busy === "solve" ? <Loader2 size={16} className="spin" /> : <CheckCircle2 size={16} />} {t("ps.f.yesSolved")}
          </button>
          <button className="btn btn-ghost" onClick={() => setConfirmSolve(false)} data-testid="scan-solve-no">{t("ps.f.notYet")}</button>
        </div>
      </div>
    ) : (
      <button className="btn btn-ghost btn-block ps-solve" style={{ marginTop: 14 }} onClick={() => setConfirmSolve(true)} data-testid="scan-problem-solved">
        <CheckCircle2 size={18} /> {t("ps.f.problemSolved")}
      </button>
    )
  ) : null;

  const errLine = err ? <p style={{ color: "var(--danger)", fontSize: 13, marginTop: 10, textAlign: "center" }} role="alert" data-testid="scan-flow-error">{err}</p> : null;

  // ----- other reasons (headlight, emergency, theft…): alert sent + call, as before
  if (!windowed) {
    return (
      <div data-testid="scan-waiting">
        {phase === "coming" ? (
          <div className="glass card-pad center" style={{ padding: 28 }} data-testid="owner-coming">
            <CheckCircle2 size={52} color="var(--ok)" />
            <h2 style={{ fontSize: 23, margin: "10px 0 6px" }}>{t("ps.ownerComing")}</h2>
            <p className="muted">{t("ps.ownerComingSub2")}</p>
          </div>
        ) : (
          <div className="glass card-pad center" style={{ padding: 28 }} data-testid="alert-sent">
            <BellRing size={46} color="var(--warn)" />
            <h2 style={{ fontSize: 23, margin: "10px 0 6px" }}>{t("ps.ownerAlerted")}</h2>
            <p className="muted">{t("ps.notified")}</p>
          </div>
        )}
        <Thread incident={incident} />
        <div style={{ display: "grid", gap: 10, marginTop: 14 }}>
          <button className="big-action" style={{ background: "linear-gradient(100deg,#b3122f,#e92546)" }} onClick={() => onCall(false)} data-testid="waiting-call-owner-btn">
            <Phone size={24} /> {t("ps.callNow")}
          </button>
          <button className="big-action" style={{ background: "linear-gradient(100deg,#1d4ed8,#2563eb)" }} onClick={() => onCall(true)} data-testid="waiting-videocall-owner-btn">
            <Video size={24} /> {t("ps.videoCall")}
          </button>
        </div>
        {solvedButton}
        {errLine}
      </div>
    );
  }

  // ----- wrong parking / blocking
  return (
    <div data-testid="scan-waiting">
      {phase === "waiting" && (
        <>
          <div className="glass card-pad center" style={{ padding: 22 }} data-testid="alert-sent">
            <CountdownRing expiresAt={incident.expires_at} minutesLeft={incident.minutes_left} total={incident.window_seconds}
              label={t("ps.f.leftToReply")} onDone={refresh} />
            <h2 style={{ fontSize: 24, margin: "0 0 6px" }}>{incident.realerts_used ? t("ps.f.alertedAgain") : t("ps.ownerAlerted")}</h2>
            <p className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>{t("ps.f.twoMinutes")}</p>
          </div>
          <div className="glass card-pad ps-steps" style={{ padding: 14, marginTop: 14 }} data-testid="scan-timeline">
            {events.filter((e) => e.kind === "alert" || e.kind === "realert").map((e, i) => (
              <div key={i} className="ps-step ps-step-done">
                <CheckCircle2 size={16} /><span>{e.kind === "alert" ? t("ps.f.evAlert") : t("ps.f.evRealert", { n: e.n })}</span><span className="muted">{hhmm(e.at)}</span>
              </div>
            ))}
            <div className="ps-step ps-step-wait"><span className="ps-dot" /><span>{t("ps.f.evWaiting")}</span></div>
          </div>
        </>
      )}

      {phase === "coming" && (
        <div className="glass card-pad center" style={{ padding: 22 }} data-testid="owner-coming">
          <span className="pill pill-ok">{t("ps.f.repliedAt", { time: hhmm(lastOf("coming")?.at) })}</span>
          <h2 style={{ fontSize: 23, margin: "10px 0 4px" }} data-testid="owner-coming-title">{t("ps.f.comingIn", { n: incident.eta_minutes || 10 })}</h2>
          {moreTime.length > 0 && (
            <p className="ps-iconline" style={{ fontSize: 13, fontWeight: 700, color: "var(--warn)", margin: "0 0 4px" }} data-testid="owner-more-time">
              <Clock size={13} /> <span>{t("ps.f.askedMore", { n: moreTime[moreTime.length - 1].minutes })}</span>
            </p>
          )}
          <CountdownRing expiresAt={incident.expires_at} minutesLeft={incident.minutes_left} total={incident.window_seconds}
            tone="green" label={t("ps.f.untilArrival")} onDone={refresh} />
          <p className="muted" style={{ fontSize: 13.5 }}>{t("ps.f.expectedBy", { time: hhmm(incident.expires_at) })}</p>
          <button className="btn btn-ghost btn-sm" onClick={onReplay} data-testid="owner-coming-replay" style={{ marginTop: 10 }}><Volume2 size={15} /> {t("ps.playAgain")}</button>
        </div>
      )}

      {(phase === "no_reply" || phase === "late" || phase === "cant") && (
        <>
          <div className="glass card-pad" style={{ padding: 18, display: "flex", gap: 12, alignItems: "flex-start" }} data-testid={`scan-phase-${phase}`}>
            <span className="ps-warn-dot"><AlertTriangle size={20} color="#fff" /></span>
            <div>
              <h2 style={{ fontSize: 20, margin: "0 0 4px" }}>{t(`ps.f.${phase}Title`)}</h2>
              <p className="muted" style={{ fontSize: 13.5, lineHeight: 1.5 }}>{t(`ps.f.${phase}Sub`, { n: incident.eta_minutes || 10 })}</p>
            </div>
          </div>
          {lastOwner && (
            <div className="glass card-pad" style={{ padding: 14, marginTop: 14 }} data-testid="scan-last-owner-message">
              <span className="muted" style={{ fontSize: 12 }}>{t("ps.f.lastOwner", { time: hhmm(lastOwner.at) })}</span>
              <div style={{ fontWeight: 600, marginTop: 4 }}>{lastOwner.text}</div>
            </div>
          )}
          <div className="glass card-pad" style={{ padding: 16, marginTop: 14 }} data-testid="scan-again-block">
            <label htmlFor="ps-again-phone" style={{ display: "block", fontSize: 14, fontWeight: 700, marginBottom: 6 }}>
              {t("ps.yourMobile")} <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <input id="ps-again-phone" className="input" type="tel" inputMode="tel" autoComplete="tel" required value={phone}
              onChange={(e) => { setPhone(e.target.value.replace(/[^\d+ ]/g, "").slice(0, 16)); setPhoneErr(false); }}
              aria-invalid={phoneErr} style={{ width: "100%", borderColor: phoneErr ? "var(--danger)" : undefined }} data-testid="scan-again-phone" />
            <p style={{ fontSize: 12, marginTop: 6, color: phoneErr ? "var(--danger)" : "var(--muted)" }}>
              {phoneErr ? t("ps.f.phoneBad") : t("ps.f.phoneWhy")}
            </p>
            <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
              <button className="btn btn-primary btn-block" style={{ minHeight: 52, fontSize: 16 }} data-testid="scan-alert-again"
                disabled={!!busy || incident.realerts_left <= 0 || incident.realert_wait_seconds > 0} onClick={alertAgain}>
                {busy === "again" ? <Loader2 size={18} className="spin" /> : <BellRing size={18} />} {t("ps.f.alertAgain")}
                <span className="ps-count">{incident.realerts_left > 0 ? t("ps.f.leftOf", { n: incident.realerts_left }) : t("ps.f.noneLeft")}</span>
              </button>
              <button className="btn btn-block ps-call" style={{ minHeight: 52, fontSize: 16 }} disabled={!!busy} onClick={() => call(false)} data-testid="scan-call-owner">
                {busy === "call" ? <Loader2 size={18} className="spin" /> : <PhoneCall size={18} />} {t("ps.f.callOwner")}
              </button>
              <button className="btn btn-ghost btn-block" disabled={!!busy} onClick={() => call(true)} data-testid="scan-videocall-owner">
                <Video size={17} /> {t("ps.videoCall")}
              </button>
            </div>
          </div>
          <p className="muted center" style={{ fontSize: 12, marginTop: 10 }} data-testid="scan-again-rule">
            {incident.realert_wait_seconds > 0 && incident.realerts_left > 0
              ? t("ps.f.waitSeconds", { n: incident.realert_wait_seconds })
              : incident.realerts_left > 0 ? t("ps.f.againRule") : t("ps.f.againDone")}
          </p>
        </>
      )}

      {phase !== "no_reply" && phase !== "late" && phase !== "cant" && <Thread incident={incident} />}
      {phase === "waiting" && (
        <p className="muted ps-iconline" style={{ fontSize: 12.5, marginTop: 12 }}><Clock size={13} /> <span>{t("ps.f.keepOpen")}</span></p>
      )}
      {phase === "coming" && (
        <p className="muted center" style={{ fontSize: 12.5, marginTop: 12 }}>{t("ps.f.comingNote")}</p>
      )}
      {solvedButton}
      {errLine}
    </div>
  );
}
