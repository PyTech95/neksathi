// Admin console frame: the left menu shows only the sections this admin may
// open. The server checks the same rights on every admin API.
import { useEffect, useMemo, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { can, isSuper } from "@/lib/adminPerms";
import AdminSearch from "@/components/AdminSearch";
import PanelShell from "@/components/PanelShell";
import SetOwnPassword from "@/components/SetOwnPassword";
import {
  LayoutDashboard, Users, QrCode, Truck, Store, CreditCard, Tags as TagsIcon, Building2, BellRing, Bell,
  ShieldAlert, Phone, MessageSquare, Inbox, Mail, HardDrive, Smartphone, UserCog, Lock, Wallet, Banknote,
  SlidersHorizontal, Gift, Percent, Images, Newspaper, ShieldCheck, Handshake, Siren, Activity, Star,
} from "lucide-react";

// `perm` is the right an admin needs to see and open the item ("super" = Super Admin only).
const GROUPS = [
  { title: "Overview", items: [
    { to: "/admin", label: "Dashboard", icon: LayoutDashboard, end: true, perm: "dashboard" },
    { to: "/admin/users", label: "Users", icon: Users, perm: "users" },
  ] },
  { title: "QR & sales", items: [
    { to: "/admin/qr", label: "QR stickers", icon: QrCode, badge: "approvals_direct", perm: "qr" },      // customers waiting for the admin's yes
    { to: "/admin/orders", label: "QR orders", icon: Truck, badge: "orders_todo", perm: "orders" },
    { to: "/admin/dealers", label: "Distributors", icon: Store, perm: "dealers" },
    { to: "/admin/plans", label: "Vehicle plans", icon: CreditCard, perm: "plans" },
    { to: "/admin/tag-plans", label: "Tag plans", icon: TagsIcon, perm: "plans" },
    { to: "/admin/service-plans", label: "Safety services", icon: ShieldCheck, perm: "plans" },
    { to: "/admin/packs", label: "Packs", icon: Gift, perm: "plans" },
    { to: "/admin/promo-codes", label: "Promo codes", icon: Percent, perm: "super" },      // opens System and tools on its "Promo codes" tab
    { to: "/admin/orgs", label: "Organizations", icon: Building2, perm: "orgs" },
  ] },
  { title: "Money", items: [
    { to: "/admin/wallets", label: "Distributor wallets", icon: Wallet, perm: ["finance", "dealers"] },
    { to: "/admin/withdrawals", label: "Withdraw requests", icon: Banknote, badge: "pending_withdrawals", perm: "finance" },
    { to: "/admin/referrals", label: "Referral report", icon: Gift, perm: "finance" },
    { to: "/admin/settings", label: "Commission and referral", icon: SlidersHorizontal, perm: "super" },
  ] },
  { title: "Safety", items: [
    { to: "/admin/alerts", label: "Alerts", icon: Bell, perm: ["dashboard", "safety"] },
    { to: "/admin/incidents", label: "Incidents", icon: BellRing, perm: "safety" },
    { to: "/admin/intruder", label: "Intruder captures", icon: ShieldAlert, perm: "safety" },
    { to: "/admin/crashes", label: "Crash reports", icon: Siren, perm: "safety" },
    { to: "/admin/calls", label: "Call logs", icon: Phone, perm: "safety" },
    { to: "/admin/comms", label: "Delivery reports", icon: MessageSquare, perm: ["safety", "support"] },
    { to: "/admin/safety-setup", label: "Helplines and blackspots", icon: Siren, perm: "safety" },
  ] },
  { title: "Support & content", items: [
    { to: "/admin/support", label: "Support inbox", icon: Inbox, badge: "open_tickets", perm: "support" },
    { to: "/admin/contacts", label: "Enquiries", icon: Mail, badge: "new_enquiries", perm: "support" },
    { to: "/admin/feedback", label: "Scan feedback", icon: Star, badge: "new_feedback", perm: ["support", "safety"] },
    { to: "/admin/partners", label: "Partner enquiries", icon: Handshake, badge: "new_partners", perm: ["support", "dealers"] },
    { to: "/admin/content", label: "Blog and social", icon: Newspaper, perm: "content" },
    { to: "/admin/home-page", label: "Home page slider", icon: Images, perm: "super" },
  ] },
  { title: "System", items: [
    { to: "/admin/team", label: "Team and rights", icon: UserCog, perm: "super" },
    { to: "/admin/security", label: "Security and activity", icon: ShieldCheck, perm: "super" },
    { to: "/admin/system", label: "System and tools", icon: Activity, perm: "super" },
    { to: "/admin/integrations", label: "Integrations", icon: HardDrive, perm: "super" },
    { to: "/admin/notification-settings", label: "Notification settings", icon: BellRing, perm: "super" },
    { to: "/admin/otp-settings", label: "OTP / SMS gateway", icon: Smartphone, perm: "super" },
  ] },
];
const ALL_ITEMS = GROUPS.flatMap((g) => g.items);

// The menu item a page belongs to: the longest menu address the page address starts with.
function itemFor(pathname) {
  let best = null;
  for (const it of ALL_ITEMS) {
    const hit = it.end ? pathname === it.to || pathname === it.to + "/" : pathname === it.to || pathname.startsWith(it.to + "/");
    if (hit && (!best || it.to.length > best.to.length)) best = it;
  }
  return best;
}

export default function AdminLayout() {
  const loc = useLocation();
  const { user } = useAuth();
  const groups = useMemo(
    () => GROUPS.map((g) => ({ ...g, items: g.items.filter((it) => can(user, it.perm)) })).filter((g) => g.items.length),
    [user]);
  const current = itemFor(loc.pathname);
  const allowed = !current || can(user, current.perm);
  const firstAllowed = groups[0]?.items[0]?.to;
  const [badges, setBadges] = useState({});

  // Refresh the menu badges whenever the page changes.
  useEffect(() => {
    api.get("/admin/inbox/summary").then((r) => setBadges(r.data || {})).catch(() => {});
  }, [loc.pathname]);

  // Signed in with a password someone else chose: set your own first.
  if (user?.must_change_password) return <SetOwnPassword />;

  // A staff admin without the Dashboard right lands on their first section.
  if (!allowed && current?.to === "/admin" && firstAllowed) return <Navigate to={firstAllowed} replace />;

  return (
    <PanelShell title={isSuper(user) ? "Super admin" : (user?.admin_title || "Admin")} groups={groups} badges={badges} testid="admin">
      <div className="admin-topbar"><AdminSearch /></div>
      {allowed ? <Outlet /> : (
        <div className="page"><div className="container-nk">
          <div className="glass card-pad" style={{ maxWidth: 520, textAlign: "center", margin: "40px auto" }} data-testid="admin-no-access">
            <Lock size={30} style={{ color: "var(--accent)" }} />
            <h2 style={{ fontSize: 22, margin: "10px 0 6px" }}>You do not have access to this section</h2>
            <p className="muted">Ask the Super Admin to give you this right. You can open the sections shown in the menu.</p>
          </div>
        </div></div>
      )}
    </PanelShell>
  );
}
