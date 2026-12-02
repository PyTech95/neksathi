import { useEffect, useState, useCallback } from "react";
import api from "@/lib/api";
import Pager from "@/components/Pager";
import EnquiryAlertSettings from "@/components/EnquiryAlertSettings";
import { useAuth } from "@/context/AuthContext";
import { isSuper } from "@/lib/adminPerms";
import { Mail, Filter, Phone, ExternalLink, MessageCircle, FileDown } from "lucide-react";

const STATUS = ["new", "in_progress", "replied", "closed"];
const STATUS_COLOR = { new: "#f5a524", in_progress: "#e92546", replied: "#34d399", closed: "#8891a7" };
// What kind of enquiry, and where it came from. Older Contact-page enquiries have no kind.
const KIND = {
  job: { label: "Job / career", color: "#7c5cff" },
  general: { label: "General enquiry", color: "#0ea5e9" },
  contact: { label: "Contact page", color: "#e92546" },
};
// What happened to the email / WhatsApp alert for this enquiry.
const ALERT = {
  sent: "sent", partly: "sent to some", failed: "could not be sent", not_set: "no address set", off: "off",
  no_server_email: "email not set up on the server", not_live: "WhatsApp not set up",
};
const sizeText = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round((n || 0) / 1024))} KB`);
const digits = (v) => String(v || "").replace(/\D/g, "");
const ten = (v) => { const d = digits(v); return d.length === 12 && d.startsWith("91") ? d.slice(2) : d; };

export default function AdminContacts() {
  const { user } = useAuth();
  const [items, setItems] = useState([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [skip, setSkip] = useState(0);
  const [limit, setLimit] = useState(25);
  const [total, setTotal] = useState(0);
  const load = useCallback(async () => {
    const p = new URLSearchParams({ skip, limit });
    if (statusFilter) p.set("status", statusFilter);
    if (kindFilter) p.set("kind", kindFilter);
    const r = (await api.get(`/admin/contacts?${p.toString()}`)).data;
    setItems(r.results); setTotal(r.total ?? r.results.length);
  }, [skip, limit, statusFilter, kindFilter]);
  useEffect(() => { load(); }, [load]);

  const [fileErr, setFileErr] = useState("");
  // The résumé needs the admin login, so it is fetched and then saved (not a plain link).
  const downloadResume = async (c) => {
    setFileErr("");
    try {
      const r = await api.get(`/admin/contacts/${c.id}/resume`, { responseType: "blob", timeout: 60000 });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement("a");
      a.href = url; a.download = c.resume?.name || "resume"; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch { setFileErr(c.id); }
  };

  const setStatus = async (id, status) => {
    await api.patch(`/admin/contacts/${id}`, { status });
    load();
  };

  return (
    <div className="page" data-testid="admin-contacts-page">
      <div className="container-nk">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 20 }}>
          <div><h1 style={{ fontSize: 32 }}><Mail size={26} style={{ verticalAlign: "-4px" }} /> Website <span className="neon">enquiries</span></h1><p className="muted">From the Contact page and the website's WhatsApp button (job and general enquiries).</p></div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Filter size={16} className="muted" />
            <select className="input" style={{ width: 170, maxWidth: "100%" }} value={kindFilter} onChange={(e) => { setSkip(0); setKindFilter(e.target.value); }} data-testid="contacts-kind-filter">
              <option value="">All types</option>
              {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <select className="input" style={{ width: 170, maxWidth: "100%" }} value={statusFilter} onChange={(e) => { setSkip(0); setStatusFilter(e.target.value); }} data-testid="contacts-status-filter">
              <option value="">All statuses</option>
              {STATUS.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
            </select>
          </div>
        </div>

        {isSuper(user) && <EnquiryAlertSettings />}

        <div className="grid" style={{ gap: 12 }}>
          {items.length === 0 && <p className="muted" data-testid="contacts-empty">No enquiries for this filter.</p>}
          {items.map((c) => {
            const st = c.status || "new";
            const kind = KIND[c.kind] || KIND.contact;
            const phone = ten(c.phone);
            const details = [["Job", c.position], ["Experience", c.experience], ["City", c.city]].filter(([, v]) => v);
            const a = c.alerts;
            return (
              <div key={c.id} className="glass card-pad" data-testid={`enquiry-${c.id}`} style={{ padding: 20 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", minWidth: 0 }}>
                    <span className="chip" style={{ padding: "2px 10px", color: kind.color, borderColor: kind.color }} data-testid={`enquiry-kind-${c.id}`}>{kind.label}</span>
                    <h3 style={{ fontSize: 18, wordBreak: "break-word" }}>{c.subject}</h3>
                  </div>
                  <span className="chip" style={{ padding: "2px 10px", color: STATUS_COLOR[st] }} data-testid={`enquiry-status-${c.id}`}>{st.replace("_", " ")}</span>
                </div>
                {details.length > 0 && (
                  <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 10, fontSize: 14 }} data-testid={`enquiry-details-${c.id}`}>
                    {details.map(([k, v]) => <span key={k}><span className="muted">{k}:</span> <b>{v}</b></span>)}
                  </div>
                )}
                {c.message && <p className="muted" style={{ fontSize: 14, marginTop: 8, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{c.message}</p>}
                {c.resume && (
                  <div style={{ marginTop: 10, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => downloadResume(c)} data-testid={`enquiry-resume-${c.id}`}><FileDown size={14} /> Download résumé</button>
                    <span className="muted" style={{ fontSize: 12.5, wordBreak: "break-all" }}>{c.resume.name} · {sizeText(c.resume.size)}</span>
                    {fileErr === c.id && <span style={{ color: "var(--danger)", fontSize: 12.5 }}>Could not download. Try again.</span>}
                  </div>
                )}
                <div className="muted" style={{ fontSize: 13, marginTop: 10, display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
                  <span><b style={{ color: "var(--text)" }}>{c.name}</b></span>
                  {c.phone && <a href={`tel:${c.phone}`} className="nav-link" style={{ display: "inline-flex", gap: 4 }} data-testid={`enquiry-call-${c.id}`}><Phone size={12} /> {c.phone}</a>}
                  {phone.length === 10 && <a href={`https://wa.me/91${phone}`} target="_blank" rel="noreferrer" className="nav-link" style={{ display: "inline-flex", gap: 4, color: "#128C7E" }} data-testid={`enquiry-wa-${c.id}`}><MessageCircle size={12} /> WhatsApp</a>}
                  {c.email && <a href={`mailto:${c.email}`} className="nav-link" style={{ display: "inline-flex", gap: 4 }}><ExternalLink size={12} /> {c.email}</a>}
                  {c.created_at && <span>{new Date(c.created_at).toLocaleString()}</span>}
                </div>
                {a && (
                  <p className="muted" style={{ fontSize: 12, marginTop: 8 }} data-testid={`enquiry-alerts-${c.id}`}>
                    Alert by email: {ALERT[a.email] || a.email} · by WhatsApp: {ALERT[a.whatsapp] || a.whatsapp}
                  </p>
                )}
                <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
                  {STATUS.filter((s) => s !== st).map((s) => (
                    <button key={s} className="btn btn-ghost btn-sm" onClick={() => setStatus(c.id, s)} data-testid={`set-${s}-${c.id}`}>Mark {s.replace("_", " ")}</button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {total > limit && <Pager skip={skip} limit={limit} total={total} onSkip={setSkip} onLimit={(n) => { setLimit(n); setSkip(0); }} />}
      </div>
    </div>
  );
}
