import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n";

// Real brand photos (same ones used on neksathi.in).
const SLIDES = [
  "/website/generated/hero-road.webp",     // scan QR -> instant alert
  "/website/generated/hero-family.webp",   // family live location
  "/website/generated/hero-parking.webp",  // Nek Sathi QR on the windshield
  "/website/generated/hero-theft.webp",    // phone / bag theft protection
  "/website/generated/hero-lost.webp",     // lost luggage reunited
];

// The "Every journey, protected" hero. Each photo is shown with `contain` so it is
// NEVER cropped — no cut-off heads — and a blurred, darkened copy of the same photo
// fills the letterbox area behind it (cinematic look). On the narrow app the photo
// nearly fills the frame; on wide web it sits on the right at a comfortable size
// with the blurred fill (and the text) on the left. Photos cross-fade every 3s.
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
            position: "absolute", inset: 0, opacity: idx === i ? 1 : 0, transition: "opacity 900ms ease-in-out",
          }}>
            {/* blurred + darkened backdrop fills the letterbox area */}
            <div style={{ position: "absolute", inset: 0, backgroundImage: `url(${src})`, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(24px) brightness(.5)", transform: "scale(1.12)" }} />
            {/* the full photo — contain never crops it; pushed right, left edge faded into the backdrop */}
            <div style={{
              position: "absolute", inset: 0, backgroundImage: `url(${src})`, backgroundSize: "contain",
              backgroundPosition: "right center", backgroundRepeat: "no-repeat",
              WebkitMaskImage: "linear-gradient(90deg, transparent 0, rgba(0,0,0,1) 24%)",
              maskImage: "linear-gradient(90deg, transparent 0, rgba(0,0,0,1) 24%)",
            }} />
          </div>
        ))}

        {/* soft dark gradient on the LEFT keeps the text legible */}
        <div aria-hidden="true" style={{ position: "absolute", inset: 0, background: "linear-gradient(90deg, rgba(18,5,10,.9) 0%, rgba(30,8,16,.6) 30%, rgba(12,4,8,.18) 52%, rgba(0,0,0,0) 72%)" }} />

        <div style={{ position: "relative", padding: "22px 20px" }}>
          <h2 style={{ fontSize: 21, lineHeight: 1.15, fontWeight: 800, margin: 0, maxWidth: 240, textShadow: "0 1px 10px rgba(0,0,0,.4)" }}>{t("home.hero.title")}</h2>
          <p style={{ margin: "7px 0 0", fontSize: 13, opacity: 0.96, maxWidth: 230, lineHeight: 1.4, textShadow: "0 1px 8px rgba(0,0,0,.45)" }}>{t("home.hero.sub")}</p>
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
