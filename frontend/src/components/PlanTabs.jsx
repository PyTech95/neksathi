// Admin: every kind of plan side by side, so every product and service
// we sell is one tap away (vehicle stickers, tag stickers, safety services).
import { Link } from "react-router-dom";

const TABS = [
  { to: "/admin/plans", key: "vehicle", label: "Vehicle QR plans", sub: "Car, bike, truck, tractor" },
  { to: "/admin/tag-plans", key: "tag", label: "Tag QR plans", sub: "Phone, bag, child, pet, keys, door…" },
  { to: "/admin/service-plans", key: "service", label: "Safety services", sub: "Theft, family, safe zones, SOS plus, road" },
  { to: "/admin/packs", key: "pack", label: "Packs", sub: "Several plans together at one price" },
];

export default function PlanTabs({ active }) {
  return (
    <nav aria-label="Kinds of plan" data-testid="plan-tabs" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8, marginBottom: 18 }}>
      {TABS.map((t) => {
        const on = t.key === active;
        return (
          <Link key={t.key} to={t.to} aria-current={on ? "page" : undefined} data-testid={`plan-tab-${t.key}`}
            style={{ textDecoration: "none", color: "inherit", padding: "12px 14px", borderRadius: 14, background: on ? "rgba(233,37,70,.10)" : "var(--panel, transparent)", border: on ? "2px solid #e92546" : "2px solid rgba(179,18,47,.16)" }}>
            <b style={{ display: "block", fontSize: 14.5 }}>{t.label}</b>
            <small className="muted" style={{ fontSize: 11.5, lineHeight: 1.35, display: "block" }}>{t.sub}</small>
          </Link>
        );
      })}
    </nav>
  );
}
