// The app's home screen (/dashboard). Buy a QR and Activate my QR are the
// first thing on it, for everyone. A new customer sees how to start; once they
// have something protected, it shows what is covered and what needs attention.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ShieldAlert, ChevronRight, Phone, Car,
  QrCode, BadgeCheck, EyeOff, CreditCard, MessageCircle, PenLine, Check, Gift,
} from "lucide-react";
import api, { API } from "@/lib/api";
import { cleanBanners, readBanners, saveBanners, slidesOf } from "@/lib/homeBanners";
import { useAuth } from "@/context/AuthContext";
import WelcomeName, { nameMissing } from "@/components/WelcomeName";
import AppTour from "@/components/AppTour";
import { useT } from "@/lib/i18n";
import { rupee } from "@/lib/pay";
import { formatPlate } from "@/lib/vehicleData";
import { waNumber } from "@/lib/whatsapp";
import { COMPANY } from "@/lib/company";
import { PRODUCTS, plansOf, productOf, serviceProducts, productName, isService } from "@/lib/catalog";
import { ProductIcon } from "@/components/ShopBits";
import ItemArt from "@/components/ItemArt";
import { planBadge } from "@/pages/MyPlans";
import { useShopPlans } from "@/pages/Shop";
import WaitingActivations from "@/components/WaitingActivations";

function greetingKey() {
  const h = new Date().getHours();
  if (h < 12) return "greet.morning";
  if (h < 17) return "greet.afternoon";
  if (h < 21) return "greet.evening";
  return "greet.night";
}

const TOOLS = [
  { to: "/family", art: "live", k: "live" },
  { to: "/family", art: "svc_family", k: "family" },
  { to: "/safety", art: "svc_sos", k: "crash" },
  { to: "/theft-protection", art: "svc_theft", k: "theft" },
  { to: "/safe-zones", art: "svc_zones", k: "zones" },
  { to: "/vehicles", art: "svc_road", k: "speed" },
  { to: "/scanner", art: "scan", k: "scan" },
  { to: "/helplines", art: "call", k: "helplines" },
];

// Offer slides, built from the plans that are really on sale.
function useSlides(t, products) {
  return useMemo(() => {
    const car = products.find((p) => p.key === "car");
    const s = [];
    if (car) s.push({ art: "suv", paint: "#f2f3f6", k: "car", to: "/shop?add=car", tag: t("home2.s.newTag"), title: t("home2.s.carTitle", { price: rupee(car.plans[0].price_cents) }), text: t("home2.s.carText"), cta: t("home2.buyNow"), bg: "linear-gradient(135deg, #c81d43, #9c1233)" });
    if (products.length > 1) s.push({ art: "svc_pack", k: "pack", to: "/shop", tag: t("home2.s.packTag"), title: t("home2.s.packTitle"), text: t("home2.s.packText"), cta: t("home2.s.packCta"), bg: "linear-gradient(135deg, #2b2c3d, #15151f)" });
    s.push({ art: "sticker", k: "activate", to: "/activate", tag: t("home2.s.actTag"), title: t("home2.s.actTitle"), text: t("home2.s.actText"), cta: t("shop.activateQr"), bg: "linear-gradient(135deg, #2f63ea, #1a3fb4)" });
    s.push({ art: "gift", k: "refer", to: "/referral", tag: t("home2.s.referTag"), title: t("home2.s.referTitle"), text: t("home2.s.referText"), cta: t("home2.s.referCta"), bg: "linear-gradient(135deg, #1e9152, #136638)" });
    return s;
  }, [t, products]);
}

