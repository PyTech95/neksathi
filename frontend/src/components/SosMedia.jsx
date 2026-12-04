// Everything that can be opened with one SOS: the photo the phone took and the
// clips it recorded. Nothing is fetched until a button is pressed, so a long
// list of past SOS stays light.
//   from: "family" (a family member, or the sender), "mine" (the sender's own
//         list) or "admin" (the Super Admin; every viewing is logged).
//   none: words to show when the SOS has neither a photo nor a clip.
import { useState } from "react";
import { Camera } from "lucide-react";
import SosPhoto from "@/components/SosPhoto";
import SosVideos from "@/components/SosVideos";
import { useT } from "@/lib/i18n";

const EN = { view: "View photo", hide: "Hide photo" };

export default function SosMedia({ sosId, hasPhoto, videos, from = "family", testPrefix = "sos", none = "" }) {
  const { t } = useT();
  const [photo, setPhoto] = useState(false);
  const clips = videos || [];
  if (!sosId || (!hasPhoto && clips.length === 0)) {
    return none ? <span className="muted" data-testid={`${testPrefix}-no-media`} style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 6 }}><Camera size={13} /> {none}</span> : null;
  }
  const say = (k) => (from === "admin" ? EN[k] : t(`sos.photo.${k}`));
  const photoBtn = hasPhoto ? (
    <button type="button" className={`btn btn-sm ${photo ? "btn-primary" : "btn-ghost"}`} onClick={() => setPhoto(!photo)} aria-pressed={photo} data-testid={`${testPrefix}-photo-btn`}>
      <Camera size={14} /> {say(photo ? "hide" : "view")}
    </button>
  ) : null;
  return (
    <div data-testid={`${testPrefix}-media`} style={{ display: "grid", gap: 8, width: "100%" }}>
      <SosVideos sosId={sosId} videos={clips} from={from} testPrefix={testPrefix} before={photoBtn} />
      {photo && <SosPhoto sosId={sosId} from={from === "admin" ? "admin" : "family"} quiet={false} badge="" testPrefix={testPrefix} />}
    </div>
  );
}
