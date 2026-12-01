import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

// Real brand photos (same ones used on neksathi.in), shown as a clean image
// carousel — no text, no overlay, no fill. A top-biased focal point keeps the
// faces + QR in frame; only the bottom (legs/ground) is cropped, which reads as
// a normal banner. Shorter on mobile, taller on web (see .nk-hero in index.css).
const SLIDES = [
  { src: "/website/generated/hero-road.webp", pos: "50% 18%" },    // scan QR -> alert
  { src: "/website/generated/hero-family.webp", pos: "50% 26%" },  // family live location
  { src: "/website/generated/hero-parking.webp", pos: "50% 20%" }, // Nek Sathi QR sticker
  { src: "/website/generated/hero-theft.webp", pos: "50% 14%" },   // phone / bag theft
  { src: "/website/generated/hero-lost.webp", pos: "50% 22%" },    // lost luggage
];

export default function HeroCarousel() {
  const [i, setI] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setI((p) => (p + 1) % SLIDES.length), 3000);
    return () => clearInterval(id);
  }, []);

  return (
    <Link to="/safety" data-testid="home-hero" style={{ display: "block", marginBottom: 6 }}>
      <div className="nk-hero">
        {SLIDES.map((s, idx) => (
          <div key={s.src} aria-hidden="true" data-testid={`hero-slide-${idx}`} style={{
            position: "absolute", inset: 0,
            backgroundImage: `url(${s.src})`, backgroundSize: "cover", backgroundPosition: s.pos,
            opacity: idx === i ? 1 : 0, transition: "opacity 900ms ease-in-out",
          }} />
        ))}
        {/* slide indicator */}
        <div aria-hidden="true" style={{ position: "absolute", right: 14, bottom: 11, display: "flex", gap: 5, zIndex: 2 }}>
          {SLIDES.map((_, idx) => (
            <span key={idx} style={{ width: idx === i ? 15 : 6, height: 6, borderRadius: 6, background: idx === i ? "#fff" : "rgba(255,255,255,.6)", boxShadow: "0 1px 3px rgba(0,0,0,.45)", transition: "all .3s ease" }} />
          ))}
        </div>
      </div>
    </Link>
  );
}
