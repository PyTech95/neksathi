// Partner enquiries: people who filled "Become a partner" on the website.
// Call them, then mark the enquiry as contacted / converted / closed.
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { dt, errText } from "@/lib/money";
import { useAuth } from "@/context/AuthContext";
import { can } from "@/lib/adminPerms";
import Pager from "@/components/Pager";
import { Handshake, Phone, Mail, MessageCircle, Search, Info, MapPin, Store } from "lucide-react";

const TABS = [["new", "New"], ["contacted", "Contacted"], ["converted", "Became partner"], ["closed", "Closed"], ["", "All"]];
const PILL = { new: "pill-warn", contacted: "pill-info", converted: "pill-ok", closed: "pill-muted" };
const TEXT = { new: "New", contacted: "Contacted", converted: "Became partner", closed: "Closed" };
const NEXT = { new: [["contacted", "Mark as contacted"], ["closed", "Close"]], contacted: [["converted", "Became partner"], ["closed", "Close"]], converted: [["contacted", "Move back to contacted"]], closed: [["new", "Open again"]] };
const wa = (p) => { const d = String(p || "").replace(/\D/g, ""); return `https://wa.me/${d.length === 10 ? "91" + d : d}`; };

export default function AdminPartners() {
  const { user } = useAuth();
  const [tab, setTab] = useState("new");
  const [q, setQ] = useState("");
  const [skip, setSkip] = useState(0);
  const [limit, setLimit] = useState(25);
  const [d, setD] = useState(null);
  const [notes, setNotes] = useState({});
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const p = new URLSearchParams();
    if (tab) p.set("status", tab);
    if (q.trim()) p.set("q", q.trim());
    p.set("skip", skip); p.set("limit", limit);
    try { const r = (await api.get(`/admin/partners?${p.toString()}`)).data; setD(r); setErr(""); }
    catch (e) { setD({ items: [], total: 0, counts: {} }); setErr(errText(e, "Could not load.")); }
  }, [tab, q, skip, limit]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);

  const update = async (p, body, text) => {
    try { await api.patch(`/admin/partners/${p.id}`, body); setMsg(text); load(); }
    catch (e) { setErr(errText(e, "Could not save.")); }
  };

  return (
    <div className="page" data-testid="admin-partners-page">
      <div className="container-nk" style={{ maxWidth: 900 }}>
        <h1 className="nk-title" style={{ marginBottom: 6 }}><Handshake size={26} /> <span>Partner <span className="neon">enquiries</span></span></h1>
        <p className="muted" style={{ marginBottom: 14 }}>People who filled the “Become a partner” form on the website. Call them and keep the status up to date.</p>
        {msg && <div className="nk-banner ok" style={{ marginBottom: 12 }} data-testid="partners-msg"><Info size={18} /> <span>{msg}</span></div>}
        {err && <div className="nk-banner danger" style={{ marginBottom: 12 }}><Info size={18} /> <span>{err}</span></div>}

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 14 }}>
          <div className="admin-seg" style={{ display: "inline-flex", flexWrap: "wrap" }}>
            {TABS.map(([k, label]) => <button key={k} type="button" className={tab === k ? "on" : ""} onClick={() => { setSkip(0); setTab(k); }} data-testid={`partners-tab-${k || "all"}`}>{label}{k && d?.counts?.[k] ? ` (${d.counts[k]})` : ""}</button>)}
          </div>
          <div style={{ flex: 1, minWidth: 200, display: "flex", alignItems: "center", gap: 8 }}>
            <Search size={16} className="muted" style={{ flex: "0 0 auto" }} />
            <input className="input" placeholder="Search name, company, city or number" value={q} onChange={(e) => { setSkip(0); setQ(e.target.value); }} data-testid="partners-search" />
          </div>
        </div>

        {!d ? <div className="spinner" /> : d.items.length === 0 ? (
          <div className="glass card-pad" style={{ textAlign: "center", padding: 30 }} data-testid="partners-empty"><p className="muted">{tab === "new" && !q ? "No new enquiry. All clear." : "Nothing here."}</p></div>
        ) : d.items.map((p) => (
          <div key={p.id} className="glass card-pad" style={{ padding: 18, marginBottom: 12 }} data-testid={`partner-${p.id}`}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div style={{ minWidth: 0 }}>
                <h3 style={{ fontSize: 17, overflowWrap: "anywhere" }}>{p.name}{p.company ? <span className="muted" style={{ fontWeight: 500 }}> · {p.company}</span> : null}</h3>
                <p className="muted nk-inline" style={{ fontSize: 12.5, gap: 6, flexWrap: "wrap" }}>{p.partner_type && <span style={{ textTransform: "capitalize" }}>{p.partner_type} ·</span>}{p.city && <span className="nk-inline"><MapPin size={12} /> {p.city} ·</span>}<span>{dt(p.created_at)}</span></p>
              </div>
              <span className={`pill ${PILL[p.status] || "pill-muted"}`} style={{ alignSelf: "flex-start" }} data-testid={`partner-status-${p.id}`}>{TEXT[p.status] || p.status}</span>
            </div>
            {p.message && <p style={{ fontSize: 14, marginTop: 10, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{p.message}</p>}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              <a className="btn btn-primary btn-sm" href={`tel:${p.phone}`} data-testid={`partner-call-${p.id}`}><Phone size={14} /> {p.phone}</a>
              <a className="btn btn-ghost btn-sm" href={wa(p.phone)} target="_blank" rel="noreferrer" data-testid={`partner-wa-${p.id}`}><MessageCircle size={14} /> WhatsApp</a>
              {p.email && <a className="btn btn-ghost btn-sm" href={`mailto:${p.email}`}><Mail size={14} /> Email</a>}
              {p.status === "converted" && can(user, "dealers") && <Link className="btn btn-ghost btn-sm" to="/admin/dealers"><Store size={14} /> Add as distributor</Link>}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              <input className="input" style={{ flex: 1, minWidth: 180 }} placeholder="Short note (for example: call back on Monday)" maxLength={500}
                value={notes[p.id] ?? p.note ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [p.id]: e.target.value }))} data-testid={`partner-note-${p.id}`} />
              {notes[p.id] != null && notes[p.id] !== (p.note || "") && <button className="btn btn-ghost btn-sm" onClick={() => update(p, { note: notes[p.id] }, "Note saved.")} data-testid={`partner-note-save-${p.id}`}>Save note</button>}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10, alignItems: "center" }}>
              {(NEXT[p.status] || NEXT.new).map(([s, label]) => <button key={s} className="btn btn-ghost btn-sm" onClick={() => update(p, { status: s }, `Marked: ${TEXT[s]}.`)} data-testid={`partner-set-${s}-${p.id}`}>{label}</button>)}
              {p.updated_by_name && <span className="muted" style={{ fontSize: 12 }}>Last changed by {p.updated_by_name} · {dt(p.updated_at)}</span>}
            </div>
          </div>
        ))}
        {d && d.total > limit && <Pager skip={skip} limit={limit} total={d.total} onSkip={setSkip} onLimit={(n) => { setLimit(n); setSkip(0); }} />}
      </div>
    </div>
  );
}
