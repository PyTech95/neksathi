import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import api from "@/lib/api";
import { saveFile } from "@/lib/files";
import { rupee } from "@/lib/pay";
import { useAuth } from "@/context/AuthContext";
import { isSuper } from "@/lib/adminPerms";
import PaymentGatewaySettings from "@/components/PaymentGatewaySettings";
import AdminModal from "@/components/AdminModal";
import CourierPartnerSettings from "@/components/CourierPartnerSettings";
import OrderCourier from "@/components/OrderCourier";
import CsvButton from "@/components/CsvButton";
import StickerSlots from "@/components/StickerSlots";
import { stickerSlots, slotsReady, slotSerials } from "@/lib/stickerSlots";
import { Truck, RefreshCw, Download, Printer, QrCode, Car, Tag as TagIcon, MapPin, FileText, Copy, Clock, Package } from "lucide-react";

// Couriers used most often in India (the admin can also type any other name).
const COURIERS = ["India Post", "DTDC", "Delhivery", "Blue Dart", "Ekart", "Xpressbees", "Shiprocket", "Professional Couriers"];

const FLOW = ["generating", "printed", "shipped", "out_for_delivery", "delivered"];
const LABEL = { pending_payment: "Payment pending", paid: "Paid", generating: "New order", printed: "Stickers ready", shipped: "Shipped", out_for_delivery: "Out for delivery", delivered: "Delivered" };
const PILL = { pending_payment: "pill-warn", delivered: "pill-ok", paid: "pill-ok" };

function nextStatus(s) {
  const i = FLOW.indexOf(s);
  if (s === "paid") return "printed"; // generating is auto on paid
  if (i >= 0 && i < FLOW.length - 1) return FLOW[i + 1];
  return null;
}

