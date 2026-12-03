// A photo that is fetched only when its card comes on screen, so a long list
// opens quickly even when every row has a picture.
import { useEffect, useRef, useState } from "react";
import api from "@/lib/api";
import PhotoView from "@/components/PhotoView";

// `whole`: show the full picture (never cropped) in a box of `style.height`,
// and open it full screen on a tap.
export default function LazyPhoto({ url, field = "photo_base64", alt = "", style, empty = "No photo", whole = false, testid = "photo" }) {
  const ref = useRef(null);
  const [src, setSrc] = useState(null);
  const [state, setState] = useState("wait");      // wait | loading | done | none
  useEffect(() => {
    const el = ref.current;
    if (!el || state !== "wait") return undefined;
    const load = () => {
      setState("loading");
      api.get(url).then((r) => { const v = r.data?.[field]; if (v) { setSrc(v.startsWith("data:") ? v : `data:image/jpeg;base64,${v}`); setState("done"); } else setState("none"); }).catch(() => setState("none"));
    };
    if (!("IntersectionObserver" in window)) { load(); return undefined; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); load(); } }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [url, field, state]);
  if (state === "done" && whole) return <PhotoView src={src} alt={alt || "Photo"} testid={testid} height={style?.height} />;
  if (state === "done") return <img src={src} alt={alt} style={style} />;
  return <div ref={ref} className="muted" style={{ ...style, background: "rgba(127,127,127,.12)", display: "grid", placeItems: "center", fontSize: 13 }}>{state === "none" ? empty : "Loading photo…"}</div>;
}
