import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n";

// Real brand photos (same ones used on neksathi.in). The right side of each frame
// carries the key subject so it stays visible past the text + red overlay.
const SLIDES = [
  "/website/generated/hero-road.webp",     // scan QR -> instant alert
  "/website/generated/hero-family.webp",   // family live location
  "/website/generated/hero-parking.webp",  // Nek Sathi QR on the windshield
  "/website/generated/hero-theft.webp",    // phone / bag theft protection
  "/website/generated/hero-lost.webp",     // lost luggage reunited
];

// The "Every journey, protected" hero: the old red banner, now with the photos
// cross-fading behind a red gradient every 3s. Same size, text and CTA as before.
export default function HeroCarousel() {
  const { t } = useT();
  const [i, setI] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setI((p) => (p + 1) % SLIDES.length), 3000);
    return () => clearInterval(id);
  }, []);

  return (
    <Link to="/safety" data-testid="home-hero" style={{ textDecoration: "none", display: "block", marginBottom: 6 }}>
      <div style={{ position: "relative", overflow: "hidden", borderRadius: 20, padding: "22px 20px", color: "#fff", background: "#7a0f23" }}>
        {/* photo layers (cross-fade) */}
        {SLIDES.map((src, idx) => (
          <div key={src} aria-hidden="true" data-testid={`hero-slide-${idx}`} style={{
            position: "absolute", inset: 0,
            backgroundImage: `url(${src})`, backgroundSize: "cover", backgroundPosition: "right center",
            opacity: idx === i ? 1 : 0, transition: "opacity 900ms ease-in-out",
          }} />
        ))}
        {/* red gradient keeps the brand look + keeps the text readable */}
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: "linear-gradient(105deg, rgba(122,15,35,.95) 0%, rgba(150,16,40,.86) 38%, rgba(179,18,47,.52) 70%, rgba(233,37,70,.32) 100%)" }} />

        {/* content (unchanged) */}
        <div style={{ position: "relative" }}>
          <h2 style={{ fontSize: 21, lineHeight: 1.15, fontWeight: 800, margin: 0, maxWidth: 240 }}>{t("home.hero.title")}</h2>
          <p style={{ margin: "7px 0 0", fontSize: 13, opacity: 0.94, maxWidth: 230, lineHeight: 1.4, textShadow: "0 1px 6px rgba(0,0,0,.25)" }}>{t("home.hero.sub")}</p>
          <span style={{ marginTop: 14, display: "inline-flex", alignItems: "center", gap: 7, background: "#fff", color: "#b3122f", fontWeight: 700, fontSize: 13, padding: "9px 15px", borderRadius: 11 }}>{t("home.hero.cta")} <ChevronRight size={15} /></span>
        </div>

        {/* subtle slide indicator */}
        <div aria-hidden="true" style={{ position: "absolute", right: 14, bottom: 12, display: "flex", gap: 5 }}>
          {SLIDES.map((_, idx) => (
            <span key={idx} style={{ width: idx === i ? 15 : 6, height: 6, borderRadius: 6, background: idx === i ? "#fff" : "rgba(255,255,255,.5)", transition: "all .3s ease" }} />
          ))}
        </div>
      </div>
    </Link>
  );
}
