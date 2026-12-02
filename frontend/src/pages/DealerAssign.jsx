import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { plansFor } from "@/lib/planFeatures";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { rupee, runCheckout } from "@/lib/pay";
import { inr } from "@/lib/money";
import PlateInput from "@/components/PlateInput";
import { ArrowLeft, QrCode, Smartphone, CheckCircle2, Circle, ShieldCheck, Star, Wallet, AlertTriangle, Camera, Loader2, XCircle } from "lucide-react";

// The QR reader is only downloaded when the distributor taps Scan.
const QrSerialScanner = lazy(() => import("@/components/QrSerialScanner"));

const TYPES = ["car", "bike", "tractor", "commercial", "other"];
const HELP = { fontSize: 11, display: "block", lineHeight: 1.45, marginTop: 5 };
const CHECK_LINE = { ...HELP, display: "flex", gap: 5, alignItems: "flex-start", fontSize: 12, fontWeight: 600 };
const ICON = { flex: "0 0 auto", marginTop: 1 };
const EMPTY = { serial_no: "", customer_name: "", customer_mobile: "", number_plate: "", vehicle_type: "car", make_model: "", plan_id: "", payment_mode: "cash" };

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
  const [wallet, setWallet] = useState(null);   // distributor wallet (null until loaded)
  const [payStep, setPayStep] = useState(null);  // checkout details while the customer pays online
  const [qrScan, setQrScan] = useState(false);
  // Result of checking the sticker: {value, state: "checking"|"ok"|"bad", text}
  const [qrCheck, setQrCheck] = useState(null);
  const checkRun = useRef(0);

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
  const loadWallet = useCallback(() => { api.get("/dealer/wallet").then((r) => setWallet(r.data)).catch(() => {}); }, []);
  useEffect(() => { loadWallet(); }, [loadWallet]);
  const plan = plans.find((p) => p.id === form.plan_id);
  const cash = form.payment_mode !== "online";
  const walletOn = !!wallet?.enabled;
  const after = plan && wallet ? wallet.balance_paise - plan.price_cents : null;
  const lowBalance = walletOn && cash && plan && after < 0;
  const set = (k) => (e) => { const v = e.target.value; setForm((f) => ({ ...f, [k]: v })); };
  const fillNext = () => { setQrCheck(null); setForm((f) => ({ ...f, serial_no: nextSerial })); };

  // Ask the server about a sticker (scanned, or typed and left): is it in this
  // stock and still unused? A 6-digit code or a QR address becomes the real serial.
  const checkSticker = useCallback(async (raw) => {
    const value = String(raw || "").trim();
    if (!value) { setQrCheck(null); return; }
    checkRun.current += 1;
    const run = checkRun.current;
    setQrCheck({ value, state: "checking" });
    try {
      const r = (await api.get("/dealer/qr/lookup", { params: { value } })).data;
      if (run !== checkRun.current) return;
      const serial = r.serial_no || value;
      if (r.ok) setForm((f) => (f.serial_no.trim() === value ? { ...f, serial_no: serial } : f));
      setQrCheck({ value: r.ok ? serial : value, state: r.ok ? "ok" : "bad", text: r.ok ? `${serial} · ${r.message}` : r.message });
    } catch {
      if (run === checkRun.current) setQrCheck(null);   // older server: the check happens on Send OTP
    }
  }, []);
  const onScanned = (value) => { setQrScan(false); setForm((f) => ({ ...f, serial_no: value })); checkSticker(value); };
  const serialChanged = (e) => { const v = e.target.value; setQrCheck(null); setForm((f) => ({ ...f, serial_no: v })); };
  const shownCheck = qrCheck && qrCheck.value === form.serial_no.trim() ? qrCheck : null;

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
      let r = (await api.post("/dealer/assign/verify", { assign_id: assign.assign_id, code })).data;
      if (r.payment_required) {
        // OTP is right. The customer now pays the company; the plan activates after that.
        setPayStep(r);
        const paid = await runCheckout(r);
        r = (await api.post("/dealer/assign/pay/verify", { assign_id: assign.assign_id, ...paid })).data;
      }
      setResult(r); setStep("done"); setPayStep(null); loadWallet();
    } catch (e) { setErr(e?.response?.data?.detail || e?.message || "OTP verification failed"); }
    finally { setBusy(false); }
  };
  // Payment window was closed: let the customer try the payment again without a new OTP.
  const payAgain = async () => {
    setErr(""); setBusy(true);
    try {
      const paid = await runCheckout(payStep);
      const r = (await api.post("/dealer/assign/pay/verify", { assign_id: assign.assign_id, ...paid })).data;
      setResult(r); setStep("done"); setPayStep(null); loadWallet();
    } catch (e) { setErr(e?.response?.data?.detail || e?.message || "Payment did not complete"); }
    finally { setBusy(false); }
  };

  const reset = () => { setQrCheck(null); setForm(EMPTY); setAssign(null); setCode(""); setResult(null); setErr(""); setPayStep(null); setStep("form"); loadNext(); loadWallet(); };

  return (
    <div className="page" data-testid="dealer-assign-page">
      <div className="container-nk" style={{ maxWidth: 520 }}>
        <Link to="/dealer" className="nav-link" style={{ display: "inline-flex", marginBottom: 12 }}><ArrowLeft size={16} /> Dealer</Link>
        <span className="chip"><QrCode size={13} /> Scan & assign</span>
        <h1 style={{ fontSize: 28, margin: "12px 0 6px" }}>Assign a QR to a <span className="neon">customer</span></h1>
        <p className="muted" style={{ marginBottom: 20 }}>Scan the sticker (or type its serial), enter the customer's details & plan. They confirm with an OTP on their mobile.</p>

        {step === "form" && (
          <form className="glass card-pad" style={{ padding: 24 }} onSubmit={start} data-testid="assign-form">
            <div className="field"><label htmlFor="assign-serial">QR serial number</label>
              <div style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
                <input id="assign-serial" className="input" style={{ flex: 1, minWidth: 0, ...(shownCheck?.state === "bad" ? { borderColor: "var(--danger)" } : null) }} value={form.serial_no} onChange={serialChanged}
                  onBlur={() => { const v = form.serial_no.trim(); if (v && v !== nextSerial && (!qrCheck || qrCheck.value !== v)) checkSticker(v); }}
                  required data-testid="assign-serial" placeholder="NS-2612-000447 or 6-digit code" autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
                <button type="button" className="btn btn-ghost" onClick={() => setQrScan(true)} aria-label="Scan the QR on the sticker with the camera" data-testid="assign-serial-scan" style={{ whiteSpace: "nowrap" }}>
                  <Camera size={17} /> Scan
                </button>
              </div>
              {shownCheck?.state === "checking" && <small className="muted" style={CHECK_LINE} data-testid="assign-serial-checking"><Loader2 size={13} className="spin" style={ICON} /> <span>Checking this sticker…</span></small>}
              {shownCheck?.state === "ok" && <small style={{ ...CHECK_LINE, color: "var(--ok)" }} data-testid="assign-serial-ok"><CheckCircle2 size={13} style={ICON} /> <span>{shownCheck.text}</span></small>}
              {shownCheck?.state === "bad" && <small style={{ ...CHECK_LINE, color: "var(--danger)" }} data-testid="assign-serial-bad"><XCircle size={13} style={ICON} /> <span>{shownCheck.text}</span></small>}
              {!shownCheck && nextSerial && form.serial_no === nextSerial && <small className="muted" style={HELP} data-testid="assign-serial-auto">Next QR in your stock, filled automatically. Check it matches the sticker you hand over, or tap Scan.</small>}
              {!shownCheck && nextSerial && form.serial_no !== nextSerial && <small className="muted" style={HELP}>Tap Scan and point the camera at the sticker's QR, or type the serial or the 6-digit code printed on it. <button type="button" onClick={fillNext} data-testid="assign-serial-use-next" style={{ background: "none", border: 0, padding: 0, color: "var(--primary, #e92546)", cursor: "pointer", fontSize: 11, textDecoration: "underline" }}>Use next in stock: {nextSerial}</button></small>}
              {nextSerial === "" && <small style={{ ...HELP, color: "var(--danger)" }} data-testid="assign-serial-empty">No unused QR left in your stock. Ask the admin for more stickers.</small>}
              {!shownCheck && nextSerial === null && <small className="muted" style={HELP}>Tap Scan and point the camera at the sticker's QR, or type the serial or the 6-digit code printed on it.</small>}
              {qrScan && (
                <Suspense fallback={null}>
                  <QrSerialScanner onDetected={onScanned} onCancel={() => setQrScan(false)} />
                </Suspense>
              )}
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
                {plansFor(plans, form.vehicle_type).map((p) => {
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
            <div className="field"><label>How is the customer paying?</label>
              <div className="nk-seg2" role="radiogroup" aria-label="Payment" data-testid="assign-payment">
                <button type="button" role="radio" aria-checked={cash} className={cash ? "on" : ""} onClick={() => setForm((f) => ({ ...f, payment_mode: "cash" }))} data-testid="assign-pay-cash">
                  <b>{walletOn ? "Cash (from my wallet)" : "Cash"}</b><small>{walletOn ? "Customer pays you. The plan price is taken from your wallet." : "Customer pays you in cash."}</small></button>
                <button type="button" role="radio" aria-checked={!cash} className={!cash ? "on" : ""} onClick={() => setForm((f) => ({ ...f, payment_mode: "online" }))} data-testid="assign-pay-online">
                  <b>Customer pays online</b><small>UPI or card on this phone, after the OTP. Your wallet is not used.</small></button>
              </div>
            </div>
            {walletOn && plan && cash && !lowBalance && (
              <div className="nk-banner ok" data-testid="assign-wallet-after"><Wallet size={18} />
                <span>Plan price <b>{inr(plan.price_cents)}</b>. Wallet after this activation: <b>{inr(after)}</b>{wallet.commission_pct ? <> · you earn <b>{inr(Math.round(plan.price_cents * wallet.commission_pct / 100))}</b> commission</> : null}</span></div>
            )}
            {lowBalance && (
              <div className="nk-banner danger" data-testid="assign-low-balance"><AlertTriangle size={18} />
                <span><b>Low wallet balance.</b> Recharge your wallet to activate this plan. Balance {inr(wallet.balance_paise)}, plan {inr(plan.price_cents)}.
                  <div><Link to="/dealer/wallet" className="btn btn-primary btn-sm" style={{ marginTop: 8 }} data-testid="assign-recharge">Recharge</Link></div></span></div>
            )}
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="assign-error">{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy || lowBalance} data-testid="assign-start"><Smartphone size={16} /> {busy ? "Sending OTP…" : "Send OTP to customer"}</button>
          </form>
        )}

        {step === "otp" && (
          <form className="glass card-pad" style={{ padding: 24 }} onSubmit={verify} data-testid="assign-otp">
            <h2 style={{ fontSize: 20, marginBottom: 6 }}>Enter the OTP</h2>
            <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>Sent to <b>{assign?.mobile}</b> via {assign?.channel}. Ask the customer to read it out.</p>
            {assign?.dev_code && <div className="pill pill-warn" style={{ marginBottom: 14 }}>TEST mode OTP: {assign.dev_code}</div>}
            <div className="field"><label>OTP</label><input className="input" value={code} onChange={(e) => setCode(e.target.value)} required data-testid="assign-code" placeholder="6-digit" style={{ letterSpacing: 4, fontSize: 18 }} /></div>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="assign-otp-error">{err}</p>}
            <div style={{ display: "flex", gap: 10 }}>
              <button type="button" className="btn btn-ghost" onClick={reset}>Cancel</button>
              {payStep
                ? <button type="button" className="btn btn-primary" style={{ flex: 1, justifyContent: "center" }} disabled={busy} onClick={payAgain} data-testid="assign-pay-again"><Wallet size={16} /> {busy ? "Please wait…" : `Take payment ${inr(payStep.amount_paise)}`}</button>
                : <button className="btn btn-primary" style={{ flex: 1, justifyContent: "center" }} disabled={busy} data-testid="assign-verify"><CheckCircle2 size={16} /> {busy ? "Verifying…" : (cash ? "Verify & assign" : "Verify & take payment")}</button>}
            </div>
            {payStep && <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>OTP verified. The plan activates as soon as the customer's payment succeeds.</p>}
          </form>
        )}

        {step === "done" && (
          <div className="glass card-pad center" style={{ padding: 34 }} data-testid="assign-done">
            <ShieldCheck size={56} color="#2fcf7a" />
            <h2 style={{ fontSize: 24, marginTop: 14 }}>QR assigned! ✅</h2>
            <p className="muted" style={{ marginTop: 6 }}>Registered to <b>{assign?.mobile}</b> · plan <b>{result?.plan_name}</b> active.</p>
            <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>Customer can log in with this mobile (OTP) to see their plan & QR.</p>
            {result?.commission_paise > 0 && <p style={{ marginTop: 10, fontWeight: 700, color: "var(--ok)" }} data-testid="assign-commission">You earned {inr(result.commission_paise)} commission.</p>}
            {result?.wallet_balance_paise != null && <p className="muted" style={{ fontSize: 13 }} data-testid="assign-balance">Wallet balance: {inr(result.wallet_balance_paise)}</p>}
            <button className="btn btn-primary" style={{ marginTop: 18 }} onClick={reset} data-testid="assign-another"><QrCode size={16} /> Assign another</button>
          </div>
        )}
      </div>
    </div>
  );
}
