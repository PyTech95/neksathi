// Big "what do you want to do?" buttons at the top of a home page (admin,
// distributor): an icon, a plain name and one line, so nobody has to hunt
// through a menu for the common jobs.
import { Link } from "react-router-dom";

export default function QuickTiles({ title, tiles, testid = "quick-tiles" }) {
  if (!tiles?.length) return null;
  return (
    <section aria-label={title} data-testid={testid} style={{ marginBottom: 20 }}>
      {title && <h2 style={{ fontSize: 15, margin: "0 2px 8px", fontWeight: 800 }}>{title}</h2>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        {tiles.map(({ to, Icon, title: name, sub, primary, tid }) => (
          <Link key={to} to={to} data-testid={tid}
            style={{ textDecoration: "none", display: "flex", flexDirection: "column", gap: 6, padding: "14px 14px", borderRadius: 16, minHeight: 92, minWidth: 0,
              color: primary ? "#fff" : "var(--text)", background: primary ? "linear-gradient(100deg, var(--violet-2), var(--cyan-2))" : "var(--panel, rgba(255,255,255,.04))",
              border: primary ? "2px solid transparent" : "2px solid rgba(179,18,47,.16)", boxShadow: primary ? "0 10px 30px -14px rgba(179,18,47,.7)" : "none" }}>
            <Icon size={22} strokeWidth={2.1} />
            <b style={{ fontSize: 14.5, lineHeight: 1.25 }}>{name}</b>
            <small style={{ fontSize: 12, lineHeight: 1.35, opacity: primary ? 0.92 : 0.7 }}>{sub}</small>
          </Link>
        ))}
      </div>
    </section>
  );
}
