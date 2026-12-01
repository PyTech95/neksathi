// Admin shell: a persistent left menu for every /admin page with the page on
// the right. On a desktop the menu can collapse to icons; on a phone it becomes
// a slide-in drawer opened from the "Menu" button.
import { useEffect, useMemo, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation } from "react-router-dom";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { can, isSuper } from "@/lib/adminPerms";
import {
  LayoutDashboard, Users, QrCode, Truck, Store, CreditCard, Tags as TagsIcon, Building2, BellRing,
  ShieldAlert, Phone, MessageSquare, Inbox, Mail, HardDrive, Smartphone, ChevronsLeft, ChevronsRight, Menu, X,
  UserCog, Lock,
} from "lucide-react";

// `perm` is the right an admin needs to see and open the item ("super" = Super Admin only).
const GROUPS = [
  { title: "Overview", items: [
    { to: "/admin", label: "Dashboard", icon: LayoutDashboard, end: true, perm: "dashboard" },
    { to: "/admin/users", label: "Users", icon: Users, perm: "users" },
  ] },
  { title: "QR & sales", items: [
    { to: "/admin/qr", label: "Car QR", icon: QrCode, perm: "qr" },
    { to: "/admin/orders", label: "QR orders", icon: Truck, perm: "orders" },
    { to: "/admin/dealers", label: "Distributors", icon: Store, perm: "dealers" },
    { to: "/admin/plans", label: "Vehicle plans", icon: CreditCard, perm: "plans" },
    { to: "/admin/tag-plans", label: "Tag plans", icon: TagsIcon, perm: "plans" },
    { to: "/admin/orgs", label: "Organizations", icon: Building2, perm: "orgs" },
  ] },
  { title: "Safety", items: [
    { to: "/admin/incidents", label: "Incidents", icon: BellRing, perm: "safety" },
    { to: "/admin/intruder", label: "Intruder captures", icon: ShieldAlert, perm: "safety" },
    { to: "/admin/calls", label: "Call logs", icon: Phone, perm: "safety" },
    { to: "/admin/comms", label: "Delivery reports", icon: MessageSquare, perm: ["safety", "support"] },
  ] },
  { title: "Support", items: [
    { to: "/admin/support", label: "Support inbox", icon: Inbox, badge: "open_tickets", perm: "support" },
    { to: "/admin/contacts", label: "Enquiries", icon: Mail, badge: "new_enquiries", perm: "support" },
  ] },
  { title: "System", items: [
    { to: "/admin/team", label: "Team and rights", icon: UserCog, perm: "super" },
    { to: "/admin/integrations", label: "Integrations", icon: HardDrive, perm: "super" },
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

const SIDE_KEY = "nk_admin_side";

export default function AdminLayout() {
  const loc = useLocation();
  const { user } = useAuth();
  const groups = useMemo(
    () => GROUPS.map((g) => ({ ...g, items: g.items.filter((it) => can(user, it.perm)) })).filter((g) => g.items.length),
    [user]);
  const current = itemFor(loc.pathname);
  const allowed = !current || can(user, current.perm);
  const firstAllowed = groups[0]?.items[0]?.to;
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(SIDE_KEY) === "1"; } catch { return false; } });
  const [open, setOpen] = useState(false);   // phone drawer
  const [inbox, setInbox] = useState({ open_tickets: 0, new_enquiries: 0 });

  // Close the drawer and refresh the inbox badges whenever the page changes.
  useEffect(() => {
    setOpen(false);
    api.get("/admin/inbox/summary").then((r) => setInbox(r.data || {})).catch(() => {});
  }, [loc.pathname]);

  const toggle = () => setCollapsed((c) => {
    const next = !c;
    try { localStorage.setItem(SIDE_KEY, next ? "1" : "0"); } catch { /* ignore */ }
    return next;
  });

  // A staff admin without the Dashboard right lands on their first section.
  if (!allowed && current?.to === "/admin" && firstAllowed) return <Navigate to={firstAllowed} replace />;

  return (
    <div className="admin-shell" data-testid="admin-shell">
      {open && <div className="admin-overlay" onClick={() => setOpen(false)} data-testid="admin-overlay" />}
      <aside className={`admin-side${collapsed ? " collapsed" : ""}${open ? " open" : ""}`} data-testid="admin-sidebar">
        <div className="admin-side-head">
          <span className="admin-side-title" data-testid="admin-role-title">{isSuper(user) ? "Super admin" : (user?.admin_title || "Admin")}</span>
          <button type="button" className="admin-side-btn admin-collapse" onClick={toggle} data-testid="admin-collapse"
            title={collapsed ? "Expand menu" : "Collapse menu"} aria-label={collapsed ? "Expand menu" : "Collapse menu"}>
            {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
          </button>
          <button type="button" className="admin-side-btn admin-close" onClick={() => setOpen(false)} data-testid="admin-drawer-close" aria-label="Close menu"><X size={18} /></button>
        </div>
        <nav>
          {groups.map((g) => (
            <div key={g.title}>
              <div className="admin-side-group">{g.title}</div>
              {g.items.map((it) => {
                const Ico = it.icon;
                const n = it.badge ? (inbox[it.badge] || 0) : 0;
                return (
                  <NavLink key={it.to} to={it.to} end={!!it.end} title={it.label}
                    className={({ isActive }) => `admin-link${isActive ? " active" : ""}`} data-testid={`side-${it.to}`}>
                    <Ico size={17} className="ico" />
                    <span className="lbl">{it.label}</span>
                    {n > 0 && <span className="bdg">{n}</span>}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
      </aside>
      <div className="admin-main">
        <div className="admin-mobilebar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)} data-testid="admin-menu-btn"><Menu size={16} /> Menu</button>
        </div>
        {allowed ? <Outlet /> : (
          <div className="page"><div className="container-nk">
            <div className="glass card-pad" style={{ maxWidth: 520, textAlign: "center", margin: "40px auto" }} data-testid="admin-no-access">
              <Lock size={30} style={{ color: "var(--accent)" }} />
              <h2 style={{ fontSize: 22, margin: "10px 0 6px" }}>You do not have access to this section</h2>
              <p className="muted">Ask the Super Admin to give you this right. You can open the sections shown in the menu.</p>
            </div>
          </div></div>
        )}
      </div>
    </div>
  );
}
