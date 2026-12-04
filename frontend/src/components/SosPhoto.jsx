import { useEffect, useState } from "react";
import api from "@/lib/api";
import PhotoView from "@/components/PhotoView";
import { useT } from "@/lib/i18n";

// Shows the photo the sender's phone took with their SOS. Fetched when this is
// put on the page; tap to enlarge.
//   from:  "family" (the sender and their family circle) or "admin" (the Super Admin)
//   quiet: with no photo, or one that cannot be loaded, show nothing (the live
//          SOS card). Otherwise a line says the photo could not be opened.
//   badge: words on the photo ("Captured now" on a live SOS, nothing on an old one)
const EN = { loading: "Loading photo…", fail: "The photo could not be opened. Please try again.", alt: "Photo taken with the SOS" };

export default function SosPhoto({ sosId, testPrefix = "sos", from = "family", quiet = true, badge = "Captured now" }) {
  const { t } = useT();
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState("");
  const say = (k) => (from === "admin" ? EN[k] : t(`sos.photo.${k}`));

  useEffect(() => {
    let m = true;
    setSrc(null); setFailed("");
    api.get(from === "admin" ? `/admin/sos-events/${sosId}/photo` : `/family/sos/${sosId}/photo`)
      .then((r) => {
        if (!m) return;
        const p = r.data?.photo_base64 || "";
        if (!p) { setFailed("none"); return; }
        setSrc(p.startsWith("data:") ? p : `data:image/jpeg;base64,${p}`);
      })
      .catch((e) => { if (m) setFailed(from === "admin" && typeof e?.response?.data?.detail === "string" ? e.response.data.detail : "fail"); });
    return () => { m = false; };
  }, [sosId, from]);

  if (failed) {
    if (quiet) return null;
    return <div role="alert" data-testid={`${testPrefix}-photo-error`} style={{ color: "var(--danger)", fontSize: 13 }}>{failed === "fail" || failed === "none" ? say("fail") : failed}</div>;
  }

  if (!src) {
    return (
      <div data-testid={`${testPrefix}-photo-loading`} style={{ height: 120, borderRadius: 12, background: "rgba(127,127,127,.12)", display: "grid", placeItems: "center", color: "var(--muted)", fontSize: 12.5 }}>
        {say("loading")}
      </div>
    );
  }

  return <PhotoView src={src} alt={say("alt")} testid={`${testPrefix}-photo`} badge={badge} border="rgba(255,59,92,.4)" />;
}
