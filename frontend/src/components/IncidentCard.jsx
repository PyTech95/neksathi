import { useEffect, useState } from "react";
import { ParkingCircle, Siren, ShieldAlert, Check, X, CheckCircle2, Clock, MapPin, Phone, Ban, Lightbulb, DoorOpen, AlertTriangle, MessageSquare, Key, Bike, Package, ChevronDown, Send, Loader2 } from "lucide-react";
import { useT } from "@/lib/i18n";

// `label` is the English fallback; `lkey` is the translation key (rtype.*).
export const INCIDENT_META = {
  wrong_parking: { icon: <ParkingCircle size={18} />, color: "#f5a524", label: "Wrong parking", lkey: "rtype.wrong_parking" },
  vehicle_blocking: { icon: <Ban size={18} />, color: "#fb923c", label: "Vehicle blocking", lkey: "rtype.vehicle_blocking" },
  headlight_on: { icon: <Lightbulb size={18} />, color: "#eab308", label: "Headlight ON", lkey: "rtype.headlight_on" },
  door_open: { icon: <DoorOpen size={18} />, color: "#e92546", label: "Door / window open", lkey: "rtype.door_open" },
  keys_left: { icon: <Key size={18} />, color: "#f59e0b", label: "Keys left", lkey: "rtype.keys_left" },
  bike_fallen: { icon: <Bike size={18} />, color: "#f97316", label: "Bike fallen", lkey: "rtype.bike_fallen" },
  load_problem: { icon: <Package size={18} />, color: "#f59e0b", label: "Load / cargo", lkey: "rtype.load_problem" },
  emergency: { icon: <Siren size={18} />, color: "#ff3b5c", label: "Emergency", lkey: "rtype.emergency" },
  vehicle_damage: { icon: <AlertTriangle size={18} />, color: "#f97316", label: "Vehicle damage", lkey: "rtype.vehicle_damage" },
  other: { icon: <MessageSquare size={18} />, color: "#ff4d67", label: "Other", lkey: "rtype.other" },
  accident: { icon: <Siren size={18} />, color: "#ff3b5c", label: "Accident", lkey: "rtype.accident" },
  theft: { icon: <ShieldAlert size={18} />, color: "#ff4d67", label: "Theft / suspicious", lkey: "rtype.theft" },
};

// Translate a reason type / incident status, falling back to the raw value.
export const metaLabel = (t, m) => (m && m.lkey ? t(m.lkey) : (m && m.label) || "");
const statusText = (t, s) => { const v = t("istatus." + s); return v === "istatus." + s ? s : v; };

export const ETA_CHOICES = [2, 5, 10, 15, 30];
const WINDOWED = ["wrong_parking", "vehicle_blocking"];
const QUICK = ["inc.f.q1", "inc.f.q2", "inc.f.q3"];

const toMs = (v) => {
  if (!v) return NaN;
  const s = String(v);
  return new Date(/([zZ]|[+-]\d{2}:?\d{2})$/.test(s) ? s : `${s}Z`).getTime();
};
const hhmm = (v) => {
  const ms = toMs(v);
  return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
};
const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

// Seconds until the alert's timer ends, ticking every second while it runs.
function useSecondsLeft(it, live) {
  const calc = () => {
    const ms = toMs(it.expires_at);
    if (Number.isFinite(ms)) return Math.max(0, Math.round((ms - Date.now()) / 1000));
    return Number.isFinite(it.seconds_left) ? it.seconds_left : (it.minutes_left || 0) * 60;
  };
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    setLeft(calc());
    if (!live) return undefined;
    const tmr = setInterval(() => setLeft(calc()), 1000);
    return () => clearInterval(tmr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [it.expires_at, it.seconds_left, it.minutes_left, live]);
  return left;
}

// Where the alert stands (newer servers send `phase`; older ones only `status`).
function phaseOf(it, left) {
  if (it.resolved) return "resolved";
  const windowed = WINDOWED.includes(it.type);
  if (it.phase) {
    if (!windowed) return it.phase;
    if (it.phase === "waiting" && left === 0) return "no_reply";
    if (it.phase === "coming" && left === 0) return "late";
    return it.phase;
  }
  if (it.owner_response === "coming") return windowed && left === 0 ? "late" : "coming";
  if (it.owner_response === "cant") return "cant";
  if (!windowed) return "sent";
  return left > 0 ? "waiting" : "no_reply";
}

