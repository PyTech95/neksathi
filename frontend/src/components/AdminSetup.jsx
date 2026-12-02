// Admin dashboard: "Getting started". The few things that must exist before
// the app can sell, each with a tick and a button that opens the right page.
// It hides itself when everything is done.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Circle, ArrowRight } from "lucide-react";
import api from "@/lib/api";

export default function AdminSetup() {
  const [st, setSt] = useState(null);
  useEffect(() => {
    let live = true;
    const count = (p) => p.then((n) => n).catch(() => null);
    Promise.all([
      count(api.get("/plans").then((r) => (Array.isArray(r.data) ? r.data.filter((p) => p.active !== false).length : 0))),
      count(api.get("/tag-plans").then((r) => (r.data?.items || []).filter((p) => p.active !== false).length)),
      count(api.get("/service-plans").then((r) => (r.data?.items || []).length)),
      count(api.get("/admin/qr/batches").then((r) => (r.data?.batches || []).length)),
      count(api.get("/admin/vendors").then((r) => (r.data?.items || []).length)),
      count(api.get("/packs").then((r) => (r.data?.items || []).length)),
    ]).then(([vehicle, tag, service, batches, vendors, packs]) => { if (live) setSt({ vehicle, tag, service, batches, vendors, packs }); });
    return () => { live = false; };
  }, []);
  if (!st) return null;
  // A count that could not be loaded (no right to see it) is left out, not shown as missing.
  const steps = [
    { key: "vehicle", n: st.vehicle, title: "Make a vehicle QR plan", sub: "Name, price and days for car, bike, truck or tractor stickers.", to: "/admin/plans", cta: "Make a plan" },
    { key: "tag", n: st.tag, title: "Make a tag QR plan", sub: "For phone, bag, child, pet, keys or doorbell tags.", to: "/admin/tag-plans", cta: "Make a plan" },
    { key: "service", n: st.service, title: "Make a safety service plan", sub: "Sell theft protection, family, safe zones, SOS plus or road safety.", to: "/admin/service-plans", cta: "Make a plan" },
    { key: "batches", n: st.batches, title: "Make QR stickers", sub: "Stickers for company stock or straight for a distributor.", to: "/admin/qr", cta: "Make stickers" },
    { key: "vendors", n: st.vendors, title: "Add a distributor", sub: "A shop or person who sells Nek Sathi for you.", to: "/admin/dealers", cta: "Add one" },
    { key: "packs", n: st.packs, title: "Create a pack (optional)", sub: "Several plans together at one lower price.", to: "/admin/packs", cta: "Create a pack", optional: true },
  ].filter((s) => s.n !== null);
  const must = steps.filter((s) => !s.optional);
  const done = must.filter((s) => s.n > 0).length;
  if (!must.length || done === must.length) return null;

  return (
    <section className="glass card-pad" style={{ marginBottom: 20 }} aria-label="Getting started" data-testid="admin-setup">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <h2 style={{ fontSize: 18 }}>Getting started</h2>
        <span className="chip" data-testid="admin-setup-count">{done} of {must.length} done</span>
      </div>
      <p className="muted" style={{ fontSize: 13, margin: "4px 0 10px" }}>Finish these and customers and distributors can start buying.</p>
      <div style={{ display: "flex", flexDirection: "column" }}>
        {steps.map((s, i) => {
          const ok = s.n > 0;
          return (
            <div key={s.key} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "10px 0", borderTop: i ? "1px solid rgba(179,18,47,.12)" : "none" }} data-testid={`admin-setup-${s.key}`}>
              {ok ? <CheckCircle2 size={22} color="#16a34a" style={{ flex: "0 0 auto" }} /> : <Circle size={22} className="muted" style={{ flex: "0 0 auto" }} />}
              <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                <b style={{ fontSize: 14.5, textDecoration: ok ? "line-through" : "none", opacity: ok ? 0.6 : 1 }}>{s.title}</b>
                {!ok && <div className="muted" style={{ fontSize: 12.5 }}>{s.sub}</div>}
              </div>
              {!ok && <Link to={s.to} className={`btn btn-sm ${s.optional ? "btn-ghost" : "btn-primary"}`} data-testid={`admin-setup-go-${s.key}`}>{s.cta} <ArrowRight size={14} /></Link>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
