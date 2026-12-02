import { Link } from "react-router-dom";
import { COMPANY } from "@/lib/company";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";
import { QrCode, CreditCard, Lock, MapPin, Bell, Users, LifeBuoy, Settings as SettingsIcon, ShieldAlert, Car, Package, Receipt, Gift, ShoppingBag, ScanLine, FileText } from "lucide-react";

// `title` stays English (used for the data-testid); tkey/dkey drive the display.
const LINKS = [
  { to: "/vehicles", icon: Car, title: "Vehicles", tkey: "more.vehicles", dkey: "more.vehicles.sub" },
  { to: "/tags", icon: QrCode, title: "Tags", tkey: "more.tags", dkey: "more.tags.sub" },
  { to: "/documents", icon: FileText, title: "Papers", tkey: "more.docs", dkey: "more.docs.sub" },
  { to: "/cards", icon: CreditCard, title: "Cards", tkey: "more.cards", dkey: "more.cards.sub" },
  { to: "/theft-protection", icon: Lock, title: "Anti-Theft", tkey: "more.antitheft", dkey: "more.antitheft.sub" },
  { to: "/safe-zones", icon: MapPin, title: "Safe Zones", tkey: "more.zones", dkey: "more.zones.sub" },
  { to: "/alerts", icon: Bell, title: "Alerts", tkey: "more.alerts", dkey: "more.alerts.sub" },
  { to: "/community", icon: Users, title: "Community", tkey: "more.community", dkey: "more.community.sub" },
  { to: "/my-plans", icon: QrCode, title: "Plans", tkey: "more.plans", dkey: "more.plans.sub" },
  { to: "/orders", icon: Package, title: "My orders", tkey: "more.orders", dkey: "more.orders.sub" },
  { to: "/transactions", icon: Receipt, title: "Transactions", tkey: "more.transactions", dkey: "more.transactions.sub" },
  { to: "/referral", icon: Gift, title: "Refer & earn", tkey: "more.referral", dkey: "more.referral.sub" },
  { to: "/get-help", icon: LifeBuoy, title: "Support", tkey: "more.support", dkey: "more.support.sub" },
  { to: "/settings", icon: SettingsIcon, title: "Settings", tkey: "more.settings", dkey: "more.settings.sub" },
];

export default function More() {
  const { user } = useAuth();
  const { t } = useT();
  return (
    <div className="page" data-testid="more-page" style={{ maxWidth: 900, margin: "0 auto", padding: "28px 18px 96px" }}>
      <span className="chip"><LayoutIconFallback /> {t("nav.more")}</span>
      <h1 style={{ fontSize: 30, marginTop: 12, marginBottom: 4 }}>{t("more.title")}</h1>
      <p className="muted" style={{ marginTop: 0 }}>{t("more.sub")}</p>

      {/* The two ways to get protected, the same as on Home. */}
      <div className="grid grid-2" style={{ gap: 10, marginTop: 16, gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
        <Link to="/shop" className="btn btn-primary" style={{ justifyContent: "center", minHeight: 52, padding: "0 10px", fontSize: 14, whiteSpace: "nowrap" }} data-testid="more-buy"><ShoppingBag size={18} /> {t("shop.buyQr")}</Link>
        <Link to="/activate" className="btn btn-ghost" style={{ justifyContent: "center", minHeight: 52, padding: "0 10px", fontSize: 14, whiteSpace: "nowrap" }} data-testid="more-activate"><ScanLine size={18} /> {t("shop.activateQr")}</Link>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 12, marginTop: 18 }}>
        {LINKS.map(({ to, icon: Icon, title, tkey, dkey }) => (
          <Link key={to} to={to} className="glass glass-hover" data-testid={`more-${title.toLowerCase().replace(/\s/g, "-")}`}
            style={{ padding: 16, borderRadius: 16, textDecoration: "none", color: "var(--text)", display: "flex", flexDirection: "column", gap: 8 }}>
            <span style={{ width: 40, height: 40, borderRadius: 11, display: "grid", placeItems: "center", background: "rgba(233,37,70,.14)", border: "1px solid rgba(233,37,70,.4)", color: "#ff5a74" }}>
              <Icon size={20} />
            </span>
            <b style={{ fontSize: 14.5 }}>{t(tkey)}</b>
            <small className="muted" style={{ fontSize: 12 }}>{t(dkey)}</small>
          </Link>
        ))}
        {user?.is_admin && (
          <Link to="/admin" className="glass glass-hover" data-testid="more-admin" style={{ padding: 16, borderRadius: 16, textDecoration: "none", color: "var(--text)", display: "flex", flexDirection: "column", gap: 8 }}>
            <span style={{ width: 40, height: 40, borderRadius: 11, display: "grid", placeItems: "center", background: "rgba(233,37,70,.14)", border: "1px solid rgba(233,37,70,.4)", color: "#ff5a74" }}><ShieldAlert size={20} /></span>
            <b style={{ fontSize: 14.5 }}>{t("more.admin")}</b>
            <small className="muted" style={{ fontSize: 12 }}>{t("more.admin.sub")}</small>
          </Link>
        )}
      </div>

      <p className="muted" style={{ fontSize: 12.5, marginTop: 22, lineHeight: 1.9 }} data-testid="more-policies">
        {t("legal.title")}:{" "}
        {[["/terms", "legal.terms"], ["/refund-policy", "legal.refund"], ["/shipping-policy", "legal.shipping"], ["/privacy", "legal.privacy"]].map(([path, key], i) => (
          <span key={path}>{i > 0 && " · "}<a href={`${COMPANY.site}${path}`} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent, #e92546)" }} data-testid={`more-policy-${path.slice(1)}`}>{t(key)}</a></span>
        ))}
      </p>
    </div>
  );
}

function LayoutIconFallback() {
  return <QrCode size={13} />;
}
