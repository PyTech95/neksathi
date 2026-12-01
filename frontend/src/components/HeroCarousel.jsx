import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n";

// Real brand photos (same ones used on neksathi.in). Subjects sit in the upper-
// middle of each frame, so the focal point is biased upward to keep them in view.
const SLIDES = [
  "/website/generated/hero-road.webp",     // scan QR -> instant alert
  "/website/generated/hero-family.webp",   // family live location
  "/website/generated/hero-parking.webp",  // Nek Sathi QR on the windshield
  "/website/generated/hero-theft.webp",    // phone / bag theft protection
  "/website/generated/hero-lost.webp",     // lost luggage reunited
];

// The "Every journey, protected" hero: the photos cross-fade every 3s and show in
// their true colours. Only a soft dark gradient sits on the LEFT so the white text
// stays readable — no heavy red wash. The banner grows taller on wider screens so
// the wide photo isn't cropped into a thin, awkward strip on web.
export default function HeroCarousel() {
  const { t } = useT();
  const [i, setI] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setI((p) => (p + 1) % SLIDES.length), 3000);
    return () => clearInterval(id);
  }, []);

  return (
    <Link to="/safety" data-testid="home-hero" style={{ textDecoration: "none", display: "block", marginBottom: 6 }}>
      <div className="nk-hero">
        {/* photo layers (cross-fade) */}
        {SLIDES.map((src, idx) => (
          <div key={src} aria-hidden="true" data-testid={`hero-slide-${idx}`} style={{
            position: "absolute", inset: 0,
            backgroundImage: `url(${src})`, backgroundSize: "cover", backgroundPosition: "50% 38%",
            opacity: idx === i ? 1 : 0, transition: "opacity 900ms ease-in-out",
          }} />
        ))}
        {/* soft dark gradient on the LEFT only — keeps the text legible, lets the photo show */}
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: "linear-gradient(90deg, rgba(24,6,12,.88) 0%, rgba(40,10,20,.58) 26%, rgba(18,6,12,.2) 48%, rgba(0,0,0,0) 70%)" }} />

        {/* content (vertically centred within the taller banner) */}
        <div style={{ position: "relative", padding: "22px 20px" }}>
          <h2 style={{ fontSize: 21, lineHeight: 1.15, fontWeight: 800, margin: 0, maxWidth: 240, textShadow: "0 1px 10px rgba(0,0,0,.35)" }}>{t("home.hero.title")}</h2>
          <p style={{ margin: "7px 0 0", fontSize: 13, opacity: 0.96, maxWidth: 230, lineHeight: 1.4, textShadow: "0 1px 8px rgba(0,0,0,.4)" }}>{t("home.hero.sub")}</p>
          <span style={{ marginTop: 14, display: "inline-flex", alignItems: "center", gap: 7, background: "#fff", color: "#b3122f", fontWeight: 700, fontSize: 13, padding: "9px 15px", borderRadius: 11 }}>{t("home.hero.cta")} <ChevronRight size={15} /></span>
        </div>

        {/* subtle slide indicator */}
        <div aria-hidden="true" style={{ position: "absolute", right: 14, bottom: 12, display: "flex", gap: 5, zIndex: 2 }}>
          {SLIDES.map((_, idx) => (
            <span key={idx} style={{ width: idx === i ? 15 : 6, height: 6, borderRadius: 6, background: idx === i ? "#fff" : "rgba(255,255,255,.55)", transition: "all .3s ease" }} />
          ))}
        </div>
      </div>
    </Link>
  );
}
