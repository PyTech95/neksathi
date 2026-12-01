import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { rupee } from "@/lib/pay";
import PlateInput from "@/components/PlateInput";
import { ArrowLeft, QrCode, Smartphone, CheckCircle2, Circle, ShieldCheck, Star } from "lucide-react";

const TYPES = ["car", "bike", "tractor", "commercial", "other"];
const HELP = { fontSize: 11, display: "block", lineHeight: 1.45, marginTop: 5 };
const EMPTY = { serial_no: "", customer_name: "", customer_mobile: "", number_plate: "", vehicle_type: "car", make_model: "", plan_id: "" };

export default function DealerAssign() {
  const [plans, setPlans] = useState([]);
  const [form, setForm] = useState(EMPTY);
  // Next un-activated QR in this dealer's stock: null = not loaded, "" = no stock left.
  const [nextSerial, setNextSerial] = useState(null);
  const [step, setStep] = useState("form");  // form | otp | done
  const [assign, setAssign] = useState(null);  // {assign_id, mobile, dev_code, channel, plan_name}
  const [code, setCode] = useState("");
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // Pre-fill the serial with the next available QR from the dealer's own stock
  // (lowest serial first) so it doesn't have to be typed. It stays editable: the
  // serial must match the sticker that is actually handed to the customer.
  const loadNext = useCallback(async () => {
    try {
      const r = await api.get("/dealer/inventory?status=sold&limit=1");
      const next = r.data?.items?.[0]?.serial_no || "";
      setNextSerial(next);
      if (next) setForm((f) => (f.serial_no ? f : { ...f, serial_no: next }));
    } catch { setNextSerial(null); /* leave the field for manual entry */ }
  }, []);

  useEffect(() => { api.get("/plans").then((r) => setPlans((r.data || []).filter((p) => p.active))).catch(() => {}); }, []);
  useEffect(() => { loadNext(); }, [loadNext]);
  const set = (k) => (e) => { const v = e.target.value; setForm((f) => ({ ...f, [k]: v })); };
  const fillNext = () => setForm((f) => ({ ...f, serial_no: nextSerial }));

  const start = async (e) => {
    e.preventDefault(); setErr("");
    if (!form.plan_id) { setErr("Choose the plan the customer is taking."); return; }
    setBusy(true);
    try {
      const r = await api.post("/dealer/assign/start", { ...form, customer_name: form.customer_name.trim() });
      setAssign(r.data); setStep("otp");
    } catch (e) { setErr(e?.response?.data?.detail || "Could not start assignment"); }
    finally { setBusy(false); }
  };

  const verify = async (e) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      const r = await api.post("/dealer/assign/verify", { assign_id: assign.assign_id, code });
      setResult(r.data); setStep("done");
    } catch (e) { setErr(e?.response?.data?.detail || "OTP verification failed"); }
    finally { setBusy(false); }
  };

  const reset = () => { setForm(EMPTY); setAssign(null); setCode(""); setResult(null); setErr(""); setStep("form"); loadNext(); };

  return (
    <div className="page" data-testid="dealer-assign-page">
      <div className="container-nk" style={{ maxWidth: 520 }}>
        <Link to="/dealer" className="nav-link" style={{ display: "inline-flex", marginBottom: 12 }}><ArrowLeft size={16} /> Dealer</Link>
        <span className="chip"><QrCode size={13} /> Scan & assign</span>
        <h1 style={{ fontSize: 28, margin: "12px 0 6px" }}>Assign a QR to a <span className="neon">customer</span></h1>
        <p className="muted" style={{ marginBottom: 20 }}>Scan the sticker (or type its serial), enter the customer's details & plan. They confirm with an OTP on their mobile.</p>

        {step === "form" && (
          <form className="glass card-pad" style={{ padding: 24 }} onSubmit={start} data-testid="assign-form">
            <div className="field"><label>QR serial number</label><input className="input" value={form.serial_no} onChange={set("serial_no")} required data-testid="assign-serial" placeholder="e.g. NS000123" />
              {nextSerial && form.serial_no === nextSerial && <small className="muted" style={HELP} data-testid="assign-serial-auto">Next QR in your stock, filled automatically. Check it matches the sticker you hand over.</small>}
              {nextSerial && form.serial_no !== nextSerial && <small className="muted" style={HELP}>Printed under the QR. <button type="button" onClick={fillNext} data-testid="assign-serial-use-next" style={{ background: "none", border: 0, padding: 0, color: "var(--primary, #e92546)", cursor: "pointer", fontSize: 11, textDecoration: "underline" }}>Use next in stock: {nextSerial}</button></small>}
              {nextSerial === "" && <small style={{ ...HELP, color: "var(--danger)" }} data-testid="assign-serial-empty">No unused QR left in your stock. Ask the admin for more stickers.</small>}
              {nextSerial === null && <small className="muted" style={HELP}>Printed under the QR. (Camera scan available in the mobile app.)</small>}
            </div>
            <div className="field"><label>Customer name</label><input className="input" value={form.customer_name} onChange={set("customer_name")} required maxLength={80} autoCapitalize="words" data-testid="assign-name" placeholder="Full name of the customer" /></div>
            <div className="field"><label>Customer mobile ⭐</label><input className="input" value={form.customer_mobile} onChange={set("customer_mobile")} required data-testid="assign-mobile" placeholder="10-digit — this becomes the owner" /></div>
            <PlateInput value={form.number_plate} onChange={(v) => setForm((f) => ({ ...f, number_plate: v }))} testid="assign-plate" scan />
            <div className="grid grid-2">
              <div className="field"><label>Type</label><select className="input" value={form.vehicle_type} onChange={set("vehicle_type")} data-testid="assign-type">{TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select></div>
              <div className="field"><label>Make & model</label><input className="input" value={form.make_model} onChange={set("make_model")} data-testid="assign-model" placeholder="optional" /></div>
            </div>
            <div className="field"><label>Plan customer is taking</label>
              {/* One box per plan (same look as the admin's plan cards); tap a box to choose it. */}
              <div role="radiogroup" aria-label="Plan customer is taking" data-testid="assign-plan" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
                {plans.map((p) => {
                  const on = form.plan_id === p.id;
                  return (
                    <button type="button" key={p.id} role="radio" aria-checked={on} onClick={() => setForm((f) => ({ ...f, plan_id: p.id }))}
                      className="glass card-pad" data-testid={`assign-plan-${p.code}`}
                      style={{ textAlign: "left", cursor: "pointer", padding: 16, font: "inherit", color: "inherit", border: on ? "2px solid #e92546" : "2px solid rgba(179,18,47,.14)", boxShadow: on ? "0 0 0 3px rgba(233,37,70,.14)" : undefined }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <b style={{ fontSize: 16 }}>{p.name}</b>
                        {on ? <CheckCircle2 size={20} color="#e92546" /> : <Circle size={20} className="muted" />}
                      </div>
                      {p.popular && <span className="chip" style={{ marginTop: 8, color: "#e92546" }}><Star size={12} /> Most popular</span>}
                      <div className="stat-num neon" style={{ fontSize: 24, marginTop: 6 }}>{rupee(p.price_cents)}<span className="muted" style={{ fontSize: 13 }}> · {p.validity_days} days</span></div>
                      {p.description && <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>{p.description}</p>}
                      {(p.features || []).length > 0 && (
                        <ul className="muted" style={{ fontSize: 12, margin: "8px 0 0", paddingLeft: 18 }}>
                          {p.features.map((f, i) => <li key={i}>{f}</li>)}
                        </ul>
                      )}
                    </button>
                  );
                })}
              </div>
              {plans.length === 0 && <small className="muted" style={{ fontSize: 12 }}>No active plans yet. Ask the admin to add one.</small>}
            </div>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="assign-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="assign-start"><Smartphone size={16} /> {busy ? "Sending OTP…" : "Send OTP to customer"}</button>
          </form>
        )}

        {step === "otp" && (
          <form className="glass card-pad" style={{ padding: 24 }} onSubmit={verify} data-testid="assign-otp">
            <h2 style={{ fontSize: 20, marginBottom: 6 }}>Enter the OTP</h2>
            <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>Sent to <b style={{ color: "#fff" }}>{assign?.mobile}</b> via {assign?.channel}. Ask the customer to read it out.</p>
            {assign?.dev_code && <div className="pill pill-warn" style={{ marginBottom: 14 }}>TEST mode OTP: {assign.dev_code}</div>}
            <div className="field"><label>OTP</label><input className="input" value={code} onChange={(e) => setCode(e.target.value)} required data-testid="assign-code" placeholder="6-digit" style={{ letterSpacing: 4, fontSize: 18 }} /></div>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="assign-otp-error">{err}</p>}
            <div style={{ display: "flex", gap: 10 }}>
              <button type="button" className="btn btn-ghost" onClick={reset}>Cancel</button>
              <button className="btn btn-primary" style={{ flex: 1, justifyContent: "center" }} disabled={busy} data-testid="assign-verify"><CheckCircle2 size={16} /> {busy ? "Verifying…" : "Verify & assign"}</button>
            </div>
          </form>
        )}

        {step === "done" && (
          <div className="glass card-pad center" style={{ padding: 34 }} data-testid="assign-done">
            <ShieldCheck size={56} color="#2fcf7a" />
            <h2 style={{ fontSize: 24, marginTop: 14 }}>QR assigned! ✅</h2>
            <p className="muted" style={{ marginTop: 6 }}>Registered to <b style={{ color: "#fff" }}>{assign?.mobile}</b> · plan <b style={{ color: "#fff" }}>{result?.plan_name}</b> active.</p>
            <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>Customer can log in with this mobile (OTP) to see their plan & QR.</p>
            <button className="btn btn-primary" style={{ marginTop: 18 }} onClick={reset} data-testid="assign-another"><QrCode size={16} /> Assign another</button>
          </div>
        )}
      </div>
    </div>
  );
}
