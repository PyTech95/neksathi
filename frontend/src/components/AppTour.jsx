// A four-card tour shown once, the first time someone opens Home: what the app
// does, in pictures and one line each. "Skip" closes it for good.
import { useEffect, useState } from "react";
import { ShoppingBag, Siren, Users, ScanLine, ArrowRight } from "lucide-react";
import { useT } from "@/lib/i18n";

const KEY = "ns_tour_done";
export const tourDone = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return true; } };
const finish = () => {
  try { localStorage.setItem(KEY, "1"); } catch { /* fine */ }
  try { window.dispatchEvent(new Event("ns-tour")); } catch { /* ignore */ }
};
// Lets other first-run pieces (the name question) wait until the tour is over.
export function useTourDone() {
  const [done, setDone] = useState(tourDone);
  useEffect(() => {
    const on = () => setDone(tourDone());
    window.addEventListener("ns-tour", on);
    return () => window.removeEventListener("ns-tour", on);
  }, []);
  return done;
}

const SLIDES = [
  { Icon: ShoppingBag, tone: "red", key: "buy" },
  { Icon: ScanLine, tone: "blue", key: "scan" },
  { Icon: Siren, tone: "red", key: "sos" },
  { Icon: Users, tone: "green", key: "family" },
];

export default function AppTour() {
  const { t } = useT();
  const done = useTourDone();
  const [i, setI] = useState(0);
  if (done) return null;
  const s = SLIDES[i];
  const last = i === SLIDES.length - 1;
  return (
    <div role="dialog" aria-modal="true" aria-label={t("tour.title")} data-testid="app-tour"
      style={{ position: "fixed", inset: 0, zIndex: 10040, background: "var(--bg, #fff)", display: "flex", flexDirection: "column", padding: "max(18px, env(safe-area-inset-top)) 22px max(22px, env(safe-area-inset-bottom))" }}>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button type="button" className="ns-link" style={{ background: "none", border: "none", padding: 10, fontSize: 15 }} onClick={finish} data-testid="tour-skip">{t("tour.skip")}</button>
      </div>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", gap: 18, maxWidth: 420, margin: "0 auto", width: "100%" }}>
        <span className={`ns-tile tone-${s.tone}`} style={{ width: 120, height: 120, borderRadius: 34 }} aria-hidden="true"><s.Icon size={56} strokeWidth={1.9} /></span>
        <h1 className="ns-h1" style={{ fontSize: 26, lineHeight: 1.2 }} data-testid="tour-heading">{t(`tour.${s.key}.h`)}</h1>
        <p className="ns-sub" style={{ fontSize: 16, lineHeight: 1.5, margin: 0 }}>{t(`tour.${s.key}.p`)}</p>
      </div>
      <div style={{ display: "flex", justifyContent: "center", gap: 8, marginBottom: 16 }} aria-hidden="true">
        {SLIDES.map((x, n) => <span key={x.key} style={{ width: n === i ? 22 : 8, height: 8, borderRadius: 8, background: n === i ? "#e92546" : "rgba(127,127,140,.35)", transition: "width .2s" }} />)}
      </div>
      <button type="button" className="ns-btn ns-btn-block" style={{ minHeight: 56, fontSize: 17, maxWidth: 420, margin: "0 auto", width: "100%" }} onClick={() => (last ? finish() : setI(i + 1))} data-testid="tour-next">
        {last ? t("tour.start") : t("tour.next")} <ArrowRight size={19} />
      </button>
    </div>
  );
}