export default function AdminOrders() {
  const { user } = useAuth();
  const superAdmin = isSuper(user);   // payment keys are Super Admin only
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [statusF, setStatusF] = useState(() => new URLSearchParams(window.location.search).get("status") || "");
  const [q, setQ] = useState(() => new URLSearchParams(window.location.search).get("q") || "");   // the search box links here
  const [skip, setSkip] = useState(0);
  const [showPg, setShowPg] = useState(false);     // payment keys stay folded so the orders are on top
  const [courier, setCourier] = useState(null);   // {provider, ready, auto_book}: is a courier partner connected?
  const LIMIT = 50;

  const load = useCallback(async () => {
    const p = new URLSearchParams();
    if (statusF) p.set("status", statusF);
    if (q) p.set("q", q);
    p.set("skip", skip); p.set("limit", LIMIT);
    const r = await api.get(`/admin/orders?${p.toString()}`);
    setItems(r.data.items); setTotal(r.data.total); setCourier(r.data.courier || null);
  }, [statusF, q, skip]);

  useEffect(() => { load(); }, [load]);

  // Record that the money was sent back (the refund itself is done in the payment gateway).
  const markRefunded = async (o) => {
    if (!window.confirm("Mark this order as refunded? Any referral reward paid for it is taken back and wallet balance used is returned. Send the refund from the payment gateway yourself.")) return;
    try { await api.post(`/admin/orders/${o.id}/refund`); load(); }
    catch (e) { window.alert(e?.response?.data?.detail || "Could not mark as refunded"); }
  };
  // Courier name and tracking number of the parcel (the customer sees them).
  const [track, setTrack] = useState(null);     // {o, courier, tracking_no, tracking_url, err, busy, thenShip}
  const openTrack = (o, thenShip = false) => setTrack({ o, courier: o.courier || "", tracking_no: o.tracking_no || "", tracking_url: o.tracking_url || "", err: "", busy: false, thenShip });
  const saveTrack = async (e) => {
    e.preventDefault();
    setTrack((t) => ({ ...t, busy: true, err: "" }));
    try {
      await api.patch(`/admin/orders/${track.o.id}/tracking`, { courier: track.courier, tracking_no: track.tracking_no, tracking_url: track.tracking_url.trim() || null });
      if (track.thenShip) await api.post(`/admin/orders/${track.o.id}/advance`, { status: "shipped" });
      setTrack(null); load();
    } catch (e2) { setTrack((t) => ({ ...t, busy: false, err: e2?.response?.data?.detail || "Could not save" })); }
  };
  const advance = async (o, status) => {
    // Sending the parcel: ask for the courier details first (they can be skipped).
    if (status === "shipped" && !o.tracking_no) { openTrack(o, true); return; }
    const r = await api.post(`/admin/orders/${o.id}/advance`, { status });
    if (status === "printed" && courier?.ready && courier?.auto_book && !r.data?.courier_booked) window.alert("Marked as printed, but the courier could not be booked by itself. Use “Book courier pickup” on this order.");
    load();
  };
  // Stickers from company stock for this order: the admin scans them (two for a
  // vehicle: front and back), they are active for that vehicle at once, and
  // nothing is printed for the order.
  const [pkt, setPkt] = useState(null);           // {o, items, err, busy}
  const pktSlots = pkt ? stickerSlots(pkt.o.product_type === "tag" ? "tag" : "vehicle", pkt.o.vehicle_type) : [];
  const checkStock = useCallback(async (value) => {
    const r = (await api.get(`/admin/qr/packet?value=${encodeURIComponent(value)}`)).data;
    if (!r.ok) return { ok: false, text: r.message };
    const p = r.packet; const free = p.status === "unclaimed" && !/^Void/.test(p.status_text || "") && !p.waiting;
    return { ok: free, serial: p.serial_no, count: p.sticker_count,
      text: free ? "In company stock. Ready." : `This sticker is not free: ${p.distributor && p.status === "sold" ? `it is with ${p.distributor}` : (p.status_text || "").toLowerCase()}. Use one from company stock.` };
  }, []);
  const sendPacket = async () => {
    if (!pkt || !slotsReady(pktSlots, pkt.items)) return;
    setPkt((x) => ({ ...x, busy: true, err: "" }));
    try {
      const r = await api.post(`/admin/orders/${pkt.o.id}/packet`, { values: slotSerials(pkt.items) });
      setPkt(null); load();
      if (courier?.ready && courier?.auto_book && !r.data?.courier_booked) window.alert("Stickers added, but the courier could not be booked by itself. Use “Book courier pickup” on this order.");
    } catch (e) { setPkt((x) => (x ? { ...x, busy: false, err: e?.response?.data?.detail || "Could not use these stickers" } : x)); }
  };
  const removePacket = async (o) => {
    if (!window.confirm(`Take the stock stickers off this order? They go back to company stock and the order goes back to “to send”.`)) return;
    try { await api.delete(`/admin/orders/${o.id}/packet`); load(); }
    catch (e) { window.alert(e?.response?.data?.detail || "Could not take the stickers off"); }
  };
  const shipWithoutTracking = async () => {
    const o = track.o; setTrack(null);
    await api.post(`/admin/orders/${o.id}/advance`, { status: "shipped" });
    load();
  };

  // QR sticker — available from "printed" onward, re-downloadable any number
  // of times (never one-time). Fetched with the admin token as a blob.
  const stickerBlob = async (o) => {
    const r = await api.get(`/admin/orders/${o.id}/sticker.png`, { responseType: "blob" });
    return URL.createObjectURL(r.data);
  };
  const downloadSticker = async (o) => {
    try {
      const r = await api.get(`/admin/orders/${o.id}/sticker.png`, { responseType: "blob" });
      await saveFile(r.data, `neksathi-${(o.number_plate || o.id)}.png`, { mime: "image/png" });
    } catch (e) { alert(e?.response?.data?.detail || e?.message || "Could not download sticker"); }
  };
  const printSticker = async (o) => {
    try {
      const url = await stickerBlob(o);
      const w = window.open("", "_blank", "width=720,height=980");
      if (!w) { alert("Please allow pop-ups to print."); return; }
      w.document.write(`<!doctype html><html><head><title>Nek Sathi QR — ${o.number_plate || ""}</title>
<style>@page{margin:8mm}body{margin:0;display:grid;place-items:center;background:#fff}img{max-width:100%;height:auto}</style></head>
<body><img src="${url}" onload="setTimeout(function(){window.focus();window.print();},250)"/></body></html>`);
      w.document.close();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { alert(e?.response?.data?.detail || "Could not open sticker"); }
  };
  // Download the same sticker as a print-ready PDF.
  const downloadStickerPdf = async (o) => {
    try {
      const r = await api.get(`/admin/orders/${o.id}/sticker.pdf`, { responseType: "blob" });
      await saveFile(r.data, `neksathi-${(o.number_plate || o.id)}.pdf`, { mime: "application/pdf" });
    } catch (e) { alert(e?.response?.data?.detail || e?.message || "Could not download PDF"); }
  };

  // Print a clean shipping/address label for the order (what to print on the parcel)
  const esc = (s) => String(s ?? "").replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]));
  const copyAddr = async (o) => {
    const a = o.address || {};
    const text = [
      a.name || o.user?.name, a.phone || o.user?.phone,
      a.line1, a.line2, `${a.city || ""} - ${a.pincode || ""}`,
      a.landmark ? `Landmark: ${a.landmark}` : "",
    ].filter(Boolean).join("\n");
    try { await navigator.clipboard.writeText(text); alert("Address copied — paste it for your delivery partner."); }
    catch { window.prompt("Copy address:", text.replace(/\n/g, ", ")); }
  };
  const printLabel = (o) => {
    const a = o.address || {};
    const w = window.open("", "_blank", "width=620,height=440");
    if (!w) { alert("Please allow pop-ups to print."); return; }
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Ship to — ${esc(o.number_plate)}</title>
<style>@page{margin:10mm}*{box-sizing:border-box;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif}
body{margin:0;color:#111;padding:14px}.lbl{border:2px solid #111;border-radius:12px;padding:20px;max-width:470px}
.h{font-size:11px;letter-spacing:1.5px;color:#e92546;font-weight:800;text-transform:uppercase;margin-bottom:8px}
.nm{font-size:21px;font-weight:800}.ad{font-size:15px;line-height:1.55;margin-top:6px}
.ph{margin-top:10px;font-weight:700;font-size:15px}
.meta{margin-top:14px;font-size:12px;color:#666;border-top:1px dashed #bbb;padding-top:8px}</style></head>
<body><div class="lbl"><div class="h">Nek Sathi · Ship to</div>
<div class="nm">${esc(a.name || o.user?.name)}</div>
<div class="ad">${esc(a.line1)}${a.line2 ? ", " + esc(a.line2) : ""}<br/>${esc(a.city)} - ${esc(a.pincode)}${a.landmark ? "<br/>Landmark: " + esc(a.landmark) : ""}</div>
<div class="ph">📞 ${esc(a.phone || o.user?.phone)}</div>
<div class="meta">${o.product_type === "tag" ? "Tag" : "Vehicle"}: ${esc(o.number_plate)} · ${esc(o.plan_name)}</div>
</div><script>window.onload=function(){setTimeout(function(){window.print();},250);}</script></body></html>`);
    w.document.close();
  };

  return (
    <div className="page" data-testid="admin-orders-page">
      <div className="container-nk">
        <h1 style={{ fontSize: 32, marginBottom: 6 }}><Truck size={26} style={{ verticalAlign: "-4px" }} /> QR <span className="neon">orders</span></h1>
        <p className="muted" style={{ marginBottom: 20 }}>Vehicle and tag orders from the website and the app. For a new order, tap <b>Activate stock stickers</b> and scan stickers from company stock (two for a vehicle): they are active for that customer at once. Then book the courier and follow the parcel.</p>

        {/* Payment gateway keys and the active gateway (Super Admin only) */}
        {superAdmin && (showPg ? <PaymentGatewaySettings /> : (
          <div className="glass card-pad" style={{ padding: 18, marginBottom: 16, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }} data-testid="pg-collapsed">
            <b style={{ fontSize: 16 }}>Payment gateway</b>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowPg(true)} data-testid="pg-open">Keys and active gateway</button>
          </div>
        ))}
        {superAdmin && <CourierPartnerSettings />}

        {/* filters */}
        <div style={{ display: "flex", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
          <select className="input" style={{ maxWidth: 190 }} value={statusF} onChange={(e) => { setSkip(0); setStatusF(e.target.value); }} data-testid="order-status-filter">
            <option value="">All statuses</option>
            <option value="to_print">To print (new orders)</option>
            <option value="attention">Parcel needs attention</option>
            {Object.keys(LABEL).map((k) => <option key={k} value={k}>{LABEL[k]}</option>)}
          </select>
          <input className="input" style={{ maxWidth: 250 }} placeholder="Plate, tracking number or name" value={q} onChange={(e) => { setSkip(0); setQ(e.target.value); }} data-testid="order-search" />
          <span className="muted" style={{ alignSelf: "center", fontSize: 13 }}>{total} orders</span>
          <span style={{ marginLeft: "auto" }}><CsvButton url="/admin/orders/export.csv" filename="neksathi-qr-orders.csv" testid="orders-csv" /></span>
        </div>

        <div className="glass card-pad" style={{ padding: 18 }}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead><tr style={{ textAlign: "left", color: "var(--muted)" }}><th style={th}>Item</th><th style={th}>Customer</th><th style={th}>Plan</th><th style={th}>Amount</th><th style={th}>Status</th><th style={th}>QR sticker</th><th style={th}>Action</th></tr></thead>
              <tbody>
                {items.length === 0 && <tr><td style={td} colSpan={7} className="muted">No orders.</td></tr>}
                {items.map((o) => {
                  const ns = o.paid ? nextStatus(o.status === "generating" ? "generating" : o.status) : null;
                  const isTag = o.product_type === "tag";
                  return (
                    <tr key={o.id} style={{ borderTop: "1px solid rgba(179,18,47,.12)" }} data-testid={`admin-order-${o.id}`}>
                      <td style={td}>
                        <b>{o.number_plate}</b>
                        <div className="muted" style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 4, marginTop: 2 }}>
                          {isTag ? <TagIcon size={11} /> : <Car size={11} />}{isTag ? (o.tag_type || "tag") : "vehicle"}
                        </div>
                        {o.created_at && (
                          <div className="muted" style={{ fontSize: 10.5, display: "flex", alignItems: "center", gap: 4, marginTop: 3 }} data-testid={`order-datetime-${o.id}`}>
                            <Clock size={10} />{new Date(o.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true })}
                          </div>
                        )}
                      </td>
                      <td style={td} className="muted">
                        {o.user_id ? <Link to={`/admin/users/${o.user_id}`} style={{ color: "var(--text)", fontWeight: 700, textDecoration: "underline", textDecorationColor: "rgba(233,37,70,.45)", textUnderlineOffset: 3 }} data-testid={`order-customer-${o.id}`}>{o.user?.name}</Link> : <b style={{ color: "var(--text)" }}>{o.user?.name}</b>}<br />
                        <span style={{ fontSize: 12 }}>{o.user?.phone}</span>
                        {o.address && (
                          <div style={{ marginTop: 6, fontSize: 12, lineHeight: 1.45, background: "rgba(255,255,255,.04)", border: "1px solid var(--panel-brd)", borderRadius: 8, padding: "7px 9px", maxWidth: 230 }} data-testid={`order-address-${o.id}`}>
                            <span style={{ color: "#ff8fa3", fontWeight: 700, fontSize: 10, letterSpacing: ".04em", display: "inline-flex", alignItems: "center", gap: 4 }}><MapPin size={10} /> SHIP TO</span><br />
                            <b style={{ color: "var(--text)" }}>{o.address.name}</b> · {o.address.phone}<br />
                            {o.address.line1}{o.address.line2 ? `, ${o.address.line2}` : ""}<br />
                            {o.address.city} - {o.address.pincode}{o.address.landmark ? ` (${o.address.landmark})` : ""}
                            <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                              <button className="btn btn-ghost btn-sm" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => copyAddr(o)} data-testid={`copy-addr-${o.id}`}><Copy size={12} /> Copy</button>
                              <button className="btn btn-ghost btn-sm" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => printLabel(o)} data-testid={`print-label-${o.id}`}><FileText size={12} /> Print label</button>
                            </div>
                          </div>
                        )}
                      </td>
                      <td style={td} className="muted">{o.plan_name}{!o.packet_serial && (() => { const need = stickerSlots(o.product_type === "tag" ? "tag" : "vehicle", o.vehicle_type).filter((x) => x.required).length; return <span className="chip" style={{ marginLeft: 6, color: "#e92546" }} data-testid={`order-copies-${o.id}`}>Needs {need} stock {need === 1 ? "sticker" : "stickers"}</span>; })()}</td>
                      <td style={td}>{rupee(o.amount_paise)}{o.paid && o.provider && !["dry", "free"].includes(o.provider) && <div className="muted" style={{ fontSize: 11.5, textTransform: "capitalize" }} data-testid={`gateway-${o.id}`}>{o.provider}</div>}</td>
                      <td style={td}><span className={`pill ${PILL[o.status] || "pill-info"}`}>{LABEL[o.status] || o.status}</span>
                        <OrderCourier order={o} courier={courier} onChange={load} onManual={() => openTrack(o)} />
                      </td>
                      <td style={td}>
                        {o.packet_serial && (
                          <div style={{ fontSize: 12.5, marginBottom: 6 }} data-testid={`order-packet-${o.id}`}>
                            <span className="muted">{(o.packet_serials || []).length > 1 ? `${o.packet_serials.length} stock stickers, activated` : "Stock sticker, activated"}</span><br />
                            {(o.packet_serials || [o.packet_serial]).map((x) => <Link key={x} to={`/admin/qr?q=${encodeURIComponent(x)}`} style={{ display: "block", color: "var(--text)", fontWeight: 700, textDecoration: "underline", textDecorationColor: "rgba(233,37,70,.45)", textUnderlineOffset: 3 }}>{x}</Link>)}
                            {o.status === "printed" && <button type="button" className="btn btn-ghost btn-sm" style={{ padding: "3px 8px", fontSize: 11, marginTop: 4 }} onClick={() => removePacket(o)} data-testid={`packet-remove-${o.id}`}>Take off</button>}
                          </div>
                        )}
                        {o.sticker_ready ? (
                          <div style={{ display: "flex", flexDirection: "column", gap: 6 }} data-testid={`sticker-${o.id}`}>
                            
                            <div style={{ display: "flex", gap: 6 }}>
                              <button className="btn btn-primary btn-sm" style={{ padding: "6px 10px" }} onClick={() => downloadSticker(o)} data-testid={`dl-sticker-${o.id}`}><Download size={13} /> PNG</button>
                              <button className="btn btn-ghost btn-sm" style={{ padding: "6px 10px" }} onClick={() => downloadStickerPdf(o)} data-testid={`pdf-sticker-${o.id}`}><FileText size={13} /> PDF</button>
                              <button className="btn btn-ghost btn-sm" style={{ padding: "6px 10px" }} onClick={() => printSticker(o)} data-testid={`print-sticker-${o.id}`}><Printer size={13} /> Print</button>
                            </div>
                          </div>
                        ) : o.paid && !o.refunded && ["paid", "generating"].includes(o.status) ? (
                          <div>
                            <button type="button" className="btn btn-ghost btn-sm" style={{ padding: "6px 10px" }} onClick={() => setPkt({ o, items: [], err: "", busy: false })} data-testid={`use-packet-${o.id}`}><Package size={13} /> Activate stock stickers</button>
                            <div className="muted" style={{ fontSize: 11.5, marginTop: 5 }}>Scan stickers from company stock for this order, then send the parcel.</div>
                          </div>
                        ) : (
                          <span className="muted" style={{ fontSize: 12 }}>available once printed</span>
                        )}
                      </td>
                      <td style={td}>
                        {!o.paid && <span className="muted" style={{ fontSize: 12 }}>unpaid</span>}
                        {o.paid && o.status !== "delivered" && ns && o.shipment && <span className="muted" style={{ fontSize: 11.5, display: "block", marginBottom: 6 }}>Moves by itself with the courier</span>}
                        {o.paid && o.status !== "delivered" && ns && (
                          <button className={`btn btn-sm ${courier?.ready && ns === "shipped" && !o.tracking_no ? "btn-ghost" : "btn-primary"}`} onClick={() => advance(o, ns)} data-testid={`advance-${o.id}`}>→ {LABEL[ns]}</button>
                        )}
                        {o.status === "delivered" && <span className="pill pill-ok">Done</span>}
                        {o.refunded
                          ? <span className="pill pill-danger" data-testid={`refunded-${o.id}`}>Refunded</span>
                          : o.paid && <button className="btn btn-ghost btn-sm" onClick={() => markRefunded(o)} data-testid={`refund-${o.id}`}>Mark refunded</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 14 }}>
            <button className="btn btn-ghost btn-sm" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - LIMIT))}>Prev</button>
            <button className="btn btn-ghost btn-sm" onClick={load}><RefreshCw size={13} /> Refresh</button>
            <button className="btn btn-ghost btn-sm" disabled={skip + LIMIT >= total} onClick={() => setSkip(skip + LIMIT)}>Next</button>
          </div>
        </div>
      </div>

      {pkt && (
        <AdminModal title="Activate stock stickers" sub={`${pkt.o.number_plate || ""} · ${pkt.o.user?.name || ""}. Nothing is printed for this order.`} onClose={() => !pkt.busy && setPkt(null)} testid="packet-modal" width={460}>
          <form onSubmit={(e) => { e.preventDefault(); sendPacket(); }}>
            <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>Take {pkt.o.product_type === "tag" ? "a sticker" : "two stickers"} from company stock and scan {pkt.o.product_type === "tag" ? "it" : "them"}. They are activated for this {pkt.o.product_type === "tag" ? "tag" : "vehicle"} at once.</p>
            <StickerSlots slots={pktSlots} items={pkt.items} onChange={(items) => setPkt((x) => (x ? { ...x, items, err: "" } : x))} check={checkStock} allowType testid="order-sticker" />
            {pkt.err && <p style={{ color: "var(--danger)", fontSize: 13, marginTop: 10 }} role="alert" data-testid="packet-error">{pkt.err}</p>}
            <button className="btn btn-primary btn-block" style={{ marginTop: 12 }} disabled={pkt.busy || !slotsReady(pktSlots, pkt.items)} data-testid="packet-save">{pkt.busy ? "Saving…" : "Activate for this order"}</button>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>The order moves on and the customer sees the QR as active. Put these stickers in the parcel{pkt.o.address?.name ? ` for ${pkt.o.address.name}` : ""}.</p>
          </form>
        </AdminModal>
      )}

      {track && (
        <AdminModal title={track.thenShip ? "Parcel sent — courier details" : "Courier details"} sub={`${track.o.number_plate || ""} · ${track.o.user?.name || ""}. The customer sees these on the order page.`} onClose={() => setTrack(null)} testid="track-modal" width={440}>
          <form onSubmit={saveTrack}>
            <div className="field"><label>Courier</label>
              <input className="input" list="nk-couriers" value={track.courier} onChange={(e) => setTrack({ ...track, courier: e.target.value })} required minLength={2} maxLength={60} placeholder="India Post" data-testid="track-courier" />
              <datalist id="nk-couriers">{COURIERS.map((c) => <option key={c} value={c} />)}</datalist></div>
            <div className="field"><label>Tracking number (AWB / consignment number)</label><input className="input" value={track.tracking_no} onChange={(e) => setTrack({ ...track, tracking_no: e.target.value })} required minLength={3} maxLength={60} data-testid="track-number" /></div>
            <div className="field"><label>Tracking link (optional)</label><input className="input" type="url" value={track.tracking_url} onChange={(e) => setTrack({ ...track, tracking_url: e.target.value })} placeholder="https://…" maxLength={300} data-testid="track-url" /></div>
            {track.err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="track-error">{track.err}</p>}
            <button className="btn btn-primary btn-block" disabled={track.busy} data-testid="track-save">{track.busy ? "Saving…" : track.thenShip ? "Save and mark as shipped" : "Save"}</button>
            {track.thenShip && <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} onClick={shipWithoutTracking} data-testid="track-skip">Mark as shipped without courier details</button>}
            <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>The customer gets one message with the courier and tracking number.</p>
          </form>
        </AdminModal>
      )}
    </div>
  );
}
const th = { padding: "8px 10px", fontWeight: 600, fontSize: 12, textTransform: "uppercase", letterSpacing: ".04em" };
const td = { padding: "12px 10px" };
