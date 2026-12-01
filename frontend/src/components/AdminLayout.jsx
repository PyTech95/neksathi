// Admin shell: a persistent left menu for every /admin page with the page on
// the right. On a desktop the menu can collapse to icons; on a phone it becomes
// a slide-in drawer opened from the "Menu" button.
import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import api from "@/lib/api";
import {
  LayoutDashboard, Users, QrCode, Truck, Store, CreditCard, Tags as TagsIcon, Building2, BellRing,
  ShieldAlert, Phone, MessageSquare, Inbox, Mail, HardDrive, Smartphone, ChevronsLeft, ChevronsRight, Menu, X,
} from "lucide-react";

const GROUPS = [
  { title: "Overview", items: [
    { to: "/admin", label: "Dashboard", icon: LayoutDashboard, end: true },
    { to: "/admin/users", label: "Users", icon: Users },
  ] },
  { title: "QR & sales", items: [
    { to: "/admin/qr", label: "Car QR", icon: QrCode },
    { to: "/admin/orders", label: "QR orders", icon: Truck },
    { to: "/admin/dealers", label: "Dealers", icon: Store },
    { to: "/admin/plans", label: "Vehicle plans", icon: CreditCard },
    { to: "/admin/tag-plans", label: "Tag plans", icon: TagsIcon },
    { to: "/admin/orgs", label: "Organizations", icon: Building2 },
  ] },
  { title: "Safety", items: [
    { to: "/admin/incidents", label: "Incidents", icon: BellRing },
    { to: "/admin/intruder", label: "Intruder captures", icon: ShieldAlert },
    { to: "/admin/calls", label: "Call logs", icon: Phone },
    { to: "/admin/comms", label: "Delivery reports", icon: MessageSquare },
  ] },
  { title: "Support", items: [
    { to: "/admin/support", label: "Support inbox", icon: Inbox, badge: "open_tickets" },
    { to: "/admin/contacts", label: "Enquiries", icon: Mail, badge: "new_enquiries" },
  ] },
  { title: "System", items: [
    { to: "/admin/integrations", label: "Integrations", icon: HardDrive },
    { to: "/admin/otp-settings", label: "OTP / SMS gateway", icon: Smartphone },
  ] },
];

const SIDE_KEY = "nk_admin_side";

export default function AdminLayout() {
  const loc = useLocation();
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

  return (
    <div className="admin-shell" data-testid="admin-shell">
      {open && <div className="admin-overlay" onClick={() => setOpen(false)} data-testid="admin-overlay" />}
      <aside className={`admin-side${collapsed ? " collapsed" : ""}${open ? " open" : ""}`} data-testid="admin-sidebar">
        <div className="admin-side-head">
          <span className="admin-side-title">Super admin</span>
          <button type="button" className="admin-side-btn admin-collapse" onClick={toggle} data-testid="admin-collapse"
            title={collapsed ? "Expand menu" : "Collapse menu"} aria-label={collapsed ? "Expand menu" : "Collapse menu"}>
            {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
          </button>
          <button type="button" className="admin-side-btn admin-close" onClick={() => setOpen(false)} data-testid="admin-drawer-close" aria-label="Close menu"><X size={18} /></button>
        </div>
        <nav>
          {GROUPS.map((g) => (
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
        <Outlet />
      </div>
    </div>
  );
}
