// "Reach safely" timer. Pick a time before a trip; if "I am safe" is not tapped
// when it ends (plus two minutes), the server sends an SOS with the last known
// place to the family chosen for SOS. It works with the app closed and the
// phone switched off, because the server keeps the time.
import { useCallback, useEffect, useState } from "react";
import { Timer, ShieldCheck, Plus, Loader2 } from "lucide-react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";
import { getHere } from "@/lib/here";
import { useFoldActive } from "@/components/Fold";

const CHOICES = [15, 30, 60, 120];
const place = async () => (await getHere({ timeout: 6000 })) || {};
const clock = (s) => { const v = Math.max(0, Math.floor(s)); const h = Math.floor(v / 3600); const m = Math.floor((v % 3600) / 60); const x = String(v % 60).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`; };

export default function SafeTimerCard() {
  const { t } = useT();
  const [timer, setTimer] = useState(null);       // the server's answer
  const [mins, setMins] = useState(30);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ text: "", bad: false });
  const [now, setNow] = useState(Date.now());

  const load = useCallback(() => api.get("/me/safe-timer").then((r) => setTimer(r.data)).catch(() => setTimer({ active: false })), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!timer?.active) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [timer?.active]);

  const left = timer?.active ? (new Date(timer.ends_at).getTime() - now) / 1000 : 0;
  const alertIn = left + (timer?.grace_seconds || 120);
  // After the last second the server decides; ask it what happened.
  useEffect(() => {
    if (!timer?.active || alertIn > 0) return undefined;
    const id = setTimeout(load, 8000);
    return () => clearTimeout(id);
  }, [timer?.active, alertIn > 0, now, load]);      // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn, okText) => {
    setBusy(true); setMsg({ text: "", bad: false });
    try { const r = await fn(); if (r?.data) setTimer(r.data.ok ? { active: false } : r.data); if (okText) setMsg({ text: okText, bad: false }); }
    catch (e) { setMsg({ text: e?.response?.data?.detail || t("stm.failed"), bad: true }); }
    finally { setBusy(false); }
  };
  const start = () => run(async () => api.post("/me/safe-timer", { minutes: mins, note: note.trim() || undefined, ...(await place()) }));
  const safe = () => run(() => api.post("/me/safe-timer/safe"), t("stm.safeDone"));
  const more = () => run(async () => api.post("/me/safe-timer/more", { minutes: 15, ...(await place()) }));

  const over = timer?.active && left <= 0;
  useFoldActive(!!timer?.active);          // on the Safety page: its row shows "On" and opens
  return (
    <div className="glass" style={{ padding: 18, borderRadius: 20, marginTop: 18, border: over ? "2px solid #e92546" : undefined }} data-testid="safe-timer-card">
      <div className="fold-head" style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <span style={{ width: 44, height: 44, borderRadius: 12, display: "grid", placeItems: "center", background: "rgba(31,138,82,.14)", color: "#1f8a52", flex: "0 0 auto" }}><Timer size={22} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <b style={{ fontSize: 15.5 }}>{t("stm.title")}</b>
          <div className="muted" style={{ fontSize: 13 }}>{t("stm.sub")}</div>
        </div>
      </div>

      {!timer?.active ? (
        <>
          <div role="radiogroup" aria-label={t("stm.howLong")} style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8, marginTop: 14 }}>
            {CHOICES.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mins === m} onClick={() => setMins(m)} data-testid={`stm-${m}`}
                style={{ minHeight: 46, borderRadius: 12, fontWeight: 800, fontSize: 14, cursor: "pointer", color: "var(--text)", background: "var(--bg-2)", border: mins === m ? "2px solid #e92546" : "1px solid var(--panel-brd)" }}>
                {m < 60 ? t("stm.min", { n: m }) : t("stm.hr", { n: m / 60 })}
              </button>
            ))}
          </div>
          <input className="input" value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} placeholder={t("stm.notePh")} aria-label={t("stm.notePh")} style={{ marginTop: 10 }} data-testid="stm-note" />
          <button type="button" className="btn btn-primary btn-block" style={{ marginTop: 10, minHeight: 50 }} disabled={busy} onClick={start} data-testid="stm-start">
            {busy ? <Loader2 size={17} className="spin" /> : <Timer size={17} />} {t("stm.start")}
          </button>
          {timer?.last_alerted_at && <p style={{ fontSize: 13, margin: "10px 0 0", color: "var(--danger)", fontWeight: 700 }} data-testid="stm-alerted">{t("stm.wasAlerted", { time: new Date(timer.last_alerted_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })}</p>}
        </>
      ) : (
        <div style={{ marginTop: 14, textAlign: "center" }} data-testid="stm-running">
          <div className="muted" style={{ fontSize: 13, fontWeight: 700 }}>{over ? t("stm.timeUp") : t("stm.leftLabel")}</div>
          <div style={{ fontSize: 44, fontWeight: 800, lineHeight: 1.15, color: over ? "#e92546" : "var(--text)", fontVariantNumeric: "tabular-nums" }} data-testid="stm-clock">{clock(over ? alertIn : left)}</div>
          <div className="muted" style={{ fontSize: 13, marginBottom: 12 }}>{over ? t("stm.alertSoon") : t("stm.rule")}{timer.note ? ` · ${timer.note}` : ""}</div>
          <button type="button" className="btn btn-primary btn-block" style={{ minHeight: 56, fontSize: 17, background: "#1f8a52", boxShadow: "none" }} disabled={busy} onClick={safe} data-testid="stm-safe">
            {busy ? <Loader2 size={18} className="spin" /> : <ShieldCheck size={19} />} {t("stm.safe")}
          </button>
          <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 10 }} disabled={busy} onClick={more} data-testid="stm-more"><Plus size={16} /> {t("stm.more")}</button>
        </div>
      )}
      {msg.text && <p style={{ fontSize: 13, margin: "10px 0 0", color: msg.bad ? "var(--danger)" : "#1f8a52", fontWeight: 700 }} role="status" data-testid="stm-msg">{msg.text}</p>}
    </div>
  );
}
