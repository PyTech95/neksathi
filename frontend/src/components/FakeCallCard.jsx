// Fake call: the phone "rings" like a real call a little later, so a person can
// leave a place or a talk that feels wrong. Nothing is sent anywhere; it is a
// screen and a ringtone. The app has to stay open while waiting. The call screen
// is put on <body> so it covers the whole phone (a card cannot hold a full screen).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Capacitor } from "@capacitor/core";
import { Phone, PhoneOff, PhoneIncoming, User } from "lucide-react";
import NekNative from "@/lib/neknative";
import { makeRingtone, vibrate, stopVibrate } from "@/lib/rtc";
import { useT } from "@/lib/i18n";
import { useFoldActive } from "@/components/Fold";

const DELAYS = [10, 60, 300];
const isNative = () => { try { return Capacitor.isNativePlatform(); } catch { return false; } };
const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

export default function FakeCallCard() {
  const { t } = useT();
  const [name, setName] = useState(() => { try { return localStorage.getItem("ns_fake_caller") || ""; } catch { return ""; } });
  const [delay, setDelay] = useState(10);
  const [stage, setStage] = useState("idle");       // idle | waiting | ringing | talking
  const [left, setLeft] = useState(0);
  const [talk, setTalk] = useState(0);
  const ring = useRef(null);
  const vib = useRef(null);
  const caller = name.trim() || t("fake.defaultName");

  const stopRing = () => {
    if (ring.current) { try { ring.current.stop(); } catch { /* ignore */ } ring.current = null; }
    if (vib.current) { clearInterval(vib.current); vib.current = null; }
    try { stopVibrate(); } catch { /* ignore */ }
  };
  const startRing = () => {
    const web = () => {
      let tone = "classic";
      try { tone = localStorage.getItem("nk_ringtone") || "classic"; } catch { /* ignore */ }
      try { ring.current = makeRingtone(tone); ring.current.start(); } catch { /* no sound: the screen still shows */ }
      try { vibrate([500, 300, 500]); vib.current = setInterval(() => vibrate([500, 300, 500]), 1500); } catch { /* ignore */ }
    };
    if (isNative()) {
      const mine = { stop() { NekNative.stopCallRing().catch(() => {}); } };
      ring.current = mine;
      NekNative.startCallRing().catch(() => { if (ring.current === mine) web(); });
      return;
    }
    web();
  };
  useEffect(() => () => stopRing(), []);

  useEffect(() => {
    if (stage !== "waiting") return undefined;
    if (left <= 0) { setStage("ringing"); startRing(); return undefined; }
    const id = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [stage, left]);      // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (stage !== "talking") return undefined;
    const id = setInterval(() => setTalk((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [stage]);

  useFoldActive(stage !== "idle");         // on the Safety page: its row shows "On" and opens
  const begin = () => { try { localStorage.setItem("ns_fake_caller", name.trim()); } catch { /* fine */ } setLeft(delay); setStage("waiting"); };
  const end = () => { stopRing(); setStage("idle"); setTalk(0); };
  const answer = () => { stopRing(); setTalk(0); setStage("talking"); };

  return (
    <div className="glass" style={{ padding: 18, borderRadius: 20, marginTop: 18 }} data-testid="fake-call-card">
      <div className="fold-head" style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <span style={{ width: 44, height: 44, borderRadius: 12, display: "grid", placeItems: "center", background: "rgba(59,130,246,.14)", color: "#2563eb", flex: "0 0 auto" }}><PhoneIncoming size={22} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <b style={{ fontSize: 15.5 }}>{t("fake.title")}</b>
          <div className="muted" style={{ fontSize: 13 }}>{t("fake.sub")}</div>
        </div>
      </div>
      {stage === "waiting" ? (
        <div style={{ marginTop: 14, textAlign: "center" }} data-testid="fake-waiting">
          <div className="muted" style={{ fontSize: 13, fontWeight: 700 }}>{t("fake.comingIn")}</div>
          <div style={{ fontSize: 40, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{mmss(left)}</div>
          <div className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>{t("fake.keepOpen")}</div>
          <button type="button" className="btn btn-ghost btn-block" onClick={end} data-testid="fake-cancel">{t("common.cancel")}</button>
        </div>
      ) : (
        <>
          <input className="input" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder={t("fake.namePh")} aria-label={t("fake.namePh")} style={{ marginTop: 14 }} data-testid="fake-name" />
          <div role="radiogroup" aria-label={t("fake.when")} style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8, marginTop: 10 }}>
            {DELAYS.map((d) => (
              <button key={d} type="button" role="radio" aria-checked={delay === d} onClick={() => setDelay(d)} data-testid={`fake-delay-${d}`}
                style={{ minHeight: 46, borderRadius: 12, fontWeight: 800, fontSize: 14, cursor: "pointer", color: "var(--text)", background: "var(--bg-2)", border: delay === d ? "2px solid #e92546" : "1px solid var(--panel-brd)" }}>
                {d < 60 ? t("fake.sec", { n: d }) : t("stm.min", { n: d / 60 })}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 10, minHeight: 50 }} onClick={begin} data-testid="fake-start"><Phone size={17} /> {t("fake.start")}</button>
        </>
      )}

      {(stage === "ringing" || stage === "talking") && createPortal((
        <div role="dialog" aria-modal="true" aria-label={t("fake.incoming")} data-testid="fake-call-screen"
          style={{ position: "fixed", inset: 0, zIndex: 5000, background: "linear-gradient(180deg,#1b1f2a,#0c0e14)", color: "#fff", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between", padding: "calc(64px + env(safe-area-inset-top, 0px)) 24px calc(56px + env(safe-area-inset-bottom, 0px))" }}>
          <div style={{ textAlign: "center" }}>
            <div style={{ width: 112, height: 112, borderRadius: 56, margin: "0 auto 18px", background: "rgba(255,255,255,.12)", display: "grid", placeItems: "center" }}><User size={54} /></div>
            <div style={{ fontSize: 30, fontWeight: 800, overflowWrap: "anywhere" }} data-testid="fake-caller">{caller}</div>
            <div style={{ fontSize: 16, opacity: 0.8, marginTop: 6 }}>{stage === "ringing" ? t("fake.incoming") : mmss(talk)}</div>
          </div>
          <div style={{ display: "flex", gap: 56, alignItems: "center" }}>
            <button type="button" onClick={end} aria-label={stage === "ringing" ? t("fake.decline") : t("fake.end")} data-testid="fake-end"
              style={{ width: 76, height: 76, borderRadius: 38, border: 0, background: "#e5383b", color: "#fff", display: "grid", placeItems: "center", cursor: "pointer" }}><PhoneOff size={30} /></button>
            {stage === "ringing" && (
              <button type="button" onClick={answer} aria-label={t("fake.answer")} data-testid="fake-answer"
                style={{ width: 76, height: 76, borderRadius: 38, border: 0, background: "#22a55b", color: "#fff", display: "grid", placeItems: "center", cursor: "pointer" }}><Phone size={30} /></button>
            )}
          </div>
        </div>
      ), document.body)}
    </div>
  );
}
