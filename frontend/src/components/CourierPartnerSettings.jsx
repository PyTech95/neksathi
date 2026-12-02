// Courier partner (Super Admin): connect Shiprocket once, so the print desk can
// book a pickup with one button and tracking comes in by itself. The password
// is never shown again after saving.
import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { errText } from "@/lib/money";
import { Truck, Save, Copy, PlugZap, ChevronDown, ChevronUp, Info } from "lucide-react";

export default function CourierPartnerSettings() {
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({});
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState(null);       // {ok, text}
  const [places, setPlaces] = useState(null);

  const fill = (r) => { setD(r); setF({ provider: r.provider, email: r.email || "", password: "", pickup_location: r.pickup_location || "", auto_book: r.auto_book, weight_g: r.weight_g, length_cm: r.length_cm, breadth_cm: r.breadth_cm, height_cm: r.height_cm }); };
  const load = useCallback(async () => { try { fill((await api.get("/admin/integrations/courier")).data); } catch { /* not a Super Admin, or offline */ } }, []);
  useEffect(() => { load(); }, [load]);

  const body = () => ({ ...f, weight_g: Number(f.weight_g), length_cm: Number(f.length_cm), breadth_cm: Number(f.breadth_cm), height_cm: Number(f.height_cm) });
  const save = async (e) => {
    e && e.preventDefault(); setBusy("save"); setMsg(null);
    try { fill((await api.put("/admin/integrations/courier", body())).data); setMsg({ ok: true, text: "Saved." }); return true; }
    catch (e2) { setMsg({ ok: false, text: errText(e2, "Could not save.") }); return false; }
    finally { setBusy(""); }
  };
  const test = async () => {
    if (!(await save())) return;
    setBusy("test"); setMsg(null);
    try {
      const r = (await api.post("/admin/integrations/courier/test")).data;
      setPlaces(r.pickup_locations);
      setMsg(r.pickup_ok ? { ok: true, text: "Connected. The pickup address was found." }
        : { ok: false, text: r.pickup_locations.length ? "Signed in, but the pickup address name does not match. Tap the right one below, then save." : "Signed in, but no pickup address is saved in Shiprocket yet. Add one there first." });
    } catch (e2) { setMsg({ ok: false, text: errText(e2, "Could not connect.") }); }
    finally { setBusy(""); }
  };
  const copy = (t) => { try { navigator.clipboard.writeText(t); setMsg({ ok: true, text: "Copied." }); } catch { /* ignore */ } };
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  if (!d) return null;
  const sr = f.provider === "shiprocket";

  return (
    <div className="glass card-pad" style={{ padding: 18, marginBottom: 16 }} data-testid="courier-settings">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <div className="nk-inline" style={{ gap: 10, flexWrap: "wrap" }}>
          <Truck size={18} /> <b style={{ fontSize: 16 }}>Courier partner</b>
          <span className={`pill ${d.ready ? "pill-ok" : "pill-muted"}`} data-testid="courier-status">{d.ready ? "Shiprocket connected" : d.provider === "shiprocket" ? "Shiprocket: not complete" : "Not connected (by hand)"}</span>
          {d.ready && d.auto_book && <span className="pill pill-info">Books automatically after Printed</span>}
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(!open)} data-testid="courier-toggle">{open ? <><ChevronUp size={14} /> Close</> : <><ChevronDown size={14} /> {d.ready ? "Change" : "Set up"}</>}</button>
      </div>

      {open && (
        <form onSubmit={save} style={{ marginTop: 14 }}>
          <div className="nk-seg2" style={{ marginBottom: 14 }}>
            <button type="button" className={sr ? "on" : ""} onClick={() => setF({ ...f, provider: "shiprocket" })} data-testid="courier-provider-shiprocket"><b>Shiprocket</b><small>One account, many couriers. Pickup, tracking number, label and tracking come by themselves.</small></button>
            <button type="button" className={!sr ? "on" : ""} onClick={() => setF({ ...f, provider: "manual" })} data-testid="courier-provider-manual"><b>No partner</b><small>You hand the parcel to any courier and type the courier name and tracking number.</small></button>
          </div>

          {sr && (
            <>
              {d.from_server && <div className="nk-banner ok" style={{ marginBottom: 12 }}><Info size={18} /> <span>The API user is set on the server, so the email and password below are not used.</span></div>}
              <div className="nk-cardgrid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 230px), 1fr))", gap: 12 }}>
                <div className="field" style={{ marginBottom: 0 }}><label>API user email</label><input className="input" type="email" value={f.email} onChange={set("email")} placeholder="api@yourcompany.in" autoComplete="off" data-testid="courier-email" /></div>
                <div className="field" style={{ marginBottom: 0 }}><label>API user password</label><input className="input" type="password" value={f.password} onChange={set("password")} placeholder={d.has_password ? `Saved (${d.password_masked}) — type to change` : "Password"} autoComplete="new-password" data-testid="courier-password" /></div>
                <div className="field" style={{ marginBottom: 0 }}><label>Pickup address name (as saved in Shiprocket)</label><input className="input" value={f.pickup_location} onChange={set("pickup_location")} placeholder="Office" maxLength={80} data-testid="courier-pickup" /></div>
              </div>
              {places && places.length > 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }} data-testid="courier-places">
                  {places.map((p) => <button type="button" key={p.name} className="pill" onClick={() => setF({ ...f, pickup_location: p.name })}
                    style={{ cursor: "pointer", border: `1px solid ${f.pickup_location === p.name ? "var(--accent)" : "var(--panel-brd)"}`, background: f.pickup_location === p.name ? "rgba(233,37,70,.14)" : "transparent", color: f.pickup_location === p.name ? "var(--accent)" : "var(--muted)" }}>{p.name}{p.city ? ` · ${p.city}` : ""}</button>)}
                </div>
              )}

              <div className="field" style={{ marginTop: 14 }}><label>Usual parcel: weight (grams) · length · breadth · height (cm)</label>
                <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr 1fr 1fr", gap: 8, maxWidth: 420 }}>
                  <input className="input" type="number" min={10} value={f.weight_g} onChange={set("weight_g")} required aria-label="Weight in grams" data-testid="courier-weight" />
                  <input className="input" type="number" min={1} value={f.length_cm} onChange={set("length_cm")} required aria-label="Length" />
                  <input className="input" type="number" min={1} value={f.breadth_cm} onChange={set("breadth_cm")} required aria-label="Breadth" />
                  <input className="input" type="number" min={1} value={f.height_cm} onChange={set("height_cm")} required aria-label="Height" />
                </div></div>
              <label className="nk-inline" style={{ fontSize: 14, gap: 8, marginBottom: 14, cursor: "pointer" }}><input type="checkbox" checked={!!f.auto_book} onChange={(e) => setF({ ...f, auto_book: e.target.checked })} data-testid="courier-auto" /> Book the courier by itself as soon as an order is marked “Printed”</label>

              <div style={{ border: "1px dashed var(--panel-brd)", borderRadius: 14, padding: "12px 14px", marginBottom: 14 }} data-testid="courier-webhook">
                <b style={{ fontSize: 14 }}>Tracking updates (do this once in Shiprocket)</b>
                <p className="muted" style={{ fontSize: 13, margin: "4px 0 8px", lineHeight: 1.5 }}>In the Shiprocket panel open the API settings, then Webhooks. Paste this address, and paste the token as the security token (x-api-key). Switch it on.</p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}><code style={{ fontSize: 12.5, overflowWrap: "anywhere" }}>{d.webhook_url}</code><button type="button" className="btn btn-ghost btn-sm" style={{ padding: "4px 9px" }} onClick={() => copy(d.webhook_url)} data-testid="courier-copy-url"><Copy size={12} /> Copy address</button></div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}><code style={{ fontSize: 12.5, overflowWrap: "anywhere" }}>{d.webhook_token}</code><button type="button" className="btn btn-ghost btn-sm" style={{ padding: "4px 9px" }} onClick={() => copy(d.webhook_token)} data-testid="courier-copy-token"><Copy size={12} /> Copy token</button></div>
                {!d.webhook_url_ok && <p style={{ color: "var(--danger)", fontSize: 12.5, marginTop: 8 }}>Shiprocket does not accept an address that has “sr”, “kr”, “shiprocket” or “kartrocket” in it. Ask your developer to give the server another address.</p>}
                <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Even without this, the app asks Shiprocket for news every 30 minutes.</p>
              </div>
              <p className="muted" style={{ fontSize: 12.5, marginBottom: 12, lineHeight: 1.5 }}>Where do I get these? In Shiprocket: Settings → API → Configure → “Create an API user” (use an email different from your Shiprocket login). The pickup address name is the short name of your address under Pickup addresses.</p>
            </>
          )}

          {msg && <p style={{ color: msg.ok ? "var(--ok)" : "var(--danger)", fontSize: 13.5, marginBottom: 10 }} data-testid="courier-msg">{msg.text}</p>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-primary btn-sm" disabled={!!busy} data-testid="courier-save"><Save size={14} /> {busy === "save" ? "Saving…" : "Save"}</button>
            {sr && <button type="button" className="btn btn-ghost btn-sm" onClick={test} disabled={!!busy} data-testid="courier-test"><PlugZap size={14} /> {busy === "test" ? "Connecting…" : "Save and test connection"}</button>}
          </div>
        </form>
      )}
    </div>
  );
}
