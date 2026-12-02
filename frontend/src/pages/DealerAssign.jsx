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
// Everything a distributor can sell: a vehicle sticker, a tag sticker, or a safety service (no sticker).
const KINDS = [
  { key: "vehicle", title: "Vehicle QR", sub: "Car, bike, truck, tractor" },
  { key: "tag", title: "Tag QR", sub: "Phone, bag, child, pet, keys, door" },
  { key: "service", title: "Safety service", sub: "No sticker needed" },
];
const TAG_TYPES = [
  ["phone", "Phone"], ["laptop", "Laptop"], ["kid", "Child"], ["patient", "Patient / elderly"], ["person", "Person"],
  ["pet", "Pet"], ["bag", "Bag"], ["luggage", "Luggage"], ["keys", "Keys"], ["door", "Smart doorbell"], ["staff", "Staff ID"],
];
const SERVICE_NAMES = { theft: "Phone theft protection", family: "Family and live location", zones: "Safe zones", sos_plus: "SOS plus", road: "Road safety" };
const HELP = { fontSize: 11, display: "block", lineHeight: 1.45, marginTop: 5 };
const CHECK_LINE = { ...HELP, display: "flex", gap: 5, alignItems: "flex-start", fontSize: 12, fontWeight: 600 };
const ICON = { flex: "0 0 auto", marginTop: 1 };
const EMPTY = { kind: "vehicle", serial_no: "", customer_name: "", customer_mobile: "", number_plate: "", vehicle_type: "car", make_model: "", tag_type: "phone", item_name: "", plan_id: "", payment_mode: "cash" };

