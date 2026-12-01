// Shown instead of the admin pages when an admin is signed in with a password
// somebody else chose (the default one, or one set by the Super Admin).
import { useState } from "react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { KeyRound } from "lucide-react";

export default function SetOwnPassword() {
  const { user, setUser, logout } = useAuth();
  const [f, setF] = useState({ old_password: "", new_password: "", again: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const save = async (e) => {
    e.preventDefault(); setErr("");
    if (f.new_password.length < 8) { setErr("The new password must have at least 8 characters."); return; }
    if (f.new_password !== f.again) { setErr("The two new passwords are not the same."); return; }
    setBusy(true);
    try {
      await api.post("/auth/change-password", { old_password: f.old_password, new_password: f.new_password });
      setUser({ ...user, must_change_password: false });
    } catch (e2) { setErr(e2?.response?.data?.detail || "Could not change the password."); }
    finally { setBusy(false); }
  };

  return (
    <div className="page" data-testid="set-own-password">
      <div className="container-nk" style={{ maxWidth: 460 }}>
        <form className="glass card-pad" style={{ padding: 26, marginTop: 24 }} onSubmit={save}>
          <KeyRound size={30} style={{ color: "var(--accent)" }} />
          <h2 style={{ fontSize: 22, margin: "8px 0 6px" }}>Set your own password</h2>
          <p className="muted" style={{ fontSize: 14, marginBottom: 16 }}>You signed in with a password that someone else knows. Choose a new one that only you know. Then the admin panel opens.</p>
          <div className="field"><label>Password you just used</label><input className="input" type="password" value={f.old_password} onChange={(e) => setF({ ...f, old_password: e.target.value })} required autoComplete="current-password" data-testid="own-old" /></div>
          <div className="field"><label>New password (at least 8 characters)</label><input className="input" type="password" value={f.new_password} onChange={(e) => setF({ ...f, new_password: e.target.value })} required minLength={8} autoComplete="new-password" data-testid="own-new" /></div>
          <div className="field"><label>New password again</label><input className="input" type="password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} required autoComplete="new-password" data-testid="own-again" /></div>
          {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="own-error">{err}</p>}
          <button className="btn btn-primary btn-block" disabled={busy} data-testid="own-save">{busy ? "Saving…" : "Save and open the admin panel"}</button>
          <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} onClick={logout} data-testid="own-logout">Sign out</button>
        </form>
      </div>
    </div>
  );
}