// One slide: a banner picture from the admin, or one of the app's own slides.
function Slide({ s, label, first, onBad }) {
  if (s.img) {
    const cls = "ns-slide ns-slide-img";
    // A tablet shows the tablet picture, a computer the computer picture (or the tablet one); a phone, and any
    // screen whose picture is missing, shows the phone picture.
    const img = <img src={s.img} alt={s.title} loading={first ? "eager" : "lazy"} decoding="async" draggable={false} onError={() => onBad && onBad(s.id)} />;
    const pic = s.imgTablet || s.imgDesktop ? (
      <picture>
        {(s.imgDesktop || s.imgTablet) && <source media="(min-width: 1100px)" srcSet={s.imgDesktop || s.imgTablet} />}
        {(s.imgTablet || s.imgDesktop) && <source media="(min-width: 768px)" srcSet={s.imgTablet || s.imgDesktop} />}
        {img}
      </picture>
    ) : img;
    const tid = `home-banner-${s.id}`;
    if (s.link.startsWith("https://")) return <a href={s.link} target="_blank" rel="noopener noreferrer" className={cls} aria-label={label} data-testid={tid}>{pic}</a>;
    if (s.link) return <Link to={s.link} className={cls} aria-label={label} data-testid={tid}>{pic}</Link>;
    return <div className={cls} data-testid={tid}>{pic}</div>;
  }
  return (
    <Link to={s.to} className="ns-slide" style={{ background: s.bg }} aria-label={label} data-testid={`home-slide-${s.k}`}>
      {s.art && <span className="ns-slide-art"><ItemArt name={s.art} paint={s.paint} size={92} /></span>}
      <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".08em", opacity: 0.85 }}>{s.tag}</span>
      <span className="ns-h2" style={{ fontSize: 21, lineHeight: 1.15 }}>{s.title}</span>
      <span style={{ fontSize: 13, opacity: 0.9, lineHeight: 1.4 }}>{s.text}</span>
      <span className="ns-slide-cta">{s.cta} <ChevronRight size={16} /></span>
    </Link>
  );
}

function Slider({ slides, onBad }) {
  const ref = useRef(null);
  const [at, setAt] = useState(0);
  const hold = useRef(false);
  const moved = useRef(false);     // the customer, or the timer, has moved the slider
  const keys = slides.map((s) => s.k).join("|");
  // Slides arrive in steps (the plans, then the admin's banners). The browser
  // keeps the slide it was showing in view, so the first slide of the new list
  // would be off screen. Until the slider has been moved, go back to the first.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !moved.current && el.scrollLeft !== 0) { el.scrollLeft = 0; setAt(0); }
  }, [keys]);
  useEffect(() => {
    const el = ref.current;
    if (!el || slides.length < 2) return undefined;
    const id = setInterval(() => {
      if (hold.current || document.hidden) return;
      moved.current = true;
      const next = (Math.round(el.scrollLeft / el.clientWidth) + 1) % slides.length;
      el.scrollTo({ left: next * el.clientWidth, behavior: "smooth" });
    }, 5000);
    return () => clearInterval(id);
  }, [slides.length]);
  return (
    <section aria-roledescription="carousel" aria-label="Offers" className={slides.some((s) => s.imgTablet || s.imgDesktop) ? "ns-slider-wide" : undefined} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div ref={ref} className="ns-slider" onScroll={(e) => setAt(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}
        onTouchStart={() => { hold.current = true; moved.current = true; }} onWheel={() => { moved.current = true; }} onPointerDown={() => { moved.current = true; }} onTouchEnd={() => { setTimeout(() => { hold.current = false; }, 4000); }} data-testid="home-slider">
        {slides.map((s, i) => <Slide key={s.k} s={s} first={i === 0} onBad={onBad} label={`${i + 1} / ${slides.length}: ${s.title}`} />)}
      </div>
      {slides.length > 1 && (
        <div style={{ display: "flex", gap: 6, justifyContent: "center" }} aria-hidden="true">
          {slides.map((s, i) => <span key={s.k} style={{ width: i === at ? 18 : 6, height: 6, borderRadius: 3, background: i === at ? "#d01c3f" : "var(--panel-brd)", transition: "width .2s" }} />)}
        </div>
      )}
    </section>
  );
}

