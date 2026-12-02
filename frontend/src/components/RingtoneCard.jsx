import { useEffect, useState } from "react";
import { BellRing, Siren, Music, Check, Play, Square } from "lucide-react";
import { isNativeApp, getRingtone, setRingtone, pickCustomRingtone } from "@/lib/ringtone";
import { pickOwnSound, stopSound } from "@/lib/alertSound";
import NekNative from "@/lib/neknative";
import { useT } from "@/lib/i18n";

// The ringtone of an incoming Nek Sathi call when the app is closed: the
// phone's ringtone, the Nek Sathi siren, or the customer's own sound (any audio
// file on the phone). Native app only.
export default function RingtoneCard() {
  const { t } = useT();
  const [st, setSt] = useState(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [playing, setPlaying] = useState(false);
  const load = async () => { try { setSt(await getRingtone()); } catch (_) {} };
  useEffect(() => { if (isNativeApp()) load(); return () => stopSound(); }, []);
  if (!isNativeApp() || !st) return null;

  const mode = st.mode || "default";
  const choose = async (m) => {
    setErr(""); setNote("");
    if (m === "custom") {
      const r = await pickOwnSound({ forCall: true });
      if (r.ok) { setNote(r.cut ? t("snd.cut") : t("snd.saved")); load(); return; }
      if (r.reason === "update") {                      // older app: the phone's own ringtone list
        const old = await pickCustomRingtone();
        if (old && !old.cancelled) setSt(old); else load();
        return;
      }
      if (r.reason !== "cancelled") setErr(t(`snd.err.${r.reason}`));
      load();
      return;
    }
    await setRingtone(m);
    load();
  };
  const preview = async () => {
    if (playing) { stopSound(); setPlaying(false); return; }
    try {
      const r = await NekNative.previewSound({ uri: st.uri });
      if (r && r.played) { setPlaying(true); setTimeout(() => setPlaying(false), 15000); }
    } catch (_) { /* older app */ }
  };

  const opts = [
    ["default", <BellRing size={18} />, t("snd.callDefault")],
    ["siren", <Siren size={18} />, t("snd.callSiren")],
    ["custom", <Music size={18} />, t("snd.own")],
  ];

  return (
    <div className="glass card-pad" data-testid="ringtone-card" style={{ padding: 18, borderRadius: 18, marginTop: 18 }}>
      <h2 style={{ fontSize: 18, margin: "0 0 4px", display: "flex", alignItems: "center", gap: 8 }}>
        <BellRing size={18} /> {t("snd.callTitle")}
      </h2>
      <p className="muted" style={{ fontSize: 13, margin: "0 0 14px" }}>{t("snd.callSub")}</p>
      <div style={{ display: "grid", gap: 10 }}>
        {opts.map(([id, icon, label]) => (
          <div key={id} style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={() => choose(id)}
              data-testid={`ringtone-${id}`}
              className="glass"
              style={{ display: "flex", alignItems: "center", gap: 12, flex: 1, minWidth: 0, textAlign: "left", padding: "10px 14px", minHeight: 52, borderRadius: 12, cursor: "pointer", border: mode === id ? "1px solid var(--accent)" : "1px solid var(--panel-brd)", color: "var(--text)" }}
            >
              <div style={{ flexShrink: 0 }}>{icon}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{label}</div>
                {id === "custom" && (
                  <div className="muted" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {mode === "custom" && st.title ? `${st.title} · ${t("snd.tapToChange")}` : t("snd.ownSub")}
                  </div>
                )}
              </div>
              {mode === id && <Check size={18} style={{ color: "#2fcf7a", flexShrink: 0 }} />}
            </button>
            {id === "custom" && mode === "custom" && st.uri && (
              <button type="button" className="glass" onClick={preview} aria-label={playing ? t("snd.stop") : t("snd.play")} data-testid="ringtone-play-own"
                style={{ width: 52, borderRadius: 12, border: "1px solid var(--panel-brd)", color: "var(--text)", display: "grid", placeItems: "center", cursor: "pointer" }}>
                {playing ? <Square size={16} /> : <Play size={17} />}
              </button>
            )}
          </div>
        ))}
      </div>
      {note && <p style={{ color: "var(--ok)", fontSize: 13, margin: "10px 0 0" }} role="status">{note}</p>}
      {err && <p style={{ color: "var(--danger)", fontSize: 13, margin: "10px 0 0" }} role="alert" data-testid="ringtone-error">{err}</p>}
    </div>
  );
}
