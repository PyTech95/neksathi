import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n";

// Real brand photos (same ones used on neksathi.in). They are 16:9, so the banner
// is 16:9 too — the WHOLE scene shows (the people, car, bike stay at their natural,
// smaller size, with the surrounding scene), nothing is cropped, no black, no blur.
// Same treatment on web and mobile; only the text scales down on small screens.
const SLIDES = [
  "/website/generated/hero-road.webp",     // scan QR -> instant alert
  "/website/generated/hero-family.webp",   // family live location
  "/website/generated/hero-parking.webp",  // Nek Sathi QR on the windshield
  "/website/generated/hero-theft.webp",    // phone / bag theft protection
  "/website/generated/hero-lost.webp",     // lost luggage reunited
];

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
        {SLIDES.map((src, idx) => (
          <div key={src} aria-hidden="true" data-testid={`hero-slide-${idx}`} style={{
            position: "absolute", inset: 0,
            backgroundImage: `url(${src})`, backgroundSize: "cover", backgroundPosition: "center",
            opacity: idx === i ? 1 : 0, transition: "opacity 900ms ease-in-out",
          }} />
        ))}
        {/* soft dark gradient on the LEFT only — keeps the text readable, scene still shows */}
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: "linear-gradient(90deg, rgba(8,3,6,.74) 0%, rgba(14,5,10,.42) 30%, rgba(0,0,0,.08) 55%, transparent 74%)" }} />

        <div style={{ position: "relative", padding: "0 clamp(16px, 2.4vw, 26px)" }}>
          <h2 style={{ fontSize: "clamp(17px, 2.2vw, 23px)", lineHeight: 1.15, fontWeight: 800, margin: 0, maxWidth: "min(300px, 62%)", textShadow: "0 1px 10px rgba(0,0,0,.5)" }}>{t("home.hero.title")}</h2>
          <p style={{ fontSize: "clamp(11.5px, 1.4vw, 13.5px)", margin: "clamp(5px,0.8vw,8px) 0 0", lineHeight: 1.4, maxWidth: "min(270px, 58%)", opacity: 0.95, textShadow: "0 1px 8px rgba(0,0,0,.55)" }}>{t("home.hero.sub")}</p>
          <span style={{ marginTop: "clamp(10px,1.3vw,15px)", display: "inline-flex", alignItems: "center", gap: 7, background: "#fff", color: "#b3122f", fontWeight: 700, fontSize: "clamp(12px,1.3vw,13.5px)", padding: "clamp(7px,0.8vw,10px) clamp(12px,1.3vw,16px)", borderRadius: 11 }}>{t("home.hero.cta")} <ChevronRight size={15} /></span>
        </div>

        <div aria-hidden="true" style={{ position: "absolute", right: 14, bottom: 12, display: "flex", gap: 5, zIndex: 2 }}>
          {SLIDES.map((_, idx) => (
            <span key={idx} style={{ width: idx === i ? 15 : 6, height: 6, borderRadius: 6, background: idx === i ? "#fff" : "rgba(255,255,255,.55)", transition: "all .3s ease" }} />
          ))}
        </div>
      </div>
    </Link>
  );
}
