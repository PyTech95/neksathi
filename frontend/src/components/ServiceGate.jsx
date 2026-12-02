// Shows the feature when the user has its safety service; otherwise a short
// offer card: what it does, its price, and "Get it" (pay in the basket).
import { useNavigate, Link } from "react-router-dom";
import { Lock, Users, Radar, Siren, Gauge, ShieldCheck } from "lucide-react";
import { useT } from "@/lib/i18n";
import { rupee } from "@/lib/pay";
import { useServices, offersFor, addServiceToCart } from "@/lib/services";
import { isNativeApp } from "@/lib/ringtone";

const ICONS = { theft: Lock, family: Users, zones: Radar, sos_plus: Siren, road: Gauge };

export function ServiceOffer({ service, compact, testid }) {
  const { t } = useT();
  const nav = useNavigate();
  const { plans } = useServices();
  const { single, bundle, any } = offersFor(plans, service);
  const Icon = ICONS[service] || ShieldCheck;
  const buy = (p) => nav(addServiceToCart(p));
  return (
    <div className="ns-card" style={{ display: "flex", flexDirection: "column", gap: 10, border: "2px dashed var(--panel-brd)" }} data-testid={testid || `svc-offer-${service}`}>
      <div className="ns-row" style={{ alignItems: "flex-start" }}>
        <span className="ns-tile tone-blue"><Icon size={20} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <b style={{ fontSize: 15.5 }}>{t("svc.get", { name: t(`svcn.${service}`) })}</b>
          <div className="ns-sub" style={{ fontSize: 13 }}>{t(`svcn.${service}.line`)}</div>
        </div>
      </div>
      {!compact && <div className="ns-sub" style={{ fontSize: 12.5 }}>{t("svc.lockedNote")}</div>}
      {any ? (
        <div className="ns-row" style={{ gap: 8, flexWrap: "wrap" }}>
          {single && <button type="button" className="ns-btn" style={{ flex: "1 1 auto", minHeight: 44 }} onClick={() => buy(single)} data-testid={`svc-buy-${service}`}>{t("svc.getFor", { price: rupee(single.price_cents) })}</button>}
          {bundle && <button type="button" className={`ns-btn ${single ? "ns-btn-ghost" : ""}`} style={{ flex: "1 1 auto", minHeight: 44 }} onClick={() => buy(bundle)} data-testid={`svc-bundle-${service}`}>{t("svc.inBundle", { name: bundle.name, price: rupee(bundle.price_cents) })}</button>}
        </div>
      ) : (
        <Link to="/get-help" className="ns-link">{t("svc.askUs")}</Link>
      )}
    </div>
  );
}

// children = the feature. nativeOnly: on the website show nothing instead of an offer.
export default function ServiceGate({ service, children, nativeOnly, compact, spaced }) {
  const { has, ready } = useServices();
  if (!ready || has(service)) return children || null;
  if (nativeOnly && !isNativeApp()) return null;
  const offer = <ServiceOffer service={service} compact={compact} />;
  return spaced ? <div style={{ marginTop: 18 }}>{offer}</div> : offer;
}
