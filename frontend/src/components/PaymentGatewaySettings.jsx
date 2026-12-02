// Payment gateway (Super Admin): Razorpay and Cashfree keys, each with a status
// badge, and the choice of which one takes customer payments. A secret is
// never shown again after saving, only a masked form such as ••••1234.
import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { CreditCard, Save, CheckCircle2, Circle, Info } from "lucide-react";

const BADGE = { "LIVE": "pill-ok", "TEST / sandbox": "pill-warn", "TEST / dry-run": "pill-warn", "Not configured": "pill-muted" };
const NAME = { razorpay: "Razorpay", cashfree: "Cashfree" };

export default function PaymentGatewaySettings() {
  const [d, setD] = useState(null);
  const [rz, setRz] = useState({ key_id: "", key_secret: "", webhook_secret: "", enabled: true });
  const [cf, setCf] = useState({ app_id: "", secret_key: "", env: "sandbox", enabled: true });
  const [msg, setMsg] = useState({});
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const r = (await api.get("/admin/integrations/payments")).data;
      setD(r);
      setRz((f) => ({ ...f, key_id: r.razorpay.key_id || "", enabled: r.razorpay.enabled, key_secret: "", webhook_secret: "" }));
      setCf((f) => ({ ...f, app_id: r.cashfree.app_id || "", env: r.cashfree.env, enabled: r.cashfree.enabled, secret_key: "" }));
    } catch { /* not a Super Admin, or offline */ }
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async (which, url, body) => {
    setBusy(which); setMsg({});
    try { await api.post(url, body); await load(); setMsg({ [which]: "Saved." }); }
    catch (e) { setMsg({ [which]: e?.response?.data?.detail || "Could not save" }); }
    finally { setBusy(""); }
  };
  const setActive = (provider) => save("active", "/admin/integrations/payments/active", { provider });

  if (!d) return null;
  const note = (k) => msg[k] && <span style={{ marginLeft: 12, fontSize: 13, color: msg[k] === "Saved." ? "var(--ok)" : "var(--danger)" }} data-testid={`pg-msg-${k}`}>{msg[k]}</span>;
  const activeStatus = d[d.active]?.status;

  return (
    <div className="glass card-pad" style={{ padding: 22, marginBottom: 20 }} data-testid="payment-gateway-settings">
      <h2 style={{ fontSize: 19, display: "flex", gap: 8, alignItems: "center", marginBottom: 4 }}><CreditCard size={18} /> Payment gateway</h2>
      <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>All customer and distributor payments go through the active gateway. Switching does not change orders already paid.</p>

      <div className="field" style={{ marginBottom: 12 }}><label>Active gateway</label>
        <div className="nk-seg2" role="radiogroup" aria-label="Active gateway" data-testid="pg-active">
          {["razorpay", "cashfree"].map((k) => (
            <button type="button" key={k} role="radio" aria-checked={d.active === k} className={d.active === k ? "on" : ""} disabled={busy === "active"} onClick={() => d.active !== k && setActive(k)} data-testid={`pg-active-${k}`}>
              <b className="nk-inline">{d.active === k ? <CheckCircle2 size={16} color="#e92546" /> : <Circle size={16} />} {NAME[k]}</b>
              <small>{d[k].status}</small>
            </button>
          ))}
        </div>
        {note("active")}
      </div>
      {activeStatus !== "LIVE" && (
        <div className="nk-banner" data-testid="pg-not-live"><Info size={18} />
          <span>{activeStatus === "Not configured"
            ? <><b>{NAME[d.active]} has no keys.</b> Checkout runs in test mode and takes no real money.</>
            : <><b>{NAME[d.active]} is in test mode.</b> Payments use test money, not real money.</>}</span></div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 290px), 1fr))", gap: 16 }}>
        <form className="glass card-pad" style={{ padding: 18 }} onSubmit={(e) => { e.preventDefault(); save("razorpay", "/admin/integrations/razorpay", rz); }} data-testid="rzp-settings">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <h3 style={{ fontSize: 17 }}>Razorpay</h3>
            <span className={`pill ${BADGE[d.razorpay.status] || "pill-muted"}`} data-testid="rzp-status">{d.razorpay.status}</span>
          </div>
          <div className="field"><label>Key ID</label><input className="input" value={rz.key_id} onChange={(e) => setRz({ ...rz, key_id: e.target.value })} placeholder="rzp_live_xxx / rzp_test_xxx" data-testid="rzp-key-id" /></div>
          <div className="field"><label>Key Secret {d.razorpay.has_secret && <span className="muted">(saved {d.razorpay.secret_masked}, leave blank to keep)</span>}</label><input className="input" type="password" autoComplete="new-password" value={rz.key_secret} onChange={(e) => setRz({ ...rz, key_secret: e.target.value })} data-testid="rzp-key-secret" /></div>
          <div className="field"><label>Webhook Secret {d.razorpay.webhook_set && <span className="muted">(saved, leave blank to keep)</span>}</label><input className="input" type="password" autoComplete="new-password" value={rz.webhook_secret} onChange={(e) => setRz({ ...rz, webhook_secret: e.target.value })} data-testid="rzp-webhook-secret" /></div>
          <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12, cursor: "pointer" }}>
            <input type="checkbox" checked={rz.enabled} onChange={(e) => setRz({ ...rz, enabled: e.target.checked })} data-testid="rzp-enabled" /> <span className="muted" style={{ fontSize: 14 }}>Enabled</span>
          </label>
          <button className="btn btn-primary btn-sm" disabled={busy === "razorpay"} data-testid="rzp-save"><Save size={14} /> Save Razorpay keys</button>{note("razorpay")}
          <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>Webhook address: <code>/api/payments/webhook</code></p>
        </form>

        <form className="glass card-pad" style={{ padding: 18 }} onSubmit={(e) => { e.preventDefault(); save("cashfree", "/admin/integrations/cashfree", cf); }} data-testid="cashfree-settings">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <h3 style={{ fontSize: 17 }}>Cashfree</h3>
            <span className={`pill ${BADGE[d.cashfree.status] || "pill-muted"}`} data-testid="cashfree-status">{d.cashfree.status}</span>
          </div>
          {d.cashfree.from_server && <p className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>Keys are set on the server. Server values are used first.</p>}
          <div className="field"><label>App ID</label><input className="input" value={cf.app_id} onChange={(e) => setCf({ ...cf, app_id: e.target.value })} placeholder="Cashfree App ID" data-testid="cashfree-app-id" /></div>
          <div className="field"><label>Secret Key {d.cashfree.has_secret && <span className="muted">(saved {d.cashfree.secret_masked}, leave blank to keep)</span>}</label><input className="input" type="password" autoComplete="new-password" value={cf.secret_key} onChange={(e) => setCf({ ...cf, secret_key: e.target.value })} data-testid="cashfree-secret" /></div>
          <div className="field"><label>Environment</label>
            <select className="input" value={cf.env} onChange={(e) => setCf({ ...cf, env: e.target.value })} data-testid="cashfree-env">
              <option value="sandbox">Sandbox (test money)</option><option value="production">Production (real money)</option>
            </select></div>
          <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12, cursor: "pointer" }}>
            <input type="checkbox" checked={cf.enabled} onChange={(e) => setCf({ ...cf, enabled: e.target.checked })} data-testid="cashfree-enabled" /> <span className="muted" style={{ fontSize: 14 }}>Enabled</span>
          </label>
          <button className="btn btn-primary btn-sm" disabled={busy === "cashfree"} data-testid="cashfree-save"><Save size={14} /> Save Cashfree keys</button>{note("cashfree")}
          <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>In the Cashfree dashboard, whitelist your website domain and set the webhook to <code>/api/payments/cashfree/webhook</code>.</p>
        </form>
      </div>
    </div>
  );
}
