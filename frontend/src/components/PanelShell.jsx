// The frame used by the admin console and the distributor portal: a menu on the
// left and the page on the right. On a desktop the menu can fold to icons; on a
// phone it is a drawer opened from the "Menu" button.
import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { ChevronsLeft, ChevronsRight, Menu, X } from "lucide-react";

export default function PanelShell({ title, groups, badges = {}, storageKey = "nk_admin_side", testid = "admin", children }) {
  const loc = useLocation();
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(storageKey) === "1"; } catch { return false; } });
  const [open, setOpen] = useState(false);   // phone drawer

  useEffect(() => { setOpen(false); }, [loc.pathname]);

  const toggle = () => setCollapsed((c) => {
    const next = !c;
    try { localStorage.setItem(storageKey, next ? "1" : "0"); } catch { /* ignore */ }
    return next;
  });

  return (
    <div className="admin-shell" data-testid={`${testid}-shell`}>
      {open && <div className="admin-overlay" onClick={() => setOpen(false)} data-testid={`${testid}-overlay`} />}
      <aside className={`admin-side${collapsed ? " collapsed" : ""}${open ? " open" : ""}`} data-testid={`${testid}-sidebar`}>
        <div className="admin-side-head">
          <span className="admin-side-title" data-testid={`${testid}-role-title`}>{title}</span>
          <button type="button" className="admin-side-btn admin-collapse" onClick={toggle} data-testid={`${testid}-collapse`}
            title={collapsed ? "Expand menu" : "Collapse menu"} aria-label={collapsed ? "Expand menu" : "Collapse menu"}>
            {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
          </button>
          <button type="button" className="admin-side-btn admin-close" onClick={() => setOpen(false)} data-testid={`${testid}-drawer-close`} aria-label="Close menu"><X size={18} /></button>
        </div>
        <nav>
          {groups.map((g) => (
            <div key={g.title}>
              <div className="admin-side-group">{g.title}</div>
              {g.items.map((it) => {
                const Ico = it.icon;
                const n = it.badge ? (badges[it.badge] || 0) : 0;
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
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)} data-testid={`${testid}-menu-btn`}><Menu size={16} /> Menu</button>
        </div>
        {children}
      </div>
    </div>
  );
}
