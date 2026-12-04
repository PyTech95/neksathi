// The short clips a phone recorded with an SOS (a detected crash records the
// back camera, then the front). A clip is fetched only when its button is
// pressed, then played here.
//
// from: where to fetch a clip. "family" for the sender's family circle (and the
// sender), "admin" for the Super Admin, "mine" for the sender's own list.
// before: a button to show first in the same row (the SOS photo button).
import { useEffect, useRef, useState } from "react";
import { Video, Loader2 } from "lucide-react";
import api from "@/lib/api";
import { clipUrl } from "@/lib/crashVideo";
import { useT } from "@/lib/i18n";

const EN = { back: "Back camera", front: "Front camera", video: "Video", fail: "The video could not be opened. Please try again." };
const urlFor = (from, sosId, id) => (from === "admin" ? `/admin/sos-video/${id}` : from === "mine" ? `/sos-video/${id}` : `/family/sos/${sosId}/video/${id}`);

export default function SosVideos({ sosId, videos, from = "family", testPrefix = "sos", before = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(null);       // {id, src}
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const urlRef = useRef(null);
  const drop = () => { if (urlRef.current) { try { URL.revokeObjectURL(urlRef.current); } catch (_) { /* fine */ } urlRef.current = null; } };
  useEffect(() => drop, []);                    // free the clip when this goes away
  const list = videos || [];
  if (list.length === 0 && !before) return null;
  // the admin panel is in English whatever language the app is in
  const say = (k) => (from === "admin" ? EN[k] : t(`sos.${k}`));

  const play = async (v) => {
    if (busy) return;
    if (open?.id === v.id) { drop(); setOpen(null); return; }
    setBusy(v.id); setErr("");
    try {
      const d = (await api.get(urlFor(from, sosId, v.id))).data;
      const src = clipUrl(d.video_base64);
      drop(); urlRef.current = src;
      setOpen({ id: v.id, src });
    } catch (e) {
      const why = e?.response?.data?.detail;
      setErr(from === "admin" && typeof why === "string" ? why : say("fail"));
    } finally { setBusy(""); }
  };

  return (
    <div data-testid={`${testPrefix}-videos`} style={{ display: "grid", gap: 8 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {before}
        {list.map((v, i) => (
          <button key={v.id} type="button" className={`btn btn-sm ${open?.id === v.id ? "btn-primary" : "btn-ghost"}`} onClick={() => play(v)} disabled={!!busy} aria-pressed={open?.id === v.id}
            data-testid={`${testPrefix}-video-${v.camera || i}`}>
            {busy === v.id ? <Loader2 size={14} className="spin" /> : <Video size={14} />} {v.camera === "back" || v.camera === "front" ? say(v.camera) : `${say("video")}${list.length > 1 ? ` ${i + 1}` : ""}`}{v.duration_ms ? ` · ${Math.max(1, Math.round(v.duration_ms / 1000))}s` : ""}
          </button>
        ))}
      </div>
      {err && <div style={{ color: "var(--danger)", fontSize: 13 }} role="alert" data-testid={`${testPrefix}-video-error`}>{err}</div>}
      {open && (
        <video src={open.src} controls autoPlay playsInline data-testid={`${testPrefix}-video-player`}
          style={{ width: "100%", maxHeight: 360, borderRadius: 12, background: "#000" }} />
      )}
    </div>
  );
}
