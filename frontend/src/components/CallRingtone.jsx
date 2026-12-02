// "Call ringtone": what rings for an incoming Nek Sathi call. One setting:
// in the app it is the phone's ringtone, the Nek Sathi siren or the customer's
// own sound (a file on the phone), and it is used both with the app open and
// closed. On the website (no app) it is one of the in-browser tones or an
// uploaded file kept in this browser.
import { useEffect, useRef, useState } from "react";
import { Play, Square, Upload, Loader2, Check } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";
import BottomSheet from "@/components/BottomSheet";
import NekNative from "@/lib/neknative";
import { RINGTONES, makeRingtone } from "@/lib/rtc";
import { isNativeApp, getRingtone, setRingtone, pickCustomRingtone } from "@/lib/ringtone";
import { pickOwnSound, stopSound } from "@/lib/alertSound";

const lsGet = (k, d = null) => { try { return localStorage.getItem(k) ?? d; } catch (_) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (_) { return false; } };

// The name shown on the settings row.
export function useCallRingtoneLabel() {
  const { t } = useT();
  const { user } = useAuth();
  const [native, setNative] = useState(null);
  const load = () => { if (isNativeApp()) getRingtone().then(setNative).catch(() => {}); };
  useEffect(load, []);
  if (isNativeApp()) {
    const m = native?.mode || "default";
    return { label: m === "custom" ? (native?.title || t("snd.own")) : m === "siren" ? t("snd.callSiren") : t("snd.callDefault"), reload: load };
  }
  const id = user?.notify_prefs?.ringtone || lsGet("nk_ringtone", "classic");
  return { label: id === "custom" ? lsGet("nk_custom_ringtone_name", t("snd.own")) : (RINGTONES.find((r) => r.id === id)?.name || "Classic"), reload: load };
}

