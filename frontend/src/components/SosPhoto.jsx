import { useEffect, useState } from "react";
import api from "@/lib/api";
import PhotoView from "@/components/PhotoView";

// Shows the selfie the sender's phone captured with their SOS (when "capture
// image" was on). Fetched on demand from the family photo endpoint; tap to
// enlarge. Renders nothing if there is no photo / it can't be loaded.
export default function SosPhoto({ sosId, testPrefix = "sos" }) {
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let m = true;
    setSrc(null); setFailed(false);
    api.get(`/family/sos/${sosId}/photo`)
      .then((r) => { if (m) setSrc(r.data?.photo_base64 || null); })
      .catch(() => { if (m) setFailed(true); });
    return () => { m = false; };
  }, [sosId]);

  if (failed) return null;

  if (!src) {
    return (
      <div data-testid={`${testPrefix}-photo-loading`} style={{ height: 120, borderRadius: 12, background: "rgba(255,255,255,.06)", display: "grid", placeItems: "center", color: "var(--muted)", fontSize: 12.5 }}>
        Loading photo…
      </div>
    );
  }

  return <PhotoView src={src} alt="SOS capture" testid={`${testPrefix}-photo`} badge="Captured now" border="rgba(255,59,92,.4)" />;
}
