// "Alert sound" chooser for a vehicle, tag or safe zone: the phone's normal
// sound, one of the built-in tones, or the customer's own sound from a file on
// the phone. Every choice can be played first.
import { useEffect, useState } from "react";
import { Bell, Play, Square, Music, Upload, Check, Loader2 } from "lucide-react";
import { useT } from "@/lib/i18n";
import BottomSheet from "@/components/BottomSheet";
import { BUILT_IN, soundOf, pickOwnSound, playSound, stopSound, isNativeApp, ownSoundOnThisPhone } from "@/lib/alertSound";

export function soundLabel(t, sound) {
  const s = soundOf(sound);
  if (s.ringtone === "custom") return s.ringtone_name || t("snd.own");
  return t(`snd.${s.ringtone}`);
}

export default function AlertSoundPicker({ value, onChange, title, testid = "sound", hint }) {
  const { t } = useT();
  const cur = soundOf(value);
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ ok: "", err: "" });
  const [here, setHere] = useState(null);           // is the own sound on this phone?
  const native = isNativeApp();

  useEffect(() => {
    let live = true;
    if (cur.ringtone === "custom") ownSoundOnThisPhone(cur.ringtone_channel).then((v) => { if (live) setHere(v); });
    else setHere(null);
    return () => { live = false; };
  }, [cur.ringtone, cur.ringtone_channel]);
  useEffect(() => () => stopSound(), []);

  const close = () => { stopSound(); setPlaying(""); setOpen(false); };
  const preview = async (id, sound) => {
    if (playing === id) { stopSound(); setPlaying(""); return; }
    setPlaying(id);
    const ok = await playSound(sound);
    if (!ok) setPlaying("");
    else setTimeout(() => setPlaying((p) => (p === id ? "" : p)), 15000);
  };
  const choose = async (sound) => {
    setMsg({ ok: "", err: "" });
    setBusy(true);
    try { await onChange(sound); } catch (e) { setMsg({ ok: "", err: e?.message || t("snd.saveFail") }); } finally { setBusy(false); }
  };
  const pickOwn = async () => {
    setMsg({ ok: "", err: "" });
    stopSound(); setPlaying("");
    setBusy(true);
    const r = await pickOwnSound();
    setBusy(false);
    if (!r.ok) {
      if (r.reason !== "cancelled") setMsg({ ok: "", err: t(`snd.err.${r.reason}`) });
      return;
    }
    await choose(r.sound);
    setHere(true);
    setMsg({ ok: r.cut ? t("snd.cut") : t("snd.saved"), err: "" });
    preview("custom", r.sound);
  };

  return (
    <div className="ns-field" data-testid={`${testid}-picker`}>
      <label style={{ display: "flex", alignItems: "center", gap: 6 }}><Bell size={14} /> {title || t("snd.title")}</label>
      <button type="button" className="ns-radio" style={{ minHeight: 52 }} onClick={() => { setMsg({ ok: "", err: "" }); setOpen(true); }} data-testid={`${testid}-open`}>
        <span className={`ns-tile ${cur.ringtone === "custom" ? "tone-violet" : "tone-red"}`} style={{ width: 36, height: 36, borderRadius: 10 }}>{cur.ringtone === "custom" ? <Music size={17} /> : <Bell size={17} />}</span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: "block", fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} data-testid={`${testid}-current`}>{soundLabel(t, cur)}</span>
          {cur.ringtone === "custom" && here === false && <span style={{ display: "block", fontSize: 12, color: "var(--warn)" }}>{t("snd.otherPhone")}</span>}
        </span>
        <span className="ns-link">{t("snd.change")}</span>
      </button>
      {hint && <span className="ns-sub" style={{ fontSize: 12 }}>{hint}</span>}

      <BottomSheet open={open} onClose={close} title={title || t("snd.title")}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 8 }} role="radiogroup" aria-label={title || t("snd.title")}>
          {BUILT_IN.map((id) => {
            const on = cur.ringtone === id;
            return (
              <div key={id} className="ns-row" style={{ gap: 8 }}>
                <button type="button" className="ns-radio" role="radio" aria-checked={on} disabled={busy} style={{ flex: 1 }}
                  onClick={() => { choose({ ringtone: id, ringtone_channel: null, ringtone_name: null }); if (id !== "default" || native) preview(id, { ringtone: id }); }} data-testid={`${testid}-opt-${id}`}>
                  <span className="ns-dot" />
                  <span style={{ flex: 1 }}><b>{t(`snd.${id}`)}</b>{id === "default" && <span className="ns-sub" style={{ display: "block", fontSize: 12 }}>{t("snd.defaultSub")}</span>}</span>
                </button>
                {(id !== "default" || native) && (
                  <button type="button" className="ns-iconbtn" style={{ border: "1px solid var(--panel-brd)", borderRadius: 14, width: 52, height: 52 }} aria-label={playing === id ? t("snd.stop") : t("snd.play")} onClick={() => preview(id, { ringtone: id })} data-testid={`${testid}-play-${id}`}>
                    {playing === id ? <Square size={16} /> : <Play size={17} />}
                  </button>
                )}
              </div>
            );
          })}

          <div style={{ borderTop: "1px solid var(--panel-brd)", margin: "6px 0 2px" }} />
          <div className="ns-row" style={{ gap: 8 }}>
            <button type="button" className="ns-radio" role="radio" aria-checked={cur.ringtone === "custom"} disabled={busy || !native} style={{ flex: 1, opacity: native ? 1 : 0.6 }} onClick={pickOwn} data-testid={`${testid}-opt-own`}>
              <span className="ns-tile tone-violet" style={{ width: 36, height: 36, borderRadius: 10 }}>{busy ? <Loader2 size={17} className="spin" /> : <Upload size={17} />}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <b style={{ display: "block" }}>{t("snd.own")}</b>
                <span className="ns-sub" style={{ display: "block", fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {!native ? t("snd.ownAppOnly") : cur.ringtone === "custom" ? `${cur.ringtone_name || t("snd.own")} · ${t("snd.tapToChange")}` : t("snd.ownSub")}
                </span>
              </span>
              {cur.ringtone === "custom" && <Check size={18} color="#1f8a52" />}
            </button>
            {cur.ringtone === "custom" && native && (
              <button type="button" className="ns-iconbtn" style={{ border: "1px solid var(--panel-brd)", borderRadius: 14, width: 52, height: 52 }} aria-label={playing === "custom" ? t("snd.stop") : t("snd.play")} onClick={() => preview("custom", cur)} data-testid={`${testid}-play-own`}>
                {playing === "custom" ? <Square size={16} /> : <Play size={17} />}
              </button>
            )}
          </div>
          {msg.ok && <div className="ns-ok" style={{ padding: 10, borderRadius: 12, fontSize: 13, fontWeight: 700 }} role="status" data-testid={`${testid}-ok`}>{msg.ok}</div>}
          {msg.err && <div className="ns-bad" style={{ padding: 10, borderRadius: 12, fontSize: 13, fontWeight: 700 }} role="alert" data-testid={`${testid}-err`}>{msg.err}</div>}
          <div className="ns-sub" style={{ fontSize: 12, lineHeight: 1.45 }}>{t("snd.note")}</div>
          <button type="button" className="ns-btn ns-btn-block" onClick={close} data-testid={`${testid}-done`}>{t("snd.done")}</button>
        </div>
      </BottomSheet>
    </div>
  );
}