function eventText(t, e) {
  const who = e.by && e.by !== "owner" && e.by !== "scanner" ? e.by : t("inc.f.you");
  switch (e.kind) {
    case "alert": return t("inc.f.evAlert");
    case "realert": return t("inc.f.evRealert", { n: e.n || 1 });
    case "coming": return t("inc.f.evComing", { who, n: e.minutes || 10 });
    case "more_time": return t("inc.f.evMore", { who, n: e.minutes || 10 });
    case "cant": return t("inc.f.evCant", { who });
    case "resolved": return e.by === "scanner" ? t("inc.f.evSolvedScanner") : t("inc.f.evSolved");
    default: return e.kind;
  }
}

// A QR-scan incident as a collapsible card: a compact header (tap to expand) and,
// when open, the captured photos, location and the owner's response buttons.
// Used by both the Incidents page and the Alert feed so they stay identical.
// onRespond(id, "coming" | "cant", minutes) · onExtend(id, minutes) · onMessage(id, text) · onResolve(id)
export default function IncidentCard({ incident: it, isOpen, onToggle, onRespond, onResolve, onExtend, onMessage }) {
  const { t } = useT();
  const m = INCIDENT_META[it.type] || INCIDENT_META.wrong_parking;
  const windowed = WINDOWED.includes(it.type);
  const left = useSecondsLeft(it, !it.resolved && windowed);
  const phase = phaseOf(it, left);
  const [eta, setEta] = useState(10);
  const [more, setMore] = useState(5);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const run = async (key, fn) => {
    setBusy(key); setErr("");
    try { await fn(); } catch (e) { setErr(e?.response?.data?.detail || t("inc.f.failed")); } finally { setBusy(""); }
  };
  const sendMsg = (msg) => {
    const v = (msg || "").trim();
    if (!v || !onMessage) return;
    run("msg", async () => { await onMessage(it.id, v); setText(""); });
  };

  const pill = {
    waiting: { text: t("inc.f.replyIn", { time: clock(left) }), bg: "rgba(255,59,92,.14)", fg: "var(--danger)" },
    coming: { text: t("inc.f.onWay", { time: clock(left) }), bg: "var(--ok-dim)", fg: "var(--ok)" },
    no_reply: { text: t("inc.f.noReply"), bg: "var(--warn-dim)", fg: "var(--warn)" },
    late: { text: t("inc.f.timeOver"), bg: "var(--warn-dim)", fg: "var(--warn)" },
    cant: { text: t("inc.f.cantCome"), bg: "var(--warn-dim)", fg: "var(--warn)" },
    resolved: { text: it.resolved_by === "scanner" ? t("inc.f.solvedByScanner") : t("inc.f.solved"), bg: "rgba(233,37,70,.14)", fg: "var(--accent)" },
  }[phase];

  const thread = [];
  if (it.scanner_note) thread.push({ who: "scanner", text: it.scanner_note, at: it.created_at });
  (it.messages || []).forEach((x) => thread.push({ who: x.from === "owner" ? "you" : "scanner", text: x.text, at: x.at }));

  return (
    <div className="glass" style={{ borderRadius: 16, overflow: "hidden", borderColor: isOpen ? "rgba(233,37,70,.45)" : undefined }} data-testid={`incident-${it.id}`}>
      {/* Collapsed header — tap to expand / collapse */}
      <button type="button" onClick={onToggle} data-testid={`incident-head-${it.id}`}
        style={{ width: "100%", display: "flex", gap: 12, alignItems: "center", padding: "13px 14px", background: "none", border: "none", cursor: "pointer", color: "var(--text)", textAlign: "left" }}>
        <span className="alert-ico" style={{ background: `${m.color}22`, color: m.color, flexShrink: 0 }}>{m.icon}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{metaLabel(t, m)} · {it.number_plate}</div>
          <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 5, flexWrap: "wrap" }}>
            {pill && windowed ? (
              <span className="pill" style={{ background: pill.bg, color: pill.fg }} data-testid={`incident-phase-${it.id}`}>
                {(phase === "waiting" || phase === "coming") && <Clock size={11} />} {pill.text}
              </span>
            ) : (
              <span className="pill" style={{ background: it.resolved ? "rgba(233,37,70,.14)" : `${m.color}22`, color: it.resolved ? "var(--accent)" : m.color }}>{it.resolved && pill ? pill.text : statusText(t, it.status)}</span>
            )}
            {it.realerts_used > 0 && !it.resolved && <span className="pill pill-warn" data-testid={`incident-realerts-${it.id}`}>{t("inc.f.alertedTimes", { n: it.realerts_used + 1 })}</span>}
          </div>
        </div>
        {it.evidence_photo_base64 && !isOpen && <img src={it.evidence_photo_base64} alt="" style={{ width: 38, height: 38, borderRadius: 9, objectFit: "cover", flexShrink: 0 }} />}
        <ChevronDown size={18} className="muted" style={{ transform: isOpen ? "rotate(180deg)" : "none", transition: "transform .2s ease", flexShrink: 0 }} />
      </button>

      {/* Expanded body — photos, location, respond buttons */}
      {isOpen && (
        <div style={{ padding: "2px 14px 16px", borderTop: "1px solid var(--panel-brd)" }}>
          {(it.evidence_photo_base64 || it.reporter_photo_base64) && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 12 }} data-testid={`incident-photos-${it.id}`}>
              {it.evidence_photo_base64 && (
                <a href={it.evidence_photo_base64} target="_blank" rel="noreferrer" data-testid={`incident-evidence-${it.id}`}>
                  <img src={it.evidence_photo_base64} alt="Vehicle" style={{ width: "100%", height: 120, objectFit: "cover", borderRadius: 12, border: "1px solid rgba(233,37,70,.4)" }} />
                  <span className="muted" style={{ display: "block", fontSize: 11.5, marginTop: 4, textAlign: "center" }}>{t("inc.vehiclePhoto")}</span>
                </a>
              )}
              {it.reporter_photo_base64 && (
                <a href={it.reporter_photo_base64} target="_blank" rel="noreferrer" data-testid={`incident-reporter-${it.id}`}>
                  <img src={it.reporter_photo_base64} alt="Reporter" style={{ width: "100%", height: 120, objectFit: "cover", borderRadius: 12, border: "1px solid rgba(245,165,36,.5)" }} />
                  <span className="muted" style={{ display: "block", fontSize: 11.5, marginTop: 4, textAlign: "center" }}>{t("inc.reporterPhoto")}</span>
                </a>
              )}
            </div>
          )}
          {it.scanner_lat != null ? (
            <a href={`https://maps.google.com/?q=${it.scanner_lat},${it.scanner_lng}`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-block btn-sm" style={{ marginTop: 12 }} data-testid={`incident-map-${it.id}`}><MapPin size={15} /> {t("inc.viewLocation")}</a>
          ) : (
            <div className="muted" style={{ fontSize: 12.5, marginTop: 12, display: "flex", alignItems: "center", gap: 6 }}><MapPin size={14} /> {t("inc.noLocation")}</div>
          )}
          {it.scanner_phone && <a href={`tel:${it.scanner_phone}`} className="btn btn-ghost btn-block btn-sm" style={{ marginTop: 10, color: "#ff5a74" }} data-testid={`incident-call-${it.id}`}><Phone size={14} /> {t("inc.callReporter")} · {it.scanner_phone}</a>}

          {/* Chat: what the person who scanned wrote + the family's messages */}
          {thread.length > 0 && (
            <div className="ps-thread" style={{ marginTop: 12 }} data-testid={`incident-thread-${it.id}`}>
              {thread.map((x, i) => (
                <div key={i} className={`ps-bubble ${x.who === "you" ? "ps-bubble-you" : "ps-bubble-owner"}`}>
                  <span className="ps-bubble-who">{x.who === "you" ? t("inc.f.you") : t("inc.f.scanner")} · {hhmm(x.at)}</span>
                  <div>{x.text}</div>
                </div>
              ))}
            </div>
          )}

          {/* Wrong parking / blocking: answer with minutes */}
          {windowed && !it.resolved && (phase === "waiting" || phase === "no_reply" || phase === "cant") && (
            <div style={{ marginTop: 14 }} data-testid={`incident-eta-${it.id}`}>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>{t("inc.f.comingIn")}</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 6 }} role="radiogroup" aria-label={t("inc.f.comingIn")}>
                {ETA_CHOICES.map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={eta === n} className={`ps-chip ${eta === n ? "ps-chip-on" : ""}`} style={{ padding: "6px 2px" }}
                    onClick={() => setEta(n)} data-testid={`eta-${n}-${it.id}`}>{t("inc.f.nMin", { n })}</button>
                ))}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.6fr) minmax(0, 1fr)", gap: 8, marginTop: 10 }}>
                <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => run("coming", () => onRespond(it.id, "coming", eta))} data-testid={`coming-${it.id}`}>
                  {busy === "coming" ? <Loader2 size={15} className="spin" /> : <Check size={15} />} {t("inc.f.comingBtn", { n: eta })}
                </button>
                {phase !== "cant" && (
                  <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => run("cant", () => onRespond(it.id, "cant"))} data-testid={`cant-${it.id}`}><X size={15} /> {t("inc.f.cant")}</button>
                )}
              </div>
            </div>
          )}

          {/* On the way: take more time */}
          {windowed && !it.resolved && (phase === "coming" || phase === "late") && (
            <div style={{ marginTop: 14 }} data-testid={`incident-more-${it.id}`}>
              <div style={{ fontSize: 13.5, fontWeight: 800 }}>{phase === "late" ? t("inc.f.lateTitle") : t("inc.f.onWayTitle")}</div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{t("inc.f.onWaySub", { n: it.eta_minutes || 10 })}</div>
              <label htmlFor={`more-${it.id}`} style={{ display: "block", fontSize: 13, fontWeight: 700, margin: "10px 0 6px" }}>{t("inc.f.needMore")}</label>
              <div style={{ display: "grid", gap: 8 }}>
                <select id={`more-${it.id}`} className="input" value={more} onChange={(e) => setMore(Number(e.target.value))} data-testid={`more-select-${it.id}`}>
                  {ETA_CHOICES.map((n) => <option key={n} value={n}>{t("inc.f.plusMin", { n })}</option>)}
                </select>
                <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => run("more", () => onExtend(it.id, more))} data-testid={`extend-${it.id}`}>
                  {busy === "more" ? <Loader2 size={15} className="spin" /> : <Clock size={15} />} {t("inc.f.sendMore", { n: more })}
                </button>
              </div>
            </div>
          )}

          {/* Other reasons: as before */}
          {!windowed && !it.resolved && (it.status === "alert_sent" || it.status === "no_response") && (
            <div style={{ display: "grid", gap: 8, marginTop: 14 }}>
              <button className="btn btn-primary btn-block btn-sm" disabled={!!busy} onClick={() => run("coming", () => onRespond(it.id, "coming"))} data-testid={`coming-${it.id}`}><Check size={15} /> {t("inc.coming")}</button>
              <button className="btn btn-ghost btn-block btn-sm" disabled={!!busy} onClick={() => run("cant", () => onRespond(it.id, "cant"))} data-testid={`cant-${it.id}`}><X size={15} /> {t("inc.cant")}</button>
            </div>
          )}

          {/* Message the person who scanned */}
          {onMessage && !it.resolved && (
            <div style={{ marginTop: 14 }} data-testid={`incident-msg-${it.id}`}>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>{t("inc.f.sendMsg")}</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {QUICK.map((k, i) => (
                  <button key={k} type="button" className="ps-chip" disabled={!!busy} onClick={() => sendMsg(t(k))} data-testid={`quick-${i}-${it.id}`}>{t(k)}</button>
                ))}
              </div>
              <form onSubmit={(e) => { e.preventDefault(); sendMsg(text); }} style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <label htmlFor={`msg-${it.id}`} className="sr-only">{t("inc.f.message")}</label>
                <input id={`msg-${it.id}`} className="input" value={text} maxLength={300} onChange={(e) => setText(e.target.value)}
                  placeholder={t("inc.f.writeMsg")} style={{ flex: 1, minWidth: 0 }} data-testid={`msg-input-${it.id}`} />
                <button type="submit" className="btn btn-primary btn-sm" aria-label={t("inc.f.sendAria")} disabled={!!busy || !text.trim()} data-testid={`msg-send-${it.id}`}>
                  {busy === "msg" ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
                </button>
              </form>
            </div>
          )}

          {err && <p style={{ color: "var(--danger)", fontSize: 12.5, marginTop: 10 }} role="alert">{err}</p>}

          {!it.resolved && (
            <button className="btn btn-ghost btn-block btn-sm" style={{ marginTop: 12 }} disabled={!!busy} onClick={() => run("solve", () => onResolve(it.id))} data-testid={`resolve-${it.id}`}>
              <CheckCircle2 size={15} color="#34d399" /> {windowed ? t("inc.f.markSolved") : t("inc.resolve")}
            </button>
          )}

          {/* What happened */}
          {(it.events || []).length > 1 && (
            <div style={{ marginTop: 14 }} data-testid={`incident-history-${it.id}`}>
              <div className="muted" style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".04em", marginBottom: 6 }}>{t("inc.f.history")}</div>
              {it.events.map((e, i) => (
                <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13, padding: "4px 0", borderTop: i ? "1px solid var(--panel-brd)" : "none" }}>
                  <span>{eventText(t, e)}</span><span className="muted" style={{ whiteSpace: "nowrap" }}>{hhmm(e.at)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
