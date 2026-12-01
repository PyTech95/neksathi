// One search box for the whole admin panel: type a mobile number, a vehicle
// number, a QR serial, a tracking number or a distributor name and jump there.
// Results only come from the sections this admin may open.
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import api from "@/lib/api";
import { Search, X } from "lucide-react";

export default function AdminSearch() {
  const [q, setQ] = useState("");
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  const input = useRef(null);
  const nav = useNavigate();
  const loc = useLocation();

  useEffect(() => { setRes(null); setQ(""); }, [loc.pathname]);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 3) { setRes(null); return undefined; }
    setBusy(true);
    const t = setTimeout(() => {
      api.get(`/admin/search?q=${encodeURIComponent(text)}`).then((r) => setRes(r.data)).catch(() => setRes({ groups: [] })).finally(() => setBusy(false));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setRes(null); };
    const key = (e) => {
      if (e.key === "/" && !/input|textarea|select/i.test(document.activeElement?.tagName || "")) { e.preventDefault(); input.current?.focus(); }
      if (e.key === "Escape") { setRes(null); input.current?.blur(); }
    };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key); };
  }, []);

  const first = res?.groups?.[0]?.items?.[0];
  const go = (to) => { setRes(null); setQ(""); nav(to); };

  return (
    <div className="admin-search" ref={box} data-testid="admin-search">
      <form onSubmit={(e) => { e.preventDefault(); if (first) go(first.to); }} className="admin-search-box">
        <Search size={16} className="muted" style={{ flex: "0 0 auto" }} />
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search mobile, vehicle number, QR serial, tracking number…" aria-label="Search the admin panel" data-testid="admin-search-input" />
        {q && <button type="button" onClick={() => { setQ(""); setRes(null); }} aria-label="Clear" className="admin-search-x"><X size={15} /></button>}
      </form>
      {q.trim().length >= 3 && (res || busy) && (
        <div className="glass admin-search-drop" data-testid="admin-search-results">
          {!res ? <p className="muted" style={{ fontSize: 13, padding: "6px 8px" }}>Searching…</p>
            : res.groups.length === 0 ? <p className="muted" style={{ fontSize: 13, padding: "6px 8px" }} data-testid="admin-search-empty">Nothing found for “{q.trim()}”.</p>
            : res.groups.map((g) => (
              <div key={g.name}>
                <div className="admin-search-group">{g.name}</div>
                {g.items.map((it, i) => (
                  <button type="button" key={g.name + i} className="admin-search-item" onClick={() => go(it.to)} data-testid={`admin-search-item-${g.name}-${i}`}>
                    <b>{it.title}</b>{it.sub && <small>{it.sub}</small>}
                  </button>
                ))}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
