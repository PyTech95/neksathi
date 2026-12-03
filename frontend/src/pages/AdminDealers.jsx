import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { Store, Plus, X, KeyRound, Check, Power } from "lucide-react";

export default function AdminDealers() {
  const [dealers, setDealers] = useState([]);
  const [summary, setSummary] = useState(null);
  const [show, setShow] = useState(false);
  const [form, setForm] = useState({ name: "", contact_name: "", phone: "", city: "", state: "" });
  const [busy, setBusy] = useState(false);
  const [acct, setAcct] = useState(null); // {vendor, email, password}
  const [acctMsg, setAcctMsg] = useState("");
  const [acctBusy, setAcctBusy] = useState(false);

  const load = useCallback(async () => {
    const [d, s] = await Promise.all([api.get("/admin/vendors"), api.get("/admin/vendors/summary")]);
    setDealers(d.data.items); setSummary(s.data);
  }, []);
  useEffect(() => { load(); }, [load]);

  // Family view: each distributor, then its sub-distributors right under it.
  const mains = dealers.filter((v) => !v.parent_vendor_id);
  const mainIds = new Set(mains.map((v) => v.id));
  const ordered = [];
  mains.forEach((m) => {
    const subs = dealers.filter((v) => v.parent_vendor_id === m.id);
    ordered.push({ ...m, _subs: subs.length });
    subs.forEach((x) => ordered.push({ ...x, _sub: true }));
  });
  dealers.filter((v) => v.parent_vendor_id && !mainIds.has(v.parent_vendor_id)).forEach((x) => ordered.push({ ...x, _sub: true }));

  const create = async (e) => {
    e.preventDefault(); setBusy(true);
    try { await api.post("/admin/vendors", form); setShow(false); setForm({ name: "", contact_name: "", phone: "", city: "", state: "" }); load(); }
    finally { setBusy(false); }
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const toggleActive = async (v) => {
    const activate = v.active === false;  // currently off -> turn on
    if (!activate && !window.confirm(`Deactivate ${v.name}? They can still log in but won't be able to scan or assign any QR until reactivated.`)) return;
    try { await api.patch(`/admin/vendors/${v.id}/active`, { active: activate }); load(); } catch (_) {}
  };

  const createAccount = async (e) => {
    e.preventDefault(); setAcctMsg(""); setAcctBusy(true);
    try {
      await api.post(`/admin/vendors/${acct.vendor.id}/account`, { email: acct.email.trim(), password: acct.password, name: acct.vendor.name });
      setAcctMsg(`Login created for ${acct.vendor.name}: ${acct.email}`);
      setAcct(null); load();
    } catch (e) { setAcctMsg(e?.response?.data?.detail || "Could not create login"); }
    finally { setAcctBusy(false); }
  };

  return (
    <div className="page" data-testid="admin-dealers-page">
      <div className="container-nk">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 20 }}>
          <div><h1 style={{ fontSize: 32 }}><Store size={26} style={{ verticalAlign: "-4px" }} /> <span className="neon">Distributors</span></h1><p className="muted">Distributors who resell QR stickers.</p></div>
          <button className="btn btn-primary" onClick={() => setShow(true)} data-testid="add-dealer-btn"><Plus size={18} /> Add distributor</button>
        </div>

        {summary && (
          <div className="grid grid-2" style={{ marginBottom: 20 }}>
            <div className="glass card-pad" data-testid="summary-dealers"><div className="stat-num">{summary.vendors ?? dealers.length}</div><div className="muted" style={{ fontSize: 13 }}>Distributors</div></div>
            <div className="glass card-pad"><div className="stat-num">{summary.qr_assigned_total ?? summary.total_qty ?? 0}</div><div className="muted" style={{ fontSize: 13 }}>QR distributed</div></div>
          </div>
        )}

        <div className="glass card-pad" style={{ padding: 22 }}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead><tr style={{ textAlign: "left", color: "var(--muted)" }}><th style={th}>Distributor</th><th style={th}>Contact</th><th style={th}>City</th><th style={th}>QR given</th><th style={th}>Status</th><th style={th}>Login</th></tr></thead>
              <tbody>
                {dealers.length === 0 && <tr><td style={td} colSpan={6} className="muted">No distributor yet.</td></tr>}
                {ordered.map((v) => (
                  <tr key={v.id} style={{ borderTop: "1px solid rgba(179,18,47,.12)" }} data-testid={`dealer-${v.name}`}>
                    <td style={v._sub ? { ...td, paddingLeft: 30 } : td}>{v._sub && <span className="muted" aria-hidden="true" style={{ marginRight: 6 }}>↳</span>}<Link to={`/admin/dealers/${v.id}`} style={{ color: "#ff5a74", fontWeight: 700, textDecoration: "none" }} data-testid={`open-dealer-${v.name}`}>{v.name}</Link>{v._subs > 0 && <span className="pill pill-info" style={{ marginLeft: 8, padding: "1px 8px", fontSize: 11 }} data-testid={`subs-count-${v.name}`}>{v._subs} sub-distributor{v._subs === 1 ? "" : "s"}</span>}{v.parent_name && <div className="muted" style={{ fontSize: 11.5 }} data-testid={`sub-of-${v.name}`}>Sub-distributor of {v.parent_name}</div>}</td><td style={td} className="muted">{v.contact_name || v.phone || "—"}</td>
                    <td style={td} className="muted">{v.city || "—"}</td><td style={td}><Link to={`/admin/qr?vendor=${v.id}`} title="See the boxes this distributor has" style={{ color: "var(--text)", fontWeight: 700, textDecoration: "underline", textDecorationColor: "rgba(233,37,70,.45)", textUnderlineOffset: 3 }} data-testid={`dealer-boxes-${v.name}`}>{v.qr_assigned ?? v.total_qty ?? 0}</Link></td>
                    <td style={td}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        {v.active === false
                          ? <span style={{ color: "#ff3b5c", fontWeight: 700, fontSize: 12.5 }}>● Inactive</span>
                          : <span style={{ color: "#2fcf7a", fontWeight: 700, fontSize: 12.5 }}>● Active</span>}
                        <button className="btn btn-ghost btn-sm" onClick={() => toggleActive(v)} data-testid={`toggle-active-${v.name}`} title={v.active === false ? "Activate distributor" : "Deactivate distributor"}>
                          <Power size={13} color={v.active === false ? "#2fcf7a" : "#ff3b5c"} /> {v.active === false ? "Activate" : "Deactivate"}
                        </button>
                      </div>
                    </td>
                    <td style={td}>
                      {v.has_login
                        ? <span style={{ color: "#e92546", fontSize: 12, fontWeight: 700 }}><Check size={13} style={{ verticalAlign: "-2px" }} /> {v.account_email}</span>
                        : <button className="btn btn-ghost btn-sm" onClick={() => { setAcct({ vendor: v, email: "", password: "" }); setAcctMsg(""); }} data-testid={`create-login-${v.name}`}><KeyRound size={13} /> Create login</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {show && (
        <div style={overlay} onClick={() => setShow(false)} data-testid="add-dealer-modal">
          <div className="glass card-pad" style={{ width: "100%", maxWidth: 460, padding: 26 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}><h2 style={{ fontSize: 22 }}>Add distributor</h2><button className="btn btn-ghost btn-sm" style={{ padding: 8 }} onClick={() => setShow(false)}><X size={16} /></button></div>
            <form onSubmit={create}>
              <div className="field"><label>Distributor name</label><input className="input" value={form.name} onChange={set("name")} required data-testid="dealer-name" /></div>
              <div className="grid grid-2">
                <div className="field"><label>Contact person</label><input className="input" value={form.contact_name} onChange={set("contact_name")} data-testid="dealer-contact" /></div>
                <div className="field"><label>Phone</label><input className="input" value={form.phone} onChange={set("phone")} data-testid="dealer-phone" /></div>
              </div>
              <div className="grid grid-2">
                <div className="field"><label>City</label><input className="input" value={form.city} onChange={set("city")} data-testid="dealer-city" /></div>
                <div className="field"><label>State</label><input className="input" value={form.state} onChange={set("state")} data-testid="dealer-state" /></div>
              </div>
              <button className="btn btn-primary btn-block" disabled={busy} data-testid="submit-dealer"><Plus size={16} /> {busy ? "Adding…" : "Add distributor"}</button>
            </form>
          </div>
        </div>
      )}

      {acct && (
        <div style={overlay} onClick={() => setAcct(null)} data-testid="dealer-account-modal">
          <div className="glass card-pad" style={{ width: "100%", maxWidth: 420, padding: 26 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}><h2 style={{ fontSize: 20 }}>Login for {acct.vendor.name}</h2><button className="btn btn-ghost btn-sm" style={{ padding: 8 }} onClick={() => setAcct(null)}><X size={16} /></button></div>
            <form onSubmit={createAccount}>
              <div className="field"><label>Login email</label><input className="input" type="email" value={acct.email} onChange={(e) => setAcct({ ...acct, email: e.target.value })} required data-testid="dealer-account-email" placeholder="dealer@company.com" /></div>
              <div className="field"><label>Temporary password</label><input className="input" value={acct.password} onChange={(e) => setAcct({ ...acct, password: e.target.value })} required minLength={6} data-testid="dealer-account-password" placeholder="min 6 chars" /></div>
              {acctMsg && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="dealer-account-error">{acctMsg}</p>}
              <button className="btn btn-primary btn-block" disabled={acctBusy} data-testid="submit-dealer-account"><KeyRound size={15} /> {acctBusy ? "Creating…" : "Create distributor login"}</button>
            </form>
          </div>
        </div>
      )}
      {acctMsg && !acct && <p className="center" style={{ color: "#e92546", marginTop: 14 }} data-testid="dealer-account-msg">{acctMsg}</p>}
    </div>
  );
}
const th = { padding: "8px 10px", fontWeight: 600, fontSize: 12, textTransform: "uppercase", letterSpacing: ".04em" };
const td = { padding: "12px 10px" };
const overlay = { position: "fixed", inset: 0, background: "rgba(3,3,8,.72)", backdropFilter: "blur(6px)", display: "grid", placeItems: "center", padding: 20, zIndex: 60 };
