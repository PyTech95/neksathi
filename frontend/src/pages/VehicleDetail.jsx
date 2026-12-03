import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import api from "@/lib/api";
import LostHelp from "@/components/LostHelp";
import VehicleExtras from "@/components/VehicleExtras";
import { formatPlate } from "@/lib/vehicleData";
import QrStickerCard from "@/components/QrStickerCard";
import { ArrowLeft, Camera, Check, Copy, ShieldAlert, Navigation, Trash2, Users, Truck, QrCode, PauseCircle, PlayCircle, MessageCircle, MessageSquare } from "lucide-react";

import PayButton from "@/components/PayButton";
import AlertSoundPicker from "@/components/AlertSoundPicker";
import { useT } from "@/lib/i18n";
import { OwnedArt } from "@/components/ItemArt";
import Fold, { FoldLink } from "@/components/Fold";
import { paintOf } from "@/lib/vehicleLook";
import { fileToDataURL } from "@/lib/cardMedia";

const PLAN_PILL = { active: "pill-ok", grace: "pill-warn", expired: "pill-danger", none: "pill-muted" };

export default function VehicleDetail() {
  const { id } = useParams();
  const [v, setV] = useState(null);
  const [loading, setLoading] = useState(true);
  const [inviteUrl, setInviteUrl] = useState("");
  const [inviteCopied, setInviteCopied] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const { t } = useT();
  // The owner's own photo of the vehicle: made small on the phone, then saved straight away.
  const fileRef = useRef(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoErr, setPhotoErr] = useState("");
  const savePhoto = async (photo) => {
    setPhotoBusy(true); setPhotoErr("");
    try { const r = await api.put(`/vehicles/${id}/photo`, { photo_base64: photo }); setV(r.data); }
    catch (e) { setPhotoErr(t("vh.photoFail")); }
    finally { setPhotoBusy(false); }
  };
  const pickPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    let photo = "";
    try { photo = await fileToDataURL(file, { maxDim: 480, quality: 0.8 }); }
    catch (e2) { setPhotoErr(t("vh.photoFail")); return; }
    await savePhoto(photo);
  };
  const choosePhoto = () => fileRef.current?.click();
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
        <div className="vh-wrap">
          {/* the vehicle: its picture, number plate and what it is */}
          <header className="vh-hero" data-testid="vehicle-hero">
            <h1 className="vh-plate" data-testid="vehicle-plate"><span className="vh-ind" aria-hidden="true">IND</span><b>{formatPlate(v.number_plate)}</b></h1>
            <div className="vh-top">
              <div className="vh-chips" data-testid="vehicle-chips">
                <span style={{ textTransform: "capitalize" }}>{t(`vtype.${v.vehicle_type}`) === `vtype.${v.vehicle_type}` ? v.vehicle_type : t(`vtype.${v.vehicle_type}`)}</span>
                {v.make_model && <span>{v.make_model}</span>}
                {v.color && <span style={{ textTransform: "capitalize" }}>{paintOf(v.color) && <i style={{ background: paintOf(v.color) }} />}{v.color}</span>}
                <span>{v.speed_limit_kmh} km/h</span>
              </div>
              <span className="vh-art">
                {v.photo_base64
                  ? <img className="vh-photo" src={v.photo_base64} alt={t("vh.photoAlt", { plate: formatPlate(v.number_plate) })} data-testid="vehicle-photo" />
                  : <OwnedArt item={v} size={84} />}
                <button type="button" className="vh-cam" onClick={choosePhoto} disabled={photoBusy} aria-label={t(v.photo_base64 ? "vh.photoChange" : "vh.photoAdd")} data-testid="vehicle-photo-quick"><Camera size={16} /></button>
              </span>
            </div>
          </header>
          <input ref={fileRef} type="file" accept="image/*" onChange={pickPhoto} style={{ display: "none" }} data-testid="vehicle-photo-input" />
          {photoErr && <p role="alert" style={{ color: "var(--danger)", fontSize: 13, fontWeight: 700, margin: "10px 2px 0" }} data-testid="vehicle-photo-error">{photoErr}</p>}

          {/* plan / order status */}
          {v.qr_ordered ? (
            <div className="glass" style={{ padding: 16, borderRadius: 18, marginTop: 14 }} data-testid="vehicle-plan">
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
            <Link to={`/buy-qr/${v.id}`} className="btn btn-primary btn-block" style={{ marginTop: 14 }} data-testid="order-qr"><QrCode size={16} /> Order QR / Plan</Link>
          )}

          {/* the two switches, side by side */}
          <div className="vh-two">
            <button type="button" className={`vh-act${v.lost_mode ? " on" : ""}`} onClick={toggleLost} aria-pressed={!!v.lost_mode} data-testid="toggle-lost-mode">
              <ShieldAlert size={24} />
              <b>{v.lost_mode ? "Lost mode ON — turn off" : "Enable lost mode"}</b>
              <small>{v.lost_mode ? "Scans show it as lost" : "If it is lost or stolen"}</small>
            </button>
            <button type="button" className={`vh-act${v.qr_paused ? " on" : ""}`} onClick={togglePause} aria-pressed={!!v.qr_paused} data-testid="toggle-qr-pause">
              {v.qr_paused ? <PlayCircle size={24} /> : <PauseCircle size={24} />}
              <b>{v.qr_paused ? "QR paused — resume scanning" : "Pause this QR"}</b>
              <small>{v.qr_paused ? "Scans raise no alerts now" : "Stop scans for a while"}</small>
            </button>
          </div>
          {v.qr_paused && (
            <div className="glass" data-testid="qr-paused-note" style={{ padding: "10px 14px", borderRadius: 12, marginTop: 10, borderColor: "rgba(245,165,36,.5)", display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
              <PauseCircle size={16} style={{ color: "#f5a524", flexShrink: 0 }} />
              <span className="muted">This QR is <b style={{ color: "var(--text)" }}>paused</b> — scans show "temporarily unavailable" and raise no alerts.</span>
            </div>
          )}
          {v.lost_mode && <LostHelp kind="vehicle" item={v} />}

          {/* everything else: one row each, opens on a tap */}
          <Fold id="vh-qr" art="sticker" title="Your QR code" sub="Show, save or print it">
            <QrStickerCard kind="vehicle" id={v.id} />
          </Fold>
          <Fold id="vh-details" art="docs" title="Vehicle details" sub={[v.make_model, v.color, `${v.speed_limit_kmh} km/h limit`].filter(Boolean).join(" · ")}>
            <div className="glass" style={{ padding: 14, borderRadius: 14, marginBottom: 10, display: "flex", gap: 12, alignItems: "center" }} data-testid="vehicle-photo-box">
              <span style={{ flex: "0 0 auto" }}><OwnedArt item={v} size={64} /></span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <b style={{ fontSize: 14.5 }}>{t("vh.photoTitle")}</b>
                <p className="muted" style={{ fontSize: 12.5, margin: "3px 0 9px", lineHeight: 1.4 }}>{t("vh.photoHint")}</p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button type="button" className="btn btn-primary btn-sm" onClick={choosePhoto} disabled={photoBusy} data-testid="vehicle-photo-btn"><Camera size={14} /> {photoBusy ? t("vh.photoSaving") : t(v.photo_base64 ? "vh.photoChange" : "vh.photoAdd")}</button>
                  {v.photo_base64 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => savePhoto("")} disabled={photoBusy} data-testid="vehicle-photo-remove"><Trash2 size={13} /> {t("vh.photoRemove")}</button>}
                </div>
              </div>
            </div>
            <div className="glass" style={{ padding: 14, borderRadius: 14, fontSize: 14 }} data-testid="vehicle-details">
              <Row label="Vehicle number" value={formatPlate(v.number_plate)} />
              <Row label="Type" value={v.vehicle_type} cap />
              {v.make_model && <Row label="Make & model" value={v.make_model} />}
              {v.color && <Row label="Color" value={v.color} cap />}
              <Row label="Speed limit" value={`${v.speed_limit_kmh} km/h`} />
            </div>
          </Fold>
          <Fold id="vh-sound" art="bell" title={t("snd.vehicleTitle")} sub="The sound you hear when someone scans it">
            <div className="glass" style={{ padding: 14, borderRadius: 14 }} data-testid="vehicle-sound">
              <AlertSoundPicker value={v} onChange={saveSound} title={t("snd.vehicleTitle")} hint={t("snd.vehicleHint")} testid="vehicle-sound" />
            </div>
          </Fold>
          <VehicleExtras vehicleId={id} />
          <FoldLink to={`/documents?vehicle=${id}`} art="receipt" title="Papers of this vehicle" sub="Insurance, PUC, RC and reminders" testid="vehicle-docs-link" />
          <FoldLink to={`/track/${id}`} art="svc_road" title="Live tracking & speed" sub="Start a drive and watch the speed" testid="live-tracking-link" />
          <Fold id="vh-invite" art="svc_family" title="Invite family" sub="Relatives who accept see this vehicle's alerts">
            <button className="btn btn-primary btn-block" onClick={createInvite} disabled={inviteBusy} data-testid="invite-family-btn"><Users size={16} /> {inviteBusy ? "Generating…" : "Make an invite link"}</button>
            {inviteUrl && (() => {
              const inviteMsg = `Join my family on Nek Sathi to get safety alerts for my vehicle ${v.number_plate}: ${inviteUrl}`;
              return (
                <div className="glass" style={{ padding: 12 }} data-testid="invite-url-box">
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
          </Fold>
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