export default function DealerAssign() {
  const [plans, setPlans] = useState([]);
  const [tagPlans, setTagPlans] = useState([]);
  const [servicePlans, setServicePlans] = useState([]);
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

  // Is there any unused sticker left in this distributor's stock? Nothing is
  // printed on a sticker to type, so the sticker handed over is always scanned.
  const loadNext = useCallback(async () => {
    try {
      const r = await api.get("/dealer/inventory?status=sold&limit=1");
      setNextSerial(r.data?.items?.[0]?.serial_no || "");
    } catch { setNextSerial(null); }
  }, []);

  useEffect(() => { api.get("/plans").then((r) => setPlans((r.data || []).filter((p) => p.active))).catch(() => {}); }, []);
  useEffect(() => {
    api.get("/tag-plans").then((r) => setTagPlans(((r.data?.items || r.data) || []).filter((p) => p.active !== false))).catch(() => {});
    api.get("/service-plans").then((r) => setServicePlans(r.data?.items || [])).catch(() => {});
  }, []);
  useEffect(() => { loadNext(); }, [loadNext]);
  const loadWallet = useCallback(() => { api.get("/dealer/wallet").then((r) => setWallet(r.data)).catch(() => {}); }, []);
  useEffect(() => { loadWallet(); }, [loadWallet]);
  const kind = form.kind;
  const needsSticker = kind !== "service";
  // The plans on sale for what is being sold.
  const shownPlans = kind === "vehicle" ? plansFor(plans, form.vehicle_type)
    : kind === "tag" ? tagPlans.filter((p) => p.tag_type === form.tag_type)
      : servicePlans;
  const plan = shownPlans.find((p) => p.id === form.plan_id);
  const setKind = (k) => { setErr(""); setForm((f) => ({ ...f, kind: k, plan_id: "" })); };
  const cash = form.payment_mode !== "online";
  const walletOn = !!wallet?.enabled;
  const after = plan && wallet ? wallet.balance_paise - plan.price_cents : null;
  const lowBalance = walletOn && cash && plan && after < 0;
  const set = (k) => (e) => { const v = e.target.value; setForm((f) => ({ ...f, [k]: v })); };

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
      setQrCheck({ value: r.ok ? serial : value, state: r.ok ? "ok" : "bad", text: r.message });
    } catch {
      if (run === checkRun.current) setQrCheck(null);   // older server: the check happens on Send OTP
    }
  }, []);
  const onScanned = (value) => { setQrScan(false); setForm((f) => ({ ...f, serial_no: value })); checkSticker(value); };
  const shownCheck = qrCheck && qrCheck.value === form.serial_no.trim() ? qrCheck : null;

  const start = async (e) => {
    e.preventDefault(); setErr("");
    if (needsSticker && !form.serial_no.trim()) { setErr("Scan the sticker you are handing over first."); return; }
    if (kind === "vehicle" && !form.number_plate.trim()) { setErr("Enter the vehicle number."); return; }
    if (!plan) { setErr("Choose the plan the customer is taking."); return; }
    setBusy(true);
    try {
      const base = { kind, customer_name: form.customer_name.trim(), customer_mobile: form.customer_mobile, plan_id: form.plan_id, payment_mode: form.payment_mode };
      const body = kind === "vehicle" ? { ...base, serial_no: form.serial_no, number_plate: form.number_plate, vehicle_type: form.vehicle_type, make_model: form.make_model }
        : kind === "tag" ? { ...base, serial_no: form.serial_no, tag_type: form.tag_type, item_name: form.item_name.trim() }
          : base;
      const r = await api.post("/dealer/assign/start", body);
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
        <Link to="/dealer" className="nav-link" style={{ display: "inline-flex", marginBottom: 12 }}><ArrowLeft size={16} /> Home</Link>
        <span className="chip"><QrCode size={13} /> Sell</span>
        <h1 style={{ fontSize: 28, margin: "12px 0 6px" }}>Sell to a <span className="neon">customer</span></h1>
        <p className="muted" style={{ marginBottom: 12 }}>Choose what you are selling, enter the customer's details and plan. They confirm with an OTP on their mobile.</p>
        <ol aria-label="Steps" data-testid="assign-steps" style={{ listStyle: "none", padding: 0, margin: "0 0 18px", display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
          {["Choose", "Customer", "OTP"].map((name, i) => {
            const now = step === "form" ? 0 : step === "otp" ? 2 : 3;
            const on = i <= now || (i === 1 && now === 0 && !!form.plan_id);
            return (
              <li key={name} style={{ textAlign: "center", fontSize: 12.5, fontWeight: 700, padding: "8px 4px", borderRadius: 10, color: on ? "#e92546" : "var(--muted)", background: on ? "rgba(233,37,70,.10)" : "transparent", border: "1px solid rgba(179,18,47,.16)" }}>
                {i + 1}. {name}
              </li>
            );
          })}
        </ol>

        {step === "form" && (
          <form className="glass card-pad" style={{ padding: 24 }} onSubmit={start} data-testid="assign-form">
            <div className="field"><label>What are you selling?</label>
              <div role="radiogroup" aria-label="What are you selling?" data-testid="assign-kind" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
                {KINDS.map((k) => {
                  const on = kind === k.key;
                  return (
                    <button type="button" key={k.key} role="radio" aria-checked={on} onClick={() => setKind(k.key)} data-testid={`assign-kind-${k.key}`}
                      style={{ textAlign: "left", cursor: "pointer", padding: "12px 12px", borderRadius: 14, font: "inherit", color: "inherit", background: on ? "rgba(233,37,70,.10)" : "transparent", border: on ? "2px solid #e92546" : "2px solid rgba(179,18,47,.16)" }}>
                      <b style={{ display: "block", fontSize: 14.5 }}>{k.title}</b>
                      <small className="muted" style={{ fontSize: 11.5, lineHeight: 1.35, display: "block" }}>{k.sub}</small>
                    </button>
                  );
                })}
              </div>
            </div>
            {needsSticker && (
            <div className="field"><label>Sticker</label>
              <button type="button" className={`btn btn-block ${shownCheck?.state === "ok" ? "btn-ghost" : "btn-primary"}`} onClick={() => setQrScan(true)} aria-label="Scan the QR on the sticker with the camera" data-testid="assign-serial-scan" style={{ justifyContent: "center" }}>
                <Camera size={17} /> {form.serial_no ? "Scan again" : "Scan the sticker"}
              </button>
              {shownCheck?.state === "checking" && <small className="muted" style={CHECK_LINE} data-testid="assign-serial-checking"><Loader2 size={13} className="spin" style={ICON} /> <span>Checking this sticker…</span></small>}
              {shownCheck?.state === "ok" && <small style={{ ...CHECK_LINE, color: "var(--ok)" }} data-testid="assign-serial-ok"><CheckCircle2 size={13} style={ICON} /> <span>{shownCheck.text}</span></small>}
              {shownCheck?.state === "bad" && <small style={{ ...CHECK_LINE, color: "var(--danger)" }} data-testid="assign-serial-bad"><XCircle size={13} style={ICON} /> <span>{shownCheck.text}</span></small>}
              {!shownCheck && !form.serial_no && <small className="muted" style={HELP}>Point the camera at the QR of the sticker you hand to the customer.</small>}
              {nextSerial === "" && <small style={{ ...HELP, color: "var(--danger)" }} data-testid="assign-serial-empty">No unused QR left in your stock. Ask the admin for more stickers.</small>}
              {qrScan && (
                <Suspense fallback={null}>
                  <QrSerialScanner onDetected={onScanned} onCancel={() => setQrScan(false)} />
                </Suspense>
              )}
            </div>
            )}
            {kind === "service" && <p className="muted" style={{ fontSize: 12.5, margin: "0 0 12px" }} data-testid="assign-service-note">No sticker is needed. The service starts on the customer's phone number as soon as they confirm the OTP.</p>}
            <div className="field"><label>Customer name</label><input className="input" value={form.customer_name} onChange={set("customer_name")} required maxLength={80} autoCapitalize="words" data-testid="assign-name" placeholder="Full name of the customer" /></div>
            <div className="field"><label>Customer mobile ⭐</label><input className="input" value={form.customer_mobile} onChange={set("customer_mobile")} required data-testid="assign-mobile" placeholder="10-digit — this becomes the owner" /></div>
            {kind === "vehicle" && (
              <>
                <PlateInput value={form.number_plate} onChange={(v) => setForm((f) => ({ ...f, number_plate: v }))} testid="assign-plate" scan />
                <div className="grid grid-2">
                  <div className="field"><label>Type</label><select className="input" value={form.vehicle_type} onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, vehicle_type: v, plan_id: "" })); }} data-testid="assign-type">{TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select></div>
                  <div className="field"><label>Make & model</label><input className="input" value={form.make_model} onChange={set("make_model")} data-testid="assign-model" placeholder="optional" /></div>
                </div>
              </>
            )}
            {kind === "tag" && (
              <div className="grid grid-2">
                <div className="field"><label>What is the tag for?</label>
                  <select className="input" value={form.tag_type} onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, tag_type: v, plan_id: "" })); }} data-testid="assign-tag-type">
                    {TAG_TYPES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                  </select>
                </div>
                <div className="field"><label>Name (optional)</label><input className="input" value={form.item_name} onChange={set("item_name")} maxLength={60} data-testid="assign-item-name" placeholder="e.g. School bag, Bruno" /></div>
              </div>
            )}
            <div className="field"><label>Plan customer is taking</label>
              {/* One box per plan (same look as the admin's plan cards); tap a box to choose it. */}
              <div role="radiogroup" aria-label="Plan customer is taking" data-testid="assign-plan" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: 12 }}>
                {shownPlans.map((p) => {
                  const on = form.plan_id === p.id;
                  return (
                    <button type="button" key={p.id} role="radio" aria-checked={on} onClick={() => setForm((f) => ({ ...f, plan_id: p.id }))}
                      className="glass card-pad" data-testid={`assign-plan-${p.code || p.id}`}
                      style={{ textAlign: "left", cursor: "pointer", padding: 16, font: "inherit", color: "inherit", border: on ? "2px solid #e92546" : "2px solid rgba(179,18,47,.14)", boxShadow: on ? "0 0 0 3px rgba(233,37,70,.14)" : undefined }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <b style={{ fontSize: 16 }}>{p.name}</b>
                        {on ? <CheckCircle2 size={20} color="#e92546" /> : <Circle size={20} className="muted" />}
                      </div>
                      {p.popular && <span className="chip" style={{ marginTop: 8, color: "#e92546" }}><Star size={12} /> Most popular</span>}
                      <div className="stat-num neon" style={{ fontSize: 24, marginTop: 6 }}>{rupee(p.price_cents)}<span className="muted" style={{ fontSize: 13 }}> · {p.validity_days} days</span></div>
                      {p.description && <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>{p.description}</p>}
                      {kind === "service" && (p.services || []).length > 0 && <p style={{ fontSize: 12, margin: "6px 0 0" }}><b>Includes:</b> {p.services.map((k) => SERVICE_NAMES[k] || k).join(", ")}</p>}
                      {(p.features || []).length > 0 && (
                        <ul className="muted" style={{ fontSize: 12, margin: "8px 0 0", paddingLeft: 18 }}>
                          {p.features.map((f, i) => <li key={i}>{f}</li>)}
                        </ul>
                      )}
                    </button>
                  );
                })}
              </div>
              {shownPlans.length === 0 && <small className="muted" style={{ fontSize: 12 }} data-testid="assign-no-plans">No plan on sale for this yet. Ask the admin to add one.</small>}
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
            <h2 style={{ fontSize: 24, marginTop: 14 }}>{result?.kind === "service" ? "Service started! ✅" : "QR assigned! ✅"}</h2>
            <p className="muted" style={{ marginTop: 6 }}>Registered to <b>{assign?.mobile}</b> · plan <b>{result?.plan_name}</b> active.</p>
            <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>Customer can log in with this mobile (OTP) to see their plan & QR.</p>
            {result?.commission_paise > 0 && <p style={{ marginTop: 10, fontWeight: 700, color: "var(--ok)" }} data-testid="assign-commission">You earned {inr(result.commission_paise)} commission.</p>}
            {result?.wallet_balance_paise != null && <p className="muted" style={{ fontSize: 13 }} data-testid="assign-balance">Wallet balance: {inr(result.wallet_balance_paise)}</p>}
            <button className="btn btn-primary" style={{ marginTop: 18 }} onClick={reset} data-testid="assign-another"><QrCode size={16} /> Sell another</button>
          </div>
        )}
      </div>
    </div>
  );
}
