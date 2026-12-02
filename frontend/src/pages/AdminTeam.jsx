// Team and rights (Super Admin only): create more admins and choose what each
// one can open, for example only Distributors, only QR codes or only Content.
import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import AdminModal from "@/components/AdminModal";
import { UserCog, Plus, Pencil, KeyRound, Power, Trash2, ShieldCheck, Check } from "lucide-react";

const EMPTY = { name: "", email: "", phone: "", password: "", title: "", full_access: false, perms: [] };
const errText = (e, fallback) => {
  const d = e?.response?.data?.detail;
  if (Array.isArray(d)) return d.map((x) => x.msg).join(". ");
  return d || fallback;
};
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "Never");

export default function AdminTeam() {
  const { user } = useAuth();
  const [items, setItems] = useState(null);
  const [meta, setMeta] = useState({ permissions: [], presets: [] });
  const [form, setForm] = useState(null);       // null = closed; {id?} = add / edit
  const [pw, setPw] = useState(null);           // member whose password is being reset
  const [newPw, setNewPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try { setItems((await api.get("/admin/team")).data.items); } catch (e) { setItems([]); setErr(errText(e, "Could not load the team.")); }
  }, []);
  useEffect(() => { load(); api.get("/admin/team/permissions").then((r) => setMeta(r.data)).catch(() => {}); }, [load]);

  const label = (key) => meta.permissions.find((p) => p.key === key)?.label || key;
  const openAdd = () => { setErr(""); setForm({ ...EMPTY }); };
  const openEdit = (m) => { setErr(""); setForm({ id: m.id, name: m.name || "", email: m.email || "", phone: "", password: "", title: m.title || "", full_access: m.full_access, perms: m.perms || [] }); };
  const toggle = (key) => setForm((f) => ({ ...f, perms: f.perms.includes(key) ? f.perms.filter((k) => k !== key) : [...f.perms, key] }));
  const applyPreset = (p) => setForm((f) => ({ ...f, full_access: false, perms: [...p.perms], title: p.label }));

  const save = async (e) => {
    e.preventDefault();
    if (!form.full_access && form.perms.length === 0) { setErr("Choose at least one right."); return; }
    setBusy(true); setErr("");
    try {
      if (form.id) {
        await api.patch(`/admin/team/${form.id}`, { name: form.name, title: form.title, full_access: form.full_access, perms: form.perms });
        setMsg("Rights updated.");
      } else {
        await api.post("/admin/team", { name: form.name, email: form.email, phone: form.phone || null, password: form.password, title: form.title || null, full_access: form.full_access, perms: form.perms });
        setMsg("Admin created. Share the email and password with them. They will set their own password at the first login.");
      }
      setForm(null); load();
    } catch (e2) { setErr(errText(e2, "Could not save. Please try again.")); }
    finally { setBusy(false); }
  };

  const setActive = async (m, active) => {
    try { await api.patch(`/admin/team/${m.id}`, { active }); setMsg(active ? "Login switched on." : "Login switched off."); load(); }
    catch (e) { setMsg(errText(e, "Could not change this admin.")); }
  };
  const remove = async (m) => {
    if (!window.confirm(`Remove admin access for ${m.name}? They will no longer be able to sign in.`)) return;
    try { await api.delete(`/admin/team/${m.id}`); setMsg("Admin removed."); load(); }
    catch (e) { setMsg(errText(e, "Could not remove this admin.")); }
  };
  const savePw = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { await api.patch(`/admin/team/${pw.id}`, { password: newPw }); setPw(null); setNewPw(""); setMsg("Password changed. Share the new password with them."); }
    catch (e2) { setErr(errText(e2, "Could not change the password.")); }
    finally { setBusy(false); }
  };

  return (
    <div className="page" data-testid="admin-team-page">
      <div className="container-nk">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
          <div>
            <h1 className="nk-title"><UserCog size={26} /> <span>Team and <span className="neon">rights</span></span></h1>
            <p className="muted">Create an admin and choose what they can open. They see only those sections.</p>
          </div>
          <button className="btn btn-primary" onClick={openAdd} data-testid="team-add-btn"><Plus size={18} /> Add admin</button>
        </div>
        {msg && <div className="glass card-pad" style={{ padding: "10px 16px", marginBottom: 14, borderColor: "var(--ok)" }} data-testid="team-msg">{msg}</div>}

        {items === null ? <div className="spinner" /> : (
          <div className="nk-cardgrid">
            {items.map((m) => (
              <div key={m.id} className="glass card-pad" style={{ padding: 18, opacity: m.active ? 1 : 0.6 }} data-testid={`team-card-${m.id}`}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ fontSize: 17, overflow: "hidden", textOverflow: "ellipsis", overflowWrap: "anywhere" }}>{m.name}{m.id === user?.id && <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}> (you)</span>}</h3>
                    <p className="muted" style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", overflowWrap: "anywhere" }}>{m.email}</p>
                  </div>
                  <span className={`pill ${m.active ? "pill-ok" : "pill-muted"}`} style={{ flex: "0 0 auto" }}>{m.active ? "Active" : "Off"}</span>
                </div>
                <div style={{ margin: "12px 0 6px", fontWeight: 700, fontSize: 13 }}>{m.full_access ? "Super Admin" : (m.title || "Admin")}</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {m.full_access
                    ? <span className="pill pill-danger"><ShieldCheck size={12} /> Full access</span>
                    : m.perms.map((k) => <span key={k} className="pill pill-info">{label(k)}</span>)}
                </div>
                <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>Last opened: {when(m.last_seen)}</p>
                {m.must_change_password && <span className="pill pill-warn" style={{ marginTop: 6 }} data-testid={`team-mustchange-${m.id}`}>Must set own password at next login</span>}
                {m.id !== user?.id && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => openEdit(m)} data-testid={`team-edit-${m.id}`}><Pencil size={14} /> Rights</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => { setErr(""); setNewPw(""); setPw(m); }} data-testid={`team-pw-${m.id}`}><KeyRound size={14} /> Password</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setActive(m, !m.active)} data-testid={`team-active-${m.id}`}><Power size={14} /> {m.active ? "Switch off" : "Switch on"}</button>
                    <button className="btn btn-ghost btn-sm" style={{ color: "var(--danger)" }} onClick={() => remove(m)} data-testid={`team-remove-${m.id}`}><Trash2 size={14} /> Remove</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {form && (
        <AdminModal title={form.id ? "Change rights" : "Add admin"} sub={form.id ? form.email : "They sign in on the normal login page with this email and password."} onClose={() => setForm(null)} testid="team-modal" width={560}>
          <form onSubmit={save}>
            <div className="field"><label>Full name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} placeholder="Sunil Kumar" data-testid="team-name" /></div>
            {!form.id && (
              <>
                <div className="grid grid-2">
                  <div className="field"><label>Email (used to sign in)</label><input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required placeholder="name@company.com" data-testid="team-email" /></div>
                  <div className="field"><label>Mobile (optional)</label><input className="input" inputMode="numeric" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/[^0-9+ ]/g, "") })} placeholder="98XXXXXXXX" data-testid="team-phone" /></div>
                </div>
                <div className="field"><label>Password (at least 8 characters)</label><input className="input" type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={8} autoComplete="new-password" data-testid="team-password" /></div>
              </>
            )}

            <div className="field" style={{ marginBottom: 8 }}><label>Quick role</label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {meta.presets.map((p) => (
                  <button type="button" key={p.key} className="btn btn-ghost btn-sm" onClick={() => applyPreset(p)} data-testid={`team-preset-${p.key}`}>{p.label}</button>
                ))}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setForm({ ...form, full_access: true, perms: [], title: "" })} data-testid="team-preset-full"><ShieldCheck size={14} /> Full access</button>
              </div>
            </div>

            {form.full_access ? (
              <div className="glass card-pad" style={{ padding: 14, marginBottom: 14, borderColor: "var(--accent)" }} data-testid="team-full-note">
                <b>Full access (Super Admin).</b> This person can open everything, including payment keys, wallets and this Team page.
                <div><button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => setForm({ ...form, full_access: false })}>Choose rights instead</button></div>
              </div>
            ) : (
              <>
                <div className="field"><label>Role name (shown in their menu)</label><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={60} placeholder="QR manager" data-testid="team-title" /></div>
                <div className="field" style={{ marginBottom: 6 }}><label>What can this admin open?</label></div>
                <div className="nk-checklist" data-testid="team-perms">
                  {meta.permissions.map((p) => {
                    const on = form.perms.includes(p.key);
                    return (
                      <button type="button" key={p.key} className={`nk-check${on ? " on" : ""}`} onClick={() => toggle(p.key)} aria-pressed={on} data-testid={`team-perm-${p.key}`}>
                        <span className="box">{on && <Check size={14} />}</span>
                        <span><b>{p.label}</b><small>{p.hint}</small></span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            {err && <p style={{ color: "var(--danger)", fontSize: 13, margin: "10px 0" }} data-testid="team-error">{err}</p>}
            <button className="btn btn-primary btn-block" style={{ marginTop: 14 }} disabled={busy} data-testid="team-save">{busy ? "Saving…" : form.id ? "Save rights" : "Create admin"}</button>
          </form>
        </AdminModal>
      )}

      {pw && (
        <AdminModal title="Change password" sub={`${pw.name} · ${pw.email}`} onClose={() => setPw(null)} testid="team-pw-modal" width={420}>
          <form onSubmit={savePw}>
            <div className="field"><label>New password (at least 8 characters)</label><input className="input" type="text" value={newPw} onChange={(e) => setNewPw(e.target.value)} required minLength={8} autoComplete="new-password" data-testid="team-newpw" /></div>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }}>{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="team-pw-save">{busy ? "Saving…" : "Change password"}</button>
          </form>
        </AdminModal>
      )}
    </div>
  );
}
