import { useEffect, useState, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import api from "@/lib/api";
import LostHelp from "@/components/LostHelp";
import VehicleExtras from "@/components/VehicleExtras";
import { formatPlate } from "@/lib/vehicleData";
import QrStickerCard from "@/components/QrStickerCard";
import { ArrowLeft, Check, Copy, ShieldAlert, Navigation, Users, Car, Truck, QrCode, PauseCircle, PlayCircle, MessageCircle, MessageSquare } from "lucide-react";

import PayButton from "@/components/PayButton";
import AlertSoundPicker from "@/components/AlertSoundPicker";
import { useT } from "@/lib/i18n";

const PLAN_PILL = { active: "pill-ok", grace: "pill-warn", expired: "pill-danger", none: "pill-muted" };

export default function VehicleDetail() {
  const { id } = useParams();
  const [v, setV] = useState(null);
  const [loading, setLoading] = useState(true);
  const [inviteUrl, setInviteUrl] = useState("");
  const [inviteCopied, setInviteCopied] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const { t } = useT();
  // The sound of this vehicle's scan alerts: saved straight away.
  const saveSound = async (snd) => {
    try { const r = await api.put(`/vehicles/${id}/alert-sound`, snd); setV(r.data); }
    catch (e) { throw new Error(e?.response?.data?.detail || t("snd.saveFail")); }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rv = await api.get(`/vehicles/${id}`);
      setV(rv.data);
    } finally { setLoading(false); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const toggleLost = async () => { const r = await api.post(`/vehicles/${id}/lost_mode`, { enabled: !v.lost_mode }); setV(r.data); };
  const togglePause = async () => { const r = await api.post(`/vehicles/${id}/qr-pause`, { paused: !v.qr_paused }); setV(r.data); };
  const createInvite = async () => { setInviteBusy(true); try { const r = await api.post(`/vehicles/${id}/invites`); setInviteUrl(r.data.join_url); } finally { setInviteBusy(false); } };
  const copyInvite = () => { navigator.clipboard.writeText(inviteUrl); setInviteCopied(true); setTimeout(() => setInviteCopied(false), 1600); };

  if (loading) return <div className="page"><div className="spinner" /></div>;
  if (!v) return <div className="page container-nk"><p>Vehicle not found.</p></div>;

  const ps = v.plan_status || "none";

  return (
    <div className="page" data-testid="vehicle-detail-page">
      <div className="container-nk">
        <Link to="/my-plans" className="nav-link" style={{ display: "inline-flex", marginBottom: 18 }}><ArrowLeft size={16} /> My plans</Link>
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          {/* Details panel */}
          <div className="glass card-pad" style={{ padding: 28 }}>
            <div style={{ display: "flex", gap: 14, alignItems: "center", marginBottom: 18 }}>
              <div className="brand-badge" style={{ width: 54, height: 54, borderRadius: 14, overflow: "hidden" }}>
                {v.photo_base64 ? <img src={v.photo_base64} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <Car size={24} />}
              </div>
              <div>
                <h1 style={{ fontSize: 28 }}>{formatPlate(v.number_plate)}</h1>
                <p className="muted" style={{ textTransform: "capitalize", fontSize: 14 }}>{v.vehicle_type}{v.make_model ? ` · ${v.make_model}` : ""}{v.color ? ` · ${v.color}` : ""}</p>
              </div>
            </div>

            {/* details rows */}
            <div className="glass" style={{ padding: 14, borderRadius: 14, marginBottom: 16, fontSize: 14 }} data-testid="vehicle-details">
              <Row label="Vehicle number" value={formatPlate(v.number_plate)} />
              <Row label="Type" value={v.vehicle_type} cap />
              {v.make_model && <Row label="Make & model" value={v.make_model} />}
              {v.color && <Row label="Color" value={v.color} cap />}
              <Row label="Speed limit" value={`${v.speed_limit_kmh} km/h`} />
            </div>

            <div className="glass" style={{ padding: 14, borderRadius: 14, marginBottom: 16 }} data-testid="vehicle-sound">
              <AlertSoundPicker value={v} onChange={saveSound} title={t("snd.vehicleTitle")} hint={t("snd.vehicleHint")} testid="vehicle-sound" />
            </div>

            {/* plan / order status */}
            {v.qr_ordered ? (
              <div className="glass" style={{ padding: 16, borderRadius: 14, marginBottom: 14 }} data-testid="vehicle-plan">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                  <div>
                    <div className="muted" style={{ fontSize: 12 }}>QR plan</div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 2 }}>
                      <span className={`pill ${PLAN_PILL[ps]}`}>
                        {ps === "active" ? `Active · ${v.plan_days_left} days left` : ps === "grace" ? "Expired (grace period)" : ps === "expired" ? "Expired" : "Order placed"}
                      </span>
                      {(ps === "expired" || ps === "grace") && <PayButton productType="vehicle" vehicleId={id} onDone={load} />}
                    </div>
                  </div>
                  {v.plan_expires_at && <div style={{ textAlign: "right" }}><div className="muted" style={{ fontSize: 12 }}>Valid till</div><b>{new Date(v.plan_expires_at).toLocaleDateString()}</b></div>}
                </div>
                {v.qr_order_id && (
                  <Link to={`/orders/${v.qr_order_id}`} className="btn btn-primary btn-sm btn-block" style={{ marginTop: 12 }} data-testid="track-order">
                    <Truck size={15} /> Track order {(ps === "expired" || ps === "grace") ? "& recharge" : "& delivery"}
                  </Link>
                )}
              </div>
            ) : (
              <Link to={`/buy-qr/${v.id}`} className="btn btn-primary btn-block" style={{ marginBottom: 14 }} data-testid="order-qr"><QrCode size={16} /> Order QR / Plan</Link>
            )}
            <QrStickerCard kind="vehicle" id={v.id} />

            {v.qr_paused && (
              <div className="glass" data-testid="qr-paused-note" style={{ padding: "10px 14px", borderRadius: 12, margin: "4px 0 10px", borderColor: "rgba(245,165,36,.5)", display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
                <PauseCircle size={16} style={{ color: "#f5a524", flexShrink: 0 }} />
                <span className="muted">This QR is <b style={{ color: "var(--text)" }}>paused</b> — scans show "temporarily unavailable" and raise no alerts.</span>
              </div>
            )}

            <button className={`btn btn-block ${v.lost_mode ? "btn-danger" : "btn-ghost"}`} onClick={toggleLost} data-testid="toggle-lost-mode">
              <ShieldAlert size={16} /> {v.lost_mode ? "Lost mode ON — turn off" : "Enable lost mode"}
            </button>
            {v.lost_mode && <LostHelp kind="vehicle" item={v} />}

            <button className={`btn btn-block ${v.qr_paused ? "btn-danger" : "btn-ghost"}`} onClick={togglePause} style={{ marginTop: 10 }} data-testid="toggle-qr-pause">
              {v.qr_paused ? <><PlayCircle size={16} /> QR paused — resume scanning</> : <><PauseCircle size={16} /> Pause this QR</>}
            </button>
            <VehicleExtras vehicleId={id} />
            <Link to={`/documents?vehicle=${id}`} className="btn btn-ghost btn-block" style={{ marginTop: 10 }} data-testid="vehicle-docs-link">Papers of this vehicle (insurance, PUC…)</Link>
            <Link to={`/track/${id}`} className="btn btn-ghost btn-block" style={{ marginTop: 10 }} data-testid="live-tracking-link"><Navigation size={16} /> Live tracking & speed</Link>
            <button className="btn btn-ghost btn-block" style={{ marginTop: 10 }} onClick={createInvite} disabled={inviteBusy} data-testid="invite-family-btn"><Users size={16} /> {inviteBusy ? "Generating…" : "Invite family"}</button>
            {inviteUrl && (() => {
              const inviteMsg = `Join my family on Nek Sathi to get safety alerts for my vehicle ${v.number_plate}: ${inviteUrl}`;
              return (
                <div className="glass" style={{ marginTop: 10, padding: 12 }} data-testid="invite-url-box">
                  <p className="muted" style={{ fontSize: 12, marginBottom: 6 }}>Share this link — relatives who accept see this vehicle's alerts:</p>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input className="input" readOnly value={inviteUrl} data-testid="invite-url" style={{ fontSize: 12 }} />
                    <button className="btn btn-primary btn-sm" onClick={copyInvite} data-testid="copy-invite-btn">{inviteCopied ? <Check size={14} /> : <Copy size={14} />}</button>
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <a className="btn btn-sm" href={`https://wa.me/?text=${encodeURIComponent(inviteMsg)}`} target="_blank" rel="noreferrer" data-testid="invite-whatsapp" style={{ flex: 1, background: "#25d366", color: "#05311a", fontWeight: 700, border: "none" }}><MessageCircle size={15} /> WhatsApp</a>
                    <a className="btn btn-ghost btn-sm" href={`sms:?body=${encodeURIComponent(inviteMsg)}`} data-testid="invite-sms" style={{ flex: 1 }}><MessageSquare size={15} /> SMS</a>
                  </div>
                </div>
              );
            })()}
          </div>

        </div>
      </div>
    </div>
  );
}

function Row({ label, value, cap }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "6px 0", borderBottom: "1px solid var(--panel-brd)" }}>
      <span className="muted" style={{ flex: "0 0 auto" }}>{label}</span>
      <b style={{ textTransform: cap ? "capitalize" : "none", textAlign: "right", minWidth: 0, overflowWrap: "anywhere" }}>{value}</b>
    </div>
  );
}
