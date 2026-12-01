// Courier for one QR order (admin): book the pickup with the courier partner,
// see where the parcel is, print the label, refresh or cancel the booking.
// With no partner connected it falls back to typing the courier details by hand.
import { useState } from "react";
import api from "@/lib/api";
import { dt, day, errText } from "@/lib/money";
import AdminModal from "@/components/AdminModal";
import { Truck, PackageCheck, RefreshCw, FileText, MapPin, AlertTriangle } from "lucide-react";

const STAGE_PILL = { delivered: "pill-ok", out_for_delivery: "pill-info", failed_attempt: "pill-danger", rto: "pill-danger", rto_delivered: "pill-danger", cancelled: "pill-danger", lost: "pill-danger" };
const STAGE_NAME = { booked: "Courier assigned", pickup_scheduled: "Pickup booked", out_for_pickup: "Courier coming to collect", picked_up: "Picked up", in_transit: "On the way", at_destination: "Reached customer's city", out_for_delivery: "Out for delivery", delivered: "Delivered", failed_attempt: "Delivery failed", rto: "Coming back", rto_delivered: "Returned to us", cancelled: "Cancelled", lost: "Lost or damaged" };
const BEFORE_PICKUP = ["booked", "pickup_scheduled", "out_for_pickup"];

export function Timeline({ events }) {
  if (!events?.length) return <p className="muted" style={{ fontSize: 13.5 }}>No tracking update yet. The first one comes when the courier collects the parcel.</p>;
  return (
    <div data-testid="ship-timeline">
      {events.map((e, i) => (
        <div key={i} style={{ display: "flex", gap: 12, paddingBottom: i < events.length - 1 ? 14 : 0, position: "relative" }}>
          {i < events.length - 1 && <div style={{ position: "absolute", left: 5, top: 14, bottom: 0, width: 2, background: "var(--panel-brd)" }} />}
          <div style={{ width: 12, height: 12, borderRadius: "50%", marginTop: 4, flex: "0 0 12px", background: i === 0 ? "var(--accent)" : "var(--panel-brd)", zIndex: 1 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: i === 0 ? 700 : 500, overflowWrap: "anywhere" }}>{e.text}</div>
            <div className="muted" style={{ fontSize: 12 }}>{dt(e.at)}{e.place ? ` · ${e.place}` : ""}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function OrderCourier({ order: o, courier, onChange, onManual }) {
  const [modal, setModal] = useState(null);      // "book" | "track"
  const [info, setInfo] = useState(null);
  const [f, setF] = useState({});
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const s = info?.shipment || o.shipment;
  const canShip = o.paid && !o.refunded && ["printed", "shipped", "out_for_delivery"].includes(o.status);

  const open = async (kind) => {
    setErr(""); setModal(kind); setInfo(null);
    try {
      const r = (await api.get(`/admin/orders/${o.id}/shipment`)).data;
      setInfo(r); setF({ state: r.suggest.state || "", weight_g: r.suggest.weight_g, length_cm: r.suggest.length_cm, breadth_cm: r.suggest.breadth_cm, height_cm: r.suggest.height_cm });
    } catch (e) { setErr(errText(e, "Could not load.")); }
  };
  const close = () => { setModal(null); setInfo(null); onChange && onChange(); };
  const run = async (name, fn) => {
    setBusy(name); setErr("");
    try { await fn(); } catch (e) { setErr(errText(e, "Something went wrong. Try again.")); }
    finally { setBusy(""); }
  };
  const book = (e) => { e.preventDefault(); run("book", async () => {
    const r = (await api.post(`/admin/orders/${o.id}/shipment/book`, { state: f.state, weight_g: Number(f.weight_g), length_cm: Number(f.length_cm), breadth_cm: Number(f.breadth_cm), height_cm: Number(f.height_cm) })).data;
    setInfo((p) => ({ ...p, shipment: r.shipment })); setModal("track");
  }); };
  const refresh = () => run("refresh", async () => { const r = (await api.post(`/admin/orders/${o.id}/shipment/refresh`)).data; setInfo((p) => ({ ...p, shipment: r.shipment })); });
  const cancel = () => { if (!window.confirm("Cancel this courier booking? You can book again after that.")) return; run("cancel", async () => { await api.post(`/admin/orders/${o.id}/shipment/cancel`); close(); }); };
  const a = info?.address || o.address || {};

  return (
    <>
      {s ? (
        <div style={{ marginTop: 6, fontSize: 11.5, lineHeight: 1.45 }} data-testid={`ship-${o.id}`}>
          {(s.stage !== o.status || s.attention) && <span className={`pill ${STAGE_PILL[s.stage] || "pill-info"}`} style={{ padding: "2px 8px", fontSize: 11 }}>{s.attention && <AlertTriangle size={11} style={{ display: "inline", verticalAlign: "-1px", marginRight: 3 }} />}{STAGE_NAME[s.stage] || s.label || "Booked"}</span>}
          <div className="muted" style={{ marginTop: 4 }}>{s.courier}<br />{s.awb}</div>
          <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
            <button className="btn btn-ghost btn-sm" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => open("track")} data-testid={`ship-track-${o.id}`}><MapPin size={12} /> Track</button>
            {s.label_url && <a className="btn btn-ghost btn-sm" style={{ padding: "4px 8px", fontSize: 11 }} href={s.label_url} target="_blank" rel="noreferrer" data-testid={`ship-label-${o.id}`}><FileText size={12} /> Label</a>}
          </div>
        </div>
      ) : (
        <>
          {o.tracking_no && (
            <div className="muted" style={{ fontSize: 11.5, marginTop: 6, lineHeight: 1.4 }} data-testid={`tracking-${o.id}`}>
              {o.courier}<br />{o.tracking_url ? <a href={o.tracking_url} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>{o.tracking_no}</a> : o.tracking_no}
            </div>
          )}
          {canShip && courier?.ready && !o.tracking_no && o.status === "printed" && (
            <div><button className="btn btn-primary btn-sm" style={{ padding: "5px 9px", fontSize: 11.5, marginTop: 8 }} onClick={() => open("book")} data-testid={`ship-book-${o.id}`}><Truck size={12} /> Book courier pickup</button></div>
          )}
          {canShip && (
            <button className="btn btn-ghost btn-sm" style={{ padding: "4px 8px", fontSize: 11, marginTop: 6 }} onClick={onManual} data-testid={`track-edit-${o.id}`}><PackageCheck size={12} /> {o.tracking_no ? "Change courier" : courier?.ready ? "Type courier by hand" : "Add courier"}</button>
          )}
        </>
      )}

      {modal === "book" && (
        <AdminModal title="Book courier pickup" sub={`${o.number_plate || ""} · ${o.user?.name || ""}. The courier partner picks a courier, gives the tracking number and comes to collect.`} onClose={close} testid="ship-book-modal" width={470}>
          {!info ? (err ? <p style={{ color: "var(--danger)", fontSize: 13 }}>{err}</p> : <div className="spinner" />) : (
            <form onSubmit={book}>
              <div style={{ fontSize: 13.5, lineHeight: 1.5, border: "1px solid var(--panel-brd)", borderRadius: 12, padding: "10px 12px", marginBottom: 12 }} data-testid="ship-book-address">
                <b>{a.name}</b> · {a.phone}<br />{a.line1}{a.line2 ? `, ${a.line2}` : ""}<br />{a.city} - {a.pincode}{a.landmark ? ` (${a.landmark})` : ""}
              </div>
              <div className="field"><label>State (check it once)</label><input className="input" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} required maxLength={60} placeholder="Maharashtra" data-testid="ship-book-state" /></div>
              <div className="field"><label>Parcel: weight (grams) and size (cm)</label>
                <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr 1fr 1fr", gap: 8 }}>
                  <input className="input" type="number" min={10} value={f.weight_g} onChange={(e) => setF({ ...f, weight_g: e.target.value })} required aria-label="Weight in grams" data-testid="ship-book-weight" />
                  <input className="input" type="number" min={1} value={f.length_cm} onChange={(e) => setF({ ...f, length_cm: e.target.value })} required aria-label="Length" />
                  <input className="input" type="number" min={1} value={f.breadth_cm} onChange={(e) => setF({ ...f, breadth_cm: e.target.value })} required aria-label="Breadth" />
                  <input className="input" type="number" min={1} value={f.height_cm} onChange={(e) => setF({ ...f, height_cm: e.target.value })} required aria-label="Height" />
                </div>
                <small className="muted" style={{ fontSize: 12, display: "block", marginTop: 5 }}>Weight · length · breadth · height. The usual envelope is filled in already.</small></div>
              {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="ship-book-error">{err}</p>}
              <button className="btn btn-primary btn-block" disabled={busy === "book"} data-testid="ship-book-save">{busy === "book" ? "Booking… (takes a few seconds)" : "Book pickup"}</button>
              <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>The customer gets a message now, and again at every step until delivery.</p>
            </form>
          )}
        </AdminModal>
      )}

      {modal === "track" && (
        <AdminModal title="Parcel tracking" sub={`${o.number_plate || ""} · ${o.user?.name || ""}`} onClose={close} testid="ship-track-modal" width={500}>
          {!s ? (err ? <p style={{ color: "var(--danger)", fontSize: 13 }}>{err}</p> : <div className="spinner" />) : (
            <>
              <div className="nk-kv" style={{ marginBottom: 12 }}>
                <div><b style={{ fontSize: 15 }}>{STAGE_NAME[s.stage] || s.label || "—"}</b><small>Status</small></div>
                <div><b style={{ fontSize: 15 }}>{s.courier || "—"}</b><small>Courier</small></div>
                <div><b style={{ fontSize: 13.5 }}>{s.awb || "—"}</b><small>Tracking number</small></div>
                {s.etd && <div><b style={{ fontSize: 15 }}>{day(s.etd)}</b><small>Expected delivery</small></div>}
              </div>
              {s.attention && <div className="nk-banner danger" style={{ marginBottom: 12 }}><AlertTriangle size={18} /> <span>This parcel needs attention: {s.label || STAGE_NAME[s.stage]}. Call the customer or the courier.</span></div>}
              {s.pickup_error && !s.pickup_requested && <div className="nk-banner" style={{ marginBottom: 12 }}><AlertTriangle size={18} /> <span>The tracking number is ready but the pickup was not booked: {s.pickup_error}</span></div>}
              {s.pickup_text && <p className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>{s.pickup_text}</p>}
              <Timeline events={s.events} />
              {err && <p style={{ color: "var(--danger)", fontSize: 13, marginTop: 10 }} data-testid="ship-track-error">{err}</p>}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
                <button className="btn btn-ghost btn-sm" onClick={refresh} disabled={busy === "refresh"} data-testid="ship-refresh"><RefreshCw size={13} /> {busy === "refresh" ? "Checking…" : "Check now"}</button>
                {s.label_url && <a className="btn btn-ghost btn-sm" href={s.label_url} target="_blank" rel="noreferrer"><FileText size={13} /> Print label</a>}
                {s.pickup_error && !s.pickup_requested && <button className="btn btn-primary btn-sm" onClick={() => setModal("book")} data-testid="ship-rebook">Try pickup again</button>}
                {BEFORE_PICKUP.includes(s.stage) && <button className="btn btn-ghost btn-sm" style={{ color: "#e92546" }} onClick={cancel} disabled={busy === "cancel"} data-testid="ship-cancel">Cancel booking</button>}
              </div>
              <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>{s.booked_by_name ? `Booked by ${s.booked_by_name} · ` : ""}{s.last_sync_at ? `last checked ${dt(s.last_sync_at)}` : ""}</p>
            </>
          )}
        </AdminModal>
      )}
    </>
  );
}
