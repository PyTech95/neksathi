import { useEffect, useState } from "react";
import { useParams, useNavigate, Link, Navigate } from "react-router-dom";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { Capacitor } from "@capacitor/core";
import { QrCode, CheckCircle2, LogIn, Car, Ban, Clock, Tag as TagIcon, Smartphone } from "lucide-react";
import { useT } from "@/lib/i18n";
import { isAndroid, isWebView, openAppUrl } from "@/lib/appLink";
import VehicleFields, { tidyVehicle } from "@/components/VehicleFields";
import PlateInput from "@/components/PlateInput";
import { isValidPlate } from "@/lib/vehicleData";

const TYPES = ["car", "bike", "tractor", "commercial", "other"];
const TAG_TYPES = [
  { v: "kid", l: "School kid" }, { v: "patient", l: "Patient / Elderly" }, { v: "staff", l: "Office / Staff" },
  { v: "person", l: "Person" }, { v: "pet", l: "Pet" }, { v: "bag", l: "Bag" }, { v: "luggage", l: "Luggage" }, { v: "other", l: "Other" },
];
const TAG_PERSON = ["kid", "patient", "staff", "person"];
const isNative = () => { try { return Capacitor.isNativePlatform(); } catch { return false; } };

export default function Claim() {
  const { serial } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const { t } = useT();
  const [useWeb, setUseWeb] = useState(false);      // "Activate on this website" was chosen
  const [preview, setPreview] = useState(null);
  const [state, setState] = useState("loading"); // loading | activate | blocked | error | done
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ number_plate: "", vehicle_type: "car", brand: "", model: "", color: "", speed_limit_kmh: 80 });
  const [tagForm, setTagForm] = useState({ name: "", tag_type: "kid", description: "", blood_group: "", medical_notes: "", guardian_name: "", guardian_phone: "" });

  const isTag = preview?.intended_type === "tag";
  // A vehicle or tag sticker from stock is activated after approval: that is done on
  // "Activate my QR" (scan the stickers, say what they are for, pick the plan, send),
  // in the app and on the website alike. Only a digital card or a sticker made for an
  // organisation's members is set up on this page.
  const viaApproval = !!preview?.needs_approval;
  const activatePath = `/activate?serial=${encodeURIComponent(serial)}`;

  useEffect(() => {
    api.get(`/public/claim/${serial}`)
      .then((r) => {
        const d = r.data;
        if (d.status === "assigned" && d.qr_id) { nav(`/scan/${d.qr_id}`, { replace: true }); return; }
        if (d.status === "blocked") { setState(d.not_ready ? "notready" : "blocked"); return; }
        // In the app a new sticker opens "Activate my QR" with it already found.
        if (isNative() && d.intended_type !== "card") { nav(`/activate?serial=${encodeURIComponent(serial)}`, { replace: true }); return; }
        setPreview(d); setState("activate");
      })
      .catch((e) => { setErr(e?.response?.data?.detail || "Serial not found"); setState("error"); });
  }, [serial, nav]);

  const activate = async (e) => {
    e.preventDefault();
    if (!user) { nav(`/otp-login?next=${encodeURIComponent(`/claim/${serial}`)}`); return; }
    setErr(""); setBusy(true);
    try {
      if (!isTag && !isValidPlate(form.number_plate)) { setErr("Enter a valid vehicle number — e.g. HR09AB1235 or 23BH1234AB."); setBusy(false); return; }
      const product_type = isTag ? "tag" : "vehicle";
      const payload = isTag ? { ...tagForm } : { number_plate: form.number_plate, vehicle_type: form.vehicle_type, ...tidyVehicle(form), speed_limit_kmh: Number(form.speed_limit_kmh) };
      const r = await api.post(`/qr/claim`, { serial_no: serial, product_type, payload });
      setState("done");
      setPreview((p) => ({ ...p, qr_id: r.data.qr_id, item_id: r.data.id }));
    } catch (e) { setErr(e?.response?.data?.detail || "Activation failed"); } finally { setBusy(false); }
  };

  // A new sticker scanned with an Android phone's camera opens here, in the
  // browser. The app is the place to activate it: one link opens the app, or
  // the Play Store when the app is not on the phone (the sticker rides along,
  // so after the install the app opens on this same sticker).
  const offerApp = state === "activate" && !user && !useWeb && !isNative() && isAndroid();
  const appUrl = openAppUrl(`/claim/${serial}`, `claim=${serial}`);
  useEffect(() => {
    if (!offerApp || isWebView()) return undefined;
    const key = `ns_claim_auto_${serial}`;
    try { if (sessionStorage.getItem(key)) return undefined; sessionStorage.setItem(key, "1"); } catch { return undefined; }
    const id = setTimeout(() => { window.location.href = appUrl; }, 900);      // once; the button stays if the browser does not allow it
    return () => clearTimeout(id);
  }, [offerApp, appUrl, serial]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setT = (k) => (e) => setTagForm({ ...tagForm, [k]: e.target.value });
  const tagIsPerson = TAG_PERSON.includes(tagForm.tag_type);

  return (
    <div className="page" data-testid="claim-page">
      <div className="container-nk" style={{ maxWidth: 460 }}>
        <div className="glass card-pad fade-up" style={{ padding: 32, marginTop: 20 }}>
          {state === "loading" && <div className="spinner" />}

          {state === "error" && <div className="center" data-testid="claim-error"><h1 style={{ fontSize: 26 }}>QR not found</h1><p className="muted">{err}</p></div>}

          {state === "notready" && (
            <div className="center" data-testid="claim-not-ready"><Clock size={48} color="#f59e0b" style={{ margin: "0 auto" }} /><h1 style={{ fontSize: 24, marginTop: 12 }}>{t("clm.notReadyT")}</h1><p className="muted">{t("clm.notReady")}</p></div>
          )}

          {state === "blocked" && (
            <div className="center" data-testid="claim-blocked"><Ban size={48} color="#ff3b5c" /><h1 style={{ fontSize: 24, marginTop: 12 }}>QR blocked</h1><p className="muted">This QR sticker has been blocked. Contact Nek Sathi support.</p></div>
          )}

          {offerApp && (
            <div data-testid="claim-get-app" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="center"><div className="brand-badge" style={{ width: 56, height: 56, borderRadius: 16, margin: "0 auto" }}><QrCode size={26} /></div></div>
              <h1 className="center" style={{ fontSize: 26, margin: 0 }}>{t("clm.title1")} <span className="neon">{t("clm.title2")}</span></h1>
              <p className="center muted" style={{ margin: 0 }}>{t("clm.sub")}</p>
              <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                {["clm.s1", "clm.s2", "clm.s3"].map((k, i) => (
                  <li key={k} style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14.5 }}>
                    <span aria-hidden="true" style={{ flex: "0 0 26px", width: 26, height: 26, borderRadius: 13, background: "#e92546", color: "#fff", fontWeight: 800, fontSize: 13, display: "flex", alignItems: "center", justifyContent: "center" }}>{i + 1}</span>
                    <span>{t(k)}</span>
                  </li>
                ))}
              </ol>
              <a className="btn btn-primary btn-block" href={appUrl} data-testid="claim-open-app" style={{ minHeight: 54, fontSize: 16 }}><Smartphone size={18} /> {t("clm.open")}</a>
              <button type="button" className="btn btn-ghost btn-block" onClick={() => setUseWeb(true)} data-testid="claim-use-web">{t("clm.web")}</button>
            </div>
          )}

          {state === "activate" && !offerApp && viaApproval && (user ? <Navigate to={activatePath} replace /> : (
            <div data-testid="claim-login" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="center"><div className="brand-badge" style={{ width: 56, height: 56, borderRadius: 16, margin: "0 auto" }}><QrCode size={26} /></div></div>
              <h1 className="center" style={{ fontSize: 26, margin: 0 }}>{t("clm.title1")} <span className="neon">{t("clm.title2")}</span></h1>
              <p className="center muted" style={{ margin: 0 }}>{t("clm.webSub")}</p>
              <Link className="btn btn-primary btn-block" to={`/otp-login?next=${encodeURIComponent(activatePath)}`} data-testid="claim-login-btn" style={{ minHeight: 54, fontSize: 16 }}><LogIn size={18} /> {t("clm.login")}</Link>
            </div>
          ))}

          {state === "activate" && !offerApp && !viaApproval && (
            <div data-testid="claim-activate">
              <div className="center"><div className="brand-badge" style={{ width: 56, height: 56, borderRadius: 16, margin: "0 auto" }}>{isTag ? <TagIcon size={26} /> : <QrCode size={26} />}</div></div>
              <h1 className="center" style={{ fontSize: 26, marginTop: 14 }}>Activate your <span className="neon">{isTag ? "ID tag" : "QR"}</span></h1>
              {preview?.org_name ? <p className="center muted" style={{ marginBottom: 6 }}><b style={{ color: "var(--text)" }}>{preview.org_name}</b></p> : null}
              {!user && <p className="center muted" style={{ fontSize: 13, marginBottom: 14 }}>Log in / register to become the owner of this {isTag ? "tag" : "QR"}.</p>}
              <form onSubmit={activate}>
                {isTag ? (
                  <>
                    <div className="field"><label>Name / label</label><input className="input" value={tagForm.name} onChange={setT("name")} required={!!user} data-testid="claim-tag-name" placeholder="e.g. Sunil (Class 4-B)" /></div>
                    <div className="field"><label>Type</label>
                      <select className="input" value={tagForm.tag_type} onChange={setT("tag_type")} data-testid="claim-tag-type">{TAG_TYPES.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}</select>
                    </div>
                    {tagIsPerson && (
                      <>
                        <div className="grid grid-2">
                          <div className="field"><label>Blood group</label><input className="input" value={tagForm.blood_group} onChange={setT("blood_group")} data-testid="claim-tag-blood" placeholder="O+" /></div>
                          <div className="field"><label>Allergies / medical</label><input className="input" value={tagForm.medical_notes} onChange={setT("medical_notes")} data-testid="claim-tag-medical" placeholder="Asthma…" /></div>
                        </div>
                        <div className="grid grid-2">
                          <div className="field"><label>Guardian name</label><input className="input" value={tagForm.guardian_name} onChange={setT("guardian_name")} data-testid="claim-tag-guardian-name" placeholder="Parent / next of kin" /></div>
                          <div className="field"><label>Guardian phone</label><input className="input" value={tagForm.guardian_phone} onChange={setT("guardian_phone")} data-testid="claim-tag-guardian-phone" placeholder="+91 …" /></div>
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <PlateInput value={form.number_plate} onChange={(v) => setForm((f) => ({ ...f, number_plate: v }))} testid="claim-plate" required={!!user} />
                    <div className="field"><label>Vehicle type</label>
                      <select className="input" value={form.vehicle_type} onChange={(e) => setForm((f) => ({ ...f, vehicle_type: e.target.value, brand: "", model: "" }))} data-testid="claim-type">{TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select>
                    </div>
                    <VehicleFields
                      value={{ brand: form.brand, model: form.model, color: form.color }}
                      onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
                      idPrefix="claim"
                      type={form.vehicle_type}
                    />
                  </>
                )}
                {err && <p style={{ color: "var(--danger)", fontSize: 14, marginBottom: 10 }} data-testid="claim-error-msg">{err}</p>}
                <button className="btn btn-primary btn-block" disabled={busy} data-testid="claim-submit">
                  {user ? <><CheckCircle2 size={17} /> {busy ? "Activating…" : `Activate & register ${isTag ? "tag" : "vehicle"}`}</> : <><LogIn size={17} /> Log in to activate</>}
                </button>
              </form>
            </div>
          )}

          {state === "done" && (
            <div className="center" data-testid="claim-done">
              <CheckCircle2 size={60} color="#e92546" />
              <h1 style={{ fontSize: 26, marginTop: 14 }}>{isTag ? "Tag" : "QR"} Activated! 🎉</h1>
              <p className="muted" style={{ marginTop: 6 }}>Your {isTag ? "ID tag" : "vehicle"} is now linked and this QR is <b style={{ color: "var(--text)" }}>Active</b>.</p>
              <div style={{ display: "flex", gap: 10, marginTop: 18, justifyContent: "center" }}>
                {isTag
                  ? <Link to={`/tag/${preview?.item_id}`} className="btn btn-primary" data-testid="go-tag"><TagIcon size={16} /> Manage tag</Link>
                  : <Link to={`/vehicle/${preview?.item_id}`} className="btn btn-primary" data-testid="go-vehicle"><Car size={16} /> Manage vehicle</Link>}
                <Link to="/dashboard" className="btn btn-ghost">Dashboard</Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
