// Small pieces shared by the new "Get protected" pages (Buy a QR, Activate my
// QR, Checkout, Paid, My plans).
import { Link, useNavigate } from "react-router-dom";
import {
  Car, Bike, Truck, Tractor, Smartphone, Laptop, Baby, HeartPulse, UserRound, PawPrint,
  Briefcase, Luggage, KeyRound, DoorOpen, IdCard, ChevronLeft, Check,
  ShieldCheck, Lock, Users, Radar, Siren, Gauge,
} from "lucide-react";
import { useT } from "@/lib/i18n";

const ICONS = {
  car: Car, bike: Bike, commercial: Truck, tractor: Tractor, phone: Smartphone, laptop: Laptop,
  kid: Baby, patient: HeartPulse, person: UserRound, pet: PawPrint, bag: Briefcase, luggage: Luggage,
  keys: KeyRound, door: DoorOpen, staff: IdCard,
};

const SERVICE_ICONS = { theft: Lock, family: Users, zones: Radar, sos_plus: Siren, road: Gauge };

export function ProductIcon({ product, size = 22 }) {
  const svc = product?.kind === "service" ? (product.services || []) : null;
  const Icon = svc ? (svc.length === 1 ? SERVICE_ICONS[svc[0]] || ShieldCheck : ShieldCheck) : ICONS[product?.key] || IdCard;
  return (
    <span className={`ns-tile tone-${product?.tone || "red"}`} aria-hidden="true">
      <Icon size={size} strokeWidth={2.1} />
    </span>
  );
}

// Back arrow + page title (+ an optional link on the right).
export function TopBar({ title, back, right }) {
  const nav = useNavigate();
  const { t } = useT();
  const goBack = () => {
    if (back) { nav(back); return; }
    if (window.history.length > 1) nav(-1); else nav("/dashboard");
  };
  return (
    <div className="ns-topbar">
      <button type="button" className="ns-iconbtn" onClick={goBack} aria-label={t("common.back")} data-testid="ns-back">
        <ChevronLeft size={24} />
      </button>
      <h1 className="ns-h1" style={{ flex: 1, minWidth: 0 }}>{title}</h1>
      {right}
    </div>
  );
}

// "Get protected": the two ways in, side by side.
export function BuyActivateTabs({ active }) {
  const { t } = useT();
  return (
    <nav className="ns-tabs" aria-label={t("shop.getProtected")}>
      <Link to="/shop" className="ns-tab" aria-current={active === "buy" ? "page" : undefined} data-testid="tab-buy">
        <b>{t("shop.buyQr")}</b><span>{t("shop.buyQrSub")}</span>
      </Link>
      <Link to="/activate" className="ns-tab" aria-current={active === "activate" ? "page" : undefined} data-testid="tab-activate">
        <b>{t("shop.activateQr")}</b><span>{t("shop.activateQrSub")}</span>
      </Link>
    </nav>
  );
}

export function Steps({ now }) {
  const { t } = useT();
  const steps = [t("shop.step.choose"), t("shop.step.details"), t("shop.step.pay")];
  return (
    <ol className="ns-steps" aria-label={t("shop.steps")}>
      {steps.map((s, i) => (
        <li key={s} className={i < now ? "done" : i === now ? "now" : ""} aria-current={i === now ? "step" : undefined}>
          {i + 1} · {s}
        </li>
      ))}
    </ol>
  );
}

export function Tick({ on }) {
  return <span className={`ns-tick${on ? " on" : ""}`} aria-hidden="true"><Check size={16} strokeWidth={3} /></span>;
}

export function FeatureList({ items, testid }) {
  if (!items?.length) return null;
  return (
    <ul className="ns-feats" data-testid={testid}>
      {items.map((f) => (
        <li key={f}><Check size={14} strokeWidth={3} /><span>{f}</span></li>
      ))}
    </ul>
  );
}