function Option({ on, title, sub, onPick, playing, onPlay, busy, testid, icon }) {
  return (
    <div className="ns-row" style={{ gap: 8 }}>
      <button type="button" className="ns-radio" role="radio" aria-checked={on} onClick={onPick} disabled={busy} style={{ flex: 1, minWidth: 0 }} data-testid={testid}>
        {icon || <span className="ns-dot" />}
        <span style={{ flex: 1, minWidth: 0 }}>
          <b style={{ display: "block" }}>{title}</b>
          {sub && <span className="ns-sub" style={{ display: "block", fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sub}</span>}
        </span>
        {icon && on && <Check size={18} color="#1f8a52" />}
      </button>
      {onPlay && (
        <button type="button" className="ns-iconbtn" style={{ border: "1px solid var(--panel-brd)", borderRadius: 14, width: 52, height: 52 }} onClick={onPlay} aria-label={playing ? "Stop" : "Play"} data-testid={`${testid}-play`}>
          {playing ? <Square size={16} /> : <Play size={17} />}
        </button>
      )}
    </div>
  );
}

export default function CallRingtoneSheet({ open, onClose, onChanged }) {
  const { t } = useT();
  const { user, setUser } = useAuth();
  const native = isNativeApp();
  const [st, setSt] = useState(null);                // native choice {mode, uri, title}
  const [webTone, setWebTone] = useState(user?.notify_prefs?.ringtone || lsGet("nk_ringtone", "classic"));
  const [playing, setPlaying] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ ok: "", err: "" });
  const fileRef = useRef(null);
  const webPreview = useRef(null);

  const load = () => { if (native) getRingtone().then(setSt).catch(() => setSt({ mode: "default" })); };
  useEffect(() => { if (open) { load(); setMsg({ ok: "", err: "" }); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopAll = () => {
    stopSound();
    try { webPreview.current?.stop?.(); } catch (_) { /* ignore */ }
    webPreview.current = null;
    setPlaying("");
  };
  useEffect(() => () => stopAll(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { stopAll(); onClose(); };
  const done = () => { onChanged && onChanged(); };

  // ---- in the app (native)
  const playNative = async (id, args) => {
    if (playing === id) { stopAll(); return; }
    stopAll();
    try {
      const r = await NekNative.previewSound(args);
      if (r && r.played) { setPlaying(id); setTimeout(() => setPlaying((p) => (p === id ? "" : p)), 15000); }
    } catch (_) { /* older app */ }
  };
  const chooseNative = async (mode) => {
    setMsg({ ok: "", err: "" }); stopAll();
    if (mode !== "custom") { await setRingtone(mode); load(); done(); return; }
    setBusy(true);
    const r = await pickOwnSound({ forCall: true });
    setBusy(false);
    if (r.ok) { setMsg({ ok: r.cut ? t("snd.cut") : t("snd.saved"), err: "" }); load(); done(); return; }
    if (r.reason === "update") {                           // older app: the phone's ringtone list
      const old = await pickCustomRingtone();
      if (old && !old.cancelled) setSt(old);
      done();
      return;
    }
    if (r.reason !== "cancelled") setMsg({ ok: "", err: t(`snd.err.${r.reason}`) });
  };

  // ---- on the website
  const saveWebTone = async (id) => {
    setWebTone(id);
    lsSet("nk_ringtone", id);
    try {
      const r = await api.put("/auth/me", { notify_prefs: { ...(user?.notify_prefs || {}), ringtone: id } });
      setUser(r.data);
    } catch (_) { /* kept in this browser anyway */ }
    done();
  };
  const playWeb = (id) => {
    if (playing === id) { stopAll(); return; }
    stopAll();
    const r = makeRingtone(id);
    r.start();
    webPreview.current = r;
    setPlaying(id);
    setTimeout(() => { if (webPreview.current === r) stopAll(); }, id === "custom" ? 6000 : 2200);
  };
  const uploadWeb = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setMsg({ ok: "", err: "" });
    if (!file.type.startsWith("audio/")) { setMsg({ ok: "", err: t("sett.tone.audioOnly") }); return; }
    if (file.size > 4 * 1024 * 1024) { setMsg({ ok: "", err: t("sett.tone.tooLarge") }); return; }
    const reader = new FileReader();
    reader.onload = () => {
      if (!lsSet("nk_custom_ringtone", reader.result)) { setMsg({ ok: "", err: t("sett.tone.storageFull") }); return; }
      lsSet("nk_custom_ringtone_name", file.name);
      setMsg({ ok: t("snd.saved"), err: "" });
      saveWebTone("custom");
    };
    reader.onerror = () => setMsg({ ok: "", err: t("sett.tone.readErr2") });
    reader.readAsDataURL(file);
  };

  const mode = st?.mode || "default";
  return (
    <BottomSheet open={open} onClose={close} title={t("snd.callTitle")}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 8 }} role="radiogroup" aria-label={t("snd.callTitle")} data-testid="call-ringtone-sheet">
        <div className="ns-sub" style={{ fontSize: 13 }}>{t("set2.callSub")}</div>
        {native ? (
          <>
            <Option on={mode === "default"} title={t("snd.callDefault")} onPick={() => chooseNative("default")} busy={busy}
              playing={playing === "default"} onPlay={() => playNative("default", { uri: "content://settings/system/ringtone" })} testid="ring-default" />
            <Option on={mode === "siren"} title={t("snd.callSiren")} onPick={() => chooseNative("siren")} busy={busy}
              playing={playing === "siren"} onPlay={() => playNative("siren", { raw: "siren" })} testid="ring-siren" />
            <Option on={mode === "custom"} title={t("snd.own")} busy={busy} testid="ring-own"
              sub={mode === "custom" && st?.title ? `${st.title} · ${t("snd.tapToChange")}` : t("snd.ownSub")}
              icon={<span className="ns-tile tone-violet" style={{ width: 36, height: 36, borderRadius: 10 }}>{busy ? <Loader2 size={17} className="spin" /> : <Upload size={17} />}</span>}
              onPick={() => chooseNative("custom")}
              playing={playing === "custom"} onPlay={mode === "custom" && st?.uri ? () => playNative("custom", { uri: st.uri }) : null} />
          </>
        ) : (
          <>
            {RINGTONES.map((r) => (
              <Option key={r.id} on={webTone === r.id} title={r.name} onPick={() => saveWebTone(r.id)}
                playing={playing === r.id} onPlay={() => playWeb(r.id)} testid={`tone-${r.id}`} />
            ))}
            {lsGet("nk_custom_ringtone") && (
              <Option on={webTone === "custom"} title={lsGet("nk_custom_ringtone_name", t("snd.own"))} onPick={() => saveWebTone("custom")}
                playing={playing === "custom"} onPlay={() => playWeb("custom")} testid="tone-custom" />
            )}
            <Option on={false} title={t("snd.own")} sub={t("sett.uploadFrom")} onPick={() => fileRef.current?.click()} testid="tone-upload"
              icon={<span className="ns-tile tone-violet" style={{ width: 36, height: 36, borderRadius: 10 }}><Upload size={17} /></span>} />
            <input ref={fileRef} type="file" accept="audio/*" onChange={uploadWeb} style={{ display: "none" }} data-testid="tone-file" />
          </>
        )}
        {msg.ok && <div className="ns-ok" style={{ padding: 10, borderRadius: 12, fontSize: 13, fontWeight: 700 }} role="status">{msg.ok}</div>}
        {msg.err && <div className="ns-bad" style={{ padding: 10, borderRadius: 12, fontSize: 13, fontWeight: 700 }} role="alert" data-testid="ringtone-error">{msg.err}</div>}
        <button type="button" className="ns-btn ns-btn-block" onClick={close} data-testid="ring-done">{t("snd.done")}</button>
      </div>
    </BottomSheet>
  );
}
