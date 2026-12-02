import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { Home, Shield, Users, QrCode, LayoutGrid, Smartphone, Wallet, Settings as SettingsIcon } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";
import { maybeAutoOpenCallSetup } from "@/lib/callsetup";

// `label` stays English (used for the data-testid); `tkey` is the display key.
const TABS = [
  { to: "/dashboard", icon: Home, label: "Home", tkey: "nav.home" },
  { to: "/safety", icon: Shield, label: "Safety", tkey: "nav.safety" },
  { to: "/family", icon: Users, label: "Family", tkey: "nav.family" },
  { to: "/scanner", icon: QrCode, label: "Smart QR", tkey: "nav.smartqr" },
  { to: "/more", icon: LayoutGrid, label: "More", tkey: "nav.more" },
  { to: "/settings", icon: SettingsIcon, label: "Settings", tkey: "nav.settings" },
];

// A distributor can only use the distributor portal: its main pages, one tap away.
const DEALER_TABS = [
  { to: "/dealer", icon: Home, label: "Home", tkey: "nav.home" },
  { to: "/dealer/assign", icon: Smartphone, label: "Activate", tkey: "nav.dealerActivate" },
  { to: "/dealer/customers", icon: Users, label: "Customers", tkey: "nav.dealerCustomers" },
  { to: "/dealer/wallet", icon: Wallet, label: "Wallet", tkey: "nav.dealerWallet" },
  { to: "/dealer/profile", icon: SettingsIcon, label: "Settings", tkey: "nav.settings" },
];

// An organization is likewise limited to its own portal.
const ORG_TABS = [
  { to: "/org", icon: Home, label: "Home", tkey: "nav.home" },
  { to: "/org/profile", icon: SettingsIcon, label: "Settings", tkey: "nav.settings" },
];

// Fixed bottom tab bar for the mobile app (logged-in users).
export default function BottomNav() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { t } = useT();
  const tabs = user?.is_dealer ? DEALER_TABS : user?.is_org ? ORG_TABS : TABS;
  // Reserve space at the bottom of pages so content isn't hidden behind the bar.
  useEffect(() => {
    document.body.classList.add("has-bottomnav");
    maybeAutoOpenCallSetup(); // permissions screen at app open while any permission is off
    return () => document.body.classList.remove("has-bottomnav");
  }, []);
  // The real height of this bar (it differs per phone: gesture bar, font size)
  // as --nav-h, so pages and the bars above it leave exactly that much room.
  const navRef = useRef(null);
  useEffect(() => {
    const el = navRef.current;
    if (!el) return undefined;
    const set = () => { try { document.documentElement.style.setProperty("--nav-h", `${Math.ceil(el.getBoundingClientRect().height)}px`); } catch (_) { /* ignore */ } };
    set();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(set) : null;
    if (ro) ro.observe(el);
    window.addEventListener("resize", set);
    return () => { if (ro) ro.disconnect(); window.removeEventListener("resize", set); };
  }, []);
  const isActive = (to) =>
    (to === "/dashboard" || to === "/dealer" || to === "/org") ? pathname === to : pathname.startsWith(to);
  return (
    <nav ref={navRef} className="bottom-nav" data-testid="bottom-nav">
      {tabs.map(({ to, icon: Icon, label, tkey }) => {
        const active = isActive(to);
        return (
          <Link
            key={to}
            to={to}
            className={`bn-item${active ? " active" : ""}`}
            data-testid={`bn-${label.toLowerCase().replace(/\s/g, "-")}`}
          >
            <Icon size={21} />
            <span>{t(tkey)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
