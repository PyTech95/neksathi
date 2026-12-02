// Ratings from people who scanned a vehicle QR, given after the problem was solved.
import { useCallback, useEffect, useRef, useState } from "react";
import api from "@/lib/api";
import Pager from "@/components/Pager";
import { INCIDENT_META } from "@/components/IncidentCard";
import { Star, Phone, MessageCircle, RefreshCw } from "lucide-react";

const FILTERS = [
  { key: "", label: "All" },
  { key: "new", label: "New" },
  { key: "5", label: "5 stars" },
  { key: "low", label: "1–2 stars or not satisfied" },
  { key: "unhappy", label: "Not satisfied" },
];
const DAYS = [7, 30, 90, 365];

const digits = (v) => String(v || "").replace(/\D/g, "");
const ten = (v) => { const d = digits(v); return d.length === 12 && d.startsWith("91") ? d.slice(2) : d; };
const when = (v) => {
  if (!v) return "";
  const s = String(v);
  const d = new Date(/([zZ]|[+-]\d{2}:?\d{2})$/.test(s) ? s : `${s}Z`);
  return Number.isFinite(d.getTime()) ? d.toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function StarRow({ n }) {
  return (
    <span aria-label={`${n} out of 5 stars`} role="img" style={{ display: "inline-flex", gap: 2 }}>
      {[1, 2, 3, 4, 5].map((i) => <Star key={i} size={17} fill={i <= n ? "#f5a524" : "none"} color={i <= n ? "#d98a0b" : "var(--muted)"} strokeWidth={1.6} />)}
    </span>
  );
}

function Tile({ label, value, accent, testid }) {
  return (
    <div className="glass card-pad" style={{ padding: "12px 14px" }} data-testid={testid}>
      <div className="muted" style={{ fontSize: 12 }}>{label}</div>
      <div className="stat-num" style={{ fontSize: 24, color: accent || "var(--text)" }}>{value}</div>
    </div>
  );
}

export default function AdminFeedback() {
  const [rating, setRating] = useState("");
  const [days, setDays] = useState(30);
  const [skip, setSkip] = useState(0);
  const [limit, setLimit] = useState(25);
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const markedSeen = useRef(false);

  const load = useCallback(async () => {
    setErr("");
    try {
      const p = new URLSearchParams({ skip, limit, days });
      if (rating) p.set("rating", rating);
      const r = (await api.get(`/admin/feedback?${p.toString()}`)).data;
      setData(r);
      // Opening the page clears the menu badge (the "New" labels stay until the next visit).
      if (!markedSeen.current && r.summary?.new) {
        markedSeen.current = true;
        api.post("/admin/feedback/seen").catch(() => {});
      }
    } catch (e) { setErr(e?.response?.data?.detail || "Could not load feedback."); }
  }, [skip, limit, days, rating]);
  useEffect(() => { load(); }, [load]);

  const today = data?.summary?.today || {};
  const month = data?.summary?.last_30_days || {};

  return (
    <div className="page" data-testid="admin-feedback-page">
      <div className="container-nk">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
          <div>
            <h1 style={{ fontSize: 32 }}><Star size={26} style={{ verticalAlign: "-4px" }} /> Scan <span className="neon">feedback</span></h1>
            <p className="muted">Ratings from people who scanned a vehicle QR, after the problem was solved.</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label htmlFor="fb-days" className="muted" style={{ fontSize: 13 }}>Show</label>
            <select id="fb-days" className="input" style={{ width: 150 }} value={days} onChange={(e) => { setSkip(0); setDays(Number(e.target.value)); }} data-testid="feedback-days">
              {DAYS.map((d) => <option key={d} value={d}>Last {d} days</option>)}
            </select>
            <button className="btn btn-ghost btn-sm" onClick={load} aria-label="Refresh" data-testid="feedback-refresh"><RefreshCw size={15} /></button>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 16 }}>
          <Tile label="Average today" value={today.average != null ? `${today.average} ★` : "–"} testid="feedback-avg-today" />
          <Tile label="Ratings today" value={today.count ?? 0} testid="feedback-count-today" />
          <Tile label="Not satisfied today" value={today.not_satisfied ?? 0} accent={today.not_satisfied ? "var(--danger)" : undefined} testid="feedback-unhappy-today" />
          <Tile label="Average, last 30 days" value={month.average != null ? `${month.average} ★` : "–"} testid="feedback-avg-month" />
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }} role="group" aria-label="Filter">
          {FILTERS.map((f) => (
            <button key={f.key || "all"} type="button" className={`ps-chip ${rating === f.key ? "ps-chip-on" : ""}`} aria-pressed={rating === f.key}
              onClick={() => { setSkip(0); setRating(f.key); }} data-testid={`feedback-filter-${f.key || "all"}`}>
              {f.label}{f.key === "new" && data?.summary?.new ? ` (${data.summary.new})` : ""}
            </button>
          ))}
        </div>

        {err && <p style={{ color: "var(--danger)" }} role="alert">{err}</p>}
        {!data && !err && <div className="spinner" />}
        {data && (
          <div className="grid" style={{ gap: 12 }}>
            {data.items.length === 0 && <p className="muted" data-testid="feedback-empty">No feedback for this filter yet.</p>}
            {data.items.map((f) => {
              const m = INCIDENT_META[f.type];
              const phone = ten(f.scanner_phone);
              const facts = [];
              if (f.eta_minutes) facts.push(`Owner said ${f.eta_minutes} min`);
              if (f.solved_in_minutes != null) facts.push(`Solved in ${plural(f.solved_in_minutes, "minute", "minutes")}`);
              if (f.resolved_by) facts.push(f.resolved_by === "scanner" ? "Marked solved by the person who scanned" : "Marked solved by the owner");
              if (f.realerts_used) facts.push(`Alerted again ${plural(f.realerts_used, "time", "times")}`);
              return (
                <div key={f.id} className="glass card-pad" style={{ padding: 16 }} data-testid={`feedback-${f.id}`}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      {f.satisfied && f.stars ? <StarRow n={f.stars} /> : null}
                      {!f.seen && <span className="pill pill-info">New</span>}
                    </div>
                    <span className={`pill ${f.satisfied ? "pill-ok" : ""}`} style={f.satisfied ? undefined : { background: "rgba(255,59,92,.14)", color: "var(--danger)" }} data-testid={`feedback-verdict-${f.id}`}>
                      {f.satisfied ? "Satisfied" : "Not satisfied"}
                    </span>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: 15, marginTop: 8 }}>{m ? m.label : f.type} · {f.number_plate}</div>
                  {facts.length > 0 && <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>{facts.join(" · ")}</div>}
                  {f.comment && <p style={{ fontSize: 14, marginTop: 8, whiteSpace: "pre-wrap", wordBreak: "break-word" }} data-testid={`feedback-comment-${f.id}`}>“{f.comment}”</p>}
                  <div className="muted" style={{ fontSize: 12.5, marginTop: 10, display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
                    {phone.length === 10 ? (
                      <>
                        <a href={`tel:+91${phone}`} className="nav-link" style={{ display: "inline-flex", gap: 4 }} data-testid={`feedback-call-${f.id}`}><Phone size={12} /> {phone}</a>
                        <a href={`https://wa.me/91${phone}`} target="_blank" rel="noreferrer" className="nav-link" style={{ display: "inline-flex", gap: 4, color: "#128C7E" }} data-testid={`feedback-wa-${f.id}`}><MessageCircle size={12} /> WhatsApp</a>
                      </>
                    ) : <span>No mobile number given</span>}
                    <span>{when(f.created_at)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {data && data.total > limit && <Pager skip={skip} limit={limit} total={data.total} onSkip={setSkip} onLimit={(n) => { setLimit(n); setSkip(0); }} />}
      </div>
    </div>
  );
}