export default function Home() {
  const { t } = useT();
  const { user } = useAuth();
  const plans = useShopPlans();
  const [items, setItems] = useState(null);
  const [sosr, setSosr] = useState(null);
  const [chat, setChat] = useState("");
  // The admin's banners: the last list this phone saw is shown at once, then refreshed.
  const [ban, setBan] = useState(readBanners);
  const [badPics, setBadPics] = useState(() => new Set());

  useEffect(() => {
    Promise.all([
      api.get("/vehicles").then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
      api.get("/tags").then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
    ]).then(([v, g]) => setItems([
      ...v.map((x) => ({ ...x, kind: "vehicle", product: productOf("vehicle", x.vehicle_type), title: formatPlate(x.number_plate), link: x.qr_ordered || x.plan_status !== "none" ? `/vehicle/${x.id}` : `/shop?add=${productOf("vehicle", x.vehicle_type).key}` })),
      ...g.map((x) => ({ ...x, kind: "tag", product: productOf("tag", x.tag_type) || productOf("tag", "bag"), title: x.name, link: `/tag/${x.id}` })),
    ]));
    api.get("/me/sos-recipients").then((r) => setSosr(r.data || { items: [] })).catch(() => setSosr({ items: [] }));
    api.get("/public/app-config").then((r) => setChat(waNumber(r.data?.whatsapp_chat))).catch(() => {});
    api.get("/public/home-banners").then((r) => { const v = cleanBanners(r.data); setBan(v); saveBanners(v); }).catch(() => {});
  }, []);

  const products = useMemo(() => [
    ...serviceProducts(plans.service),
    ...PRODUCTS.map((p) => ({ ...p, plans: plansOf(p, plans.vehicle, plans.tag) })).filter((p) => p.plans.length),
  ], [plans]);
  const ownSlides = useSlides(t, products);
  const slides = useMemo(() => slidesOf(ban, ownSlides, API, badPics), [ban, ownSlides, badPics]);
  const hidePic = (id) => setBadPics((old) => (old.has(id) ? old : new Set([...old, id])));
  const list = items || [];
  const covered = list.filter((x) => x.plan_status === "active" || x.plan_status === "grace");
  const soon = list.filter((x) => x.plan_status === "active" && (x.plan_days_left || 0) <= 15);
  const needs = list.filter((x) => x.plan_status === "expired" || x.plan_status === "grace" || (x.plan_status === "none" && !x.qr_ordered));
  const isNew = items !== null && !list.some((x) => x.qr_ordered || x.plan_status !== "none");
  const steps = [
    { k: "qr", done: !isNew && items !== null, to: "/shop" },
    { k: "family", done: (sosr?.items || []).length > 0, to: "/family" },
    { k: "sos", done: (sosr?.items || []).some((m) => m.selected), to: "/safety" },
  ];
  const doneSteps = steps.filter((s) => s.done).length;
  const call = String(COMPANY.supportPhone || "").replace(/[^\d+]/g, "") || (chat ? `+${chat}` : "");
  const pct = list.length ? covered.length / list.length : 0;
  const fullName = nameMissing(user) ? "" : (user?.name || "").trim().replace(/\s+/g, " ");

  return (
    <div className="ns-page ns-home" data-testid="home-page">
      <AppTour />
      <WelcomeName />
      <header className="ns-hero">
        <div className="ns-greet" data-testid="home-greeting">{t(greetingKey())}{fullName ? <>, <b>{fullName}</b></> : null}</div>
        <h1 className="ns-h1" style={{ fontSize: 24, lineHeight: 1.15, marginTop: 2 }}>{isNew || items === null ? t("home2.newTitle") : t("home2.title")}</h1>
      </header>

      {/* Buy / Activate: always the first thing */}
      <section className="ns-card ns-shadow ns-overlap" style={{ display: "flex", flexDirection: "column", gap: 12 }} aria-label={t("shop.getProtected")} data-testid="home-get-protected">
        {!isNew && list.length > 0 && (
          <>
            <div className="ns-row">
              <span className="ns-ring" style={{ "--p": `${Math.round(pct * 100)}%` }} aria-hidden="true"><b>{covered.length}/{list.length}</b></span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 16 }}>{t("home2.protectedOf", { n: covered.length, total: list.length })}</div>
                <div className="ns-sub" style={{ fontSize: 12.5 }}>{soon.length ? t(soon.length === 1 ? "home2.soon1" : "home2.soonN", { n: soon.length, d: Math.min(...soon.map((x) => x.plan_days_left || 0)) }) : needs.length ? t("home2.needs", { n: needs.length }) : t("home2.allGood")}</div>
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {[...list].sort((a, b) => (needs.includes(b) ? 1 : 0) - (needs.includes(a) ? 1 : 0)).slice(0, 4).map((it) => {
                const b = planBadge(t, it);
                return (
                  <Link key={`${it.kind}-${it.id}`} to={it.link} className="ns-row ns-wrap-xs" style={{ padding: "8px 0", color: "var(--text)", textDecoration: "none", borderTop: "1px solid var(--panel-brd)" }} data-testid={`home-item-${it.id}`}>
                    <ProductIcon product={it.product} item={it} size={40} />
                    <span className="ns-title" style={{ flex: 1, minWidth: 0, fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.title}</span>
                    <span className={`ns-pill ${b.cls}`}>{b.text}</span>
                  </Link>
                );
              })}
              <Link to="/my-plans" className="ns-link" style={{ alignSelf: "flex-start" }} data-testid="home-my-plans">{t("home2.allPlans")} <ChevronRight size={15} /></Link>
            </div>
          </>
        )}
        <div className="ns-grid2">
          <Link to="/shop" className="ns-bigtile ns-bigtile-red" data-testid="home-buy">
            <ItemArt name="shopbag" size={42} />
            <b>{t("shop.buyQr")}</b>
            <span>{t("home2.buySub")}</span>
          </Link>
          <Link to="/activate" className="ns-bigtile ns-bigtile-dark" data-testid="home-activate">
            <ItemArt name="sticker" size={42} />
            <b>{t("shop.activateQr")}</b>
            <span>{t("home2.activateSub")}</span>
          </Link>
        </div>
      </section>

      {/* stickers the customer scanned that still wait for approval */}
      <WaitingActivations />

      {user && !user.phone_verified && (
        <Link to="/settings" className="ns-card ns-row" style={{ color: "var(--text)", textDecoration: "none", borderColor: "rgba(245,165,36,.55)" }} data-testid="dashboard-verify-banner">
          <ShieldAlert size={20} color="#f5a524" />
          <div style={{ flex: 1 }}><b style={{ fontSize: 14.5 }}>{t("dash.verify")}</b><div className="ns-sub" style={{ fontSize: 13 }}>{t("dash.verify.sub")}</div></div>
          <ChevronRight size={18} className="ns-sub" />
        </Link>
      )}

      <Slider slides={slides} onBad={hidePic} />

      {items !== null && doneSteps < 3 && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} aria-labelledby="home-start-h" data-testid="home-steps">
          <div className="ns-row" style={{ justifyContent: "space-between" }}>
            <h2 id="home-start-h" className="ns-h3">{t("home2.stepsTitle")}</h2>
            <span className="ns-pill ns-info">{t("home2.stepsDone", { n: doneSteps })}</span>
          </div>
          {steps.map((s, i) => (
            <div key={s.k} className="ns-row">
              <span style={{ width: 30, height: 30, borderRadius: "50%", flex: "0 0 auto", display: "grid", placeItems: "center", fontWeight: 800, background: s.done ? "#1f8a52" : "rgba(127,127,140,.16)", color: s.done ? "#fff" : "var(--text)" }}>{s.done ? <Check size={16} strokeWidth={3} /> : i + 1}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 14.5, textDecoration: s.done ? "line-through" : "none", opacity: s.done ? 0.6 : 1 }}>{t(`home2.step.${s.k}`)}</div>
                {!s.done && <div className="ns-sub" style={{ fontSize: 12.5 }}>{t(`home2.step.${s.k}.sub`)}</div>}
              </div>
              {!s.done && <Link to={s.to} className="ns-btn" style={{ minHeight: 38, padding: "0 14px", fontSize: 13 }} data-testid={`home-step-${s.k}`}>{t(`home2.step.${s.k}.go`)}</Link>}
            </div>
          ))}
        </section>
      )}

      <section className="ns-card ns-row" style={{ gap: 14 }} aria-label={t("home2.sosLabel")}>
        <Link to="/safety" className="ns-sosbig" aria-label={t("home2.sosLabel")} data-testid="home-sos">SOS</Link>
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          <b style={{ fontSize: 15.5 }}>{t("home2.sosTitle")}</b>
          <span className="ns-sub" style={{ fontSize: 12.5 }}>{t("home2.sosText")}</span>
          <div className="ns-row" style={{ gap: 6, flexWrap: "wrap" }}>
            <a href="tel:112" className="ns-pill ns-bad" style={{ textDecoration: "none", padding: "6px 10px" }}>{t("home2.police")}</a>
            <a href="tel:108" className="ns-pill ns-bad" style={{ textDecoration: "none", padding: "6px 10px" }}>{t("home2.ambulance")}</a>
          </div>
        </div>
      </section>

      {products.length > 0 && (
        <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} aria-labelledby="home-shop-h">
          <div className="ns-row" style={{ justifyContent: "space-between" }}>
            <h2 id="home-shop-h" className="ns-h3">{t(isNew ? "home2.choose" : "home2.getMore")}</h2>
            <Link to="/shop" className="ns-link">{t("home2.viewAll")}</Link>
          </div>
          <div className="ns-grid3">
            {[...products.filter(isService).slice(0, 3), ...products.filter((x) => !isService(x)).slice(0, 6)].map((p) => (
              <Link key={p.key} to={`/shop?add=${p.key}`} className="ns-prod" data-testid={`home-product-${p.key}`}>
                <ProductIcon product={p} size={44} />
                <b>{isService(p) ? productName(t, p) : t(`act.t.${p.key}`)}</b>
                <span>{t("home2.from", { price: rupee(p.plans[0].price_cents) })}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} aria-labelledby="home-tools-h">
        <h2 id="home-tools-h" className="ns-h3">{t("home2.tools")}</h2>
        <div className="ns-grid4">
          {TOOLS.map(({ to, art, k }) => (
            <Link key={k} to={to} className="ns-tool" data-testid={`home-tool-${k}`}>
              <ItemArt name={art} size={42} />
              <span>{t(`home2.tool.${k}`)}</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 12 }} aria-label={t("home2.trustLabel")}>
        {[["money", BadgeCheck], ["private", EyeOff], ["pay", CreditCard]].map(([k, Icon]) => (
          <div key={k} className="ns-row" style={{ alignItems: "flex-start" }}>
            <span className="ns-tile tone-green" style={{ width: 38, height: 38, borderRadius: 12 }}><Icon size={18} /></span>
            <div style={{ flex: 1 }}><b style={{ fontSize: 14 }}>{t(`home2.trust.${k}`)}</b><div className="ns-sub" style={{ fontSize: 12.5 }}>{t(`home2.trust.${k}.sub`)}</div></div>
          </div>
        ))}
      </section>

      <section className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10 }} aria-labelledby="home-help-h">
        <h2 id="home-help-h" className="ns-h3">{t(isNew ? "home2.helpNew" : "home2.help")}</h2>
        <div className="ns-sub" style={{ fontSize: 13 }}>{t("home2.helpSub")}</div>
        <div className="ns-grid3">
          {chat && <a href={`https://wa.me/${chat}?text=${encodeURIComponent(t("help.waText"))}`} target="_blank" rel="noopener noreferrer" className="ns-btn ns-btn-green" style={{ minHeight: 44, fontSize: 13.5, padding: "0 8px" }} data-testid="home-whatsapp"><MessageCircle size={16} /> WhatsApp</a>}
          {call && <a href={`tel:${call}`} className="ns-btn ns-btn-ghost" style={{ minHeight: 44, fontSize: 13.5, padding: "0 8px" }}><Phone size={16} /> {t("help.call")}</a>}
          <Link to="/get-help" className="ns-btn ns-btn-ghost" style={{ minHeight: 44, fontSize: 13.5, padding: "0 8px" }} data-testid="home-help"><PenLine size={16} /> {t("home2.ask")}</Link>
        </div>
      </section>

      <div className="ns-row" style={{ justifyContent: "center", gap: 16, flexWrap: "wrap", fontSize: 13 }}>
        <Link to="/vehicles" className="ns-link"><Car size={15} /> {t("home2.manage")}</Link>
        <Link to="/referral" className="ns-link"><Gift size={15} /> {t("more.referral")}</Link>
        <Link to="/orders" className="ns-link"><QrCode size={15} /> {t("more.orders")}</Link>
      </div>
    </div>
  );
}
