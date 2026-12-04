// Admin → QR stickers: stickers, boxes and print jobs.
// Every STICKER has its own QR and nothing readable is printed on it. A vehicle
// takes two of them (front and back; a bike may add the helmet), scanned when it
// is activated. A BOX is a set of stickers with a label: scanning the label gives
// the box to a distributor, and only that distributor can activate its stickers.
// A customer who scans stickers themselves waits for a yes ("Pending approval"):
// stickers bought straight from Nek Sathi are answered here by the admin, stickers
// from a distributor's box by that distributor (the admin sees them and can answer
// for them). One lookup shows the whole life of a sticker.
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Boxes, Package, Printer, ScanLine, Search, Send, Store, Undo2, Ban, CheckCircle2, Loader2, Plus, Download, History, AlertTriangle, ChevronRight } from "lucide-react";
import api from "@/lib/api";
import { saveFile } from "@/lib/files";
import { openJobFile } from "@/lib/printSheet";
import AdminModal from "@/components/AdminModal";
import QrSerialScanner from "@/components/QrSerialScanner";

import { builtinKindRows, kindRows, PRODUCT_NAME, ADD_KIND } from "@/lib/stickerKinds";

// Stickers one item takes when it is activated (a bike's third, for the helmet, is optional).
const perItem = (type) => (type === "vehicle" ? 2 : 1);
const many = (n, word) => `${Number(n || 0).toLocaleString("en-IN")} ${Number(n) === 1 ? word : word === "box" ? "boxes" : `${word}s`}`;
// An older job could print one QR on several stickers ("packets"); new jobs never do.
const jobSize = (j) => (Number(j.sticker_count) > 1 ? `${j.packets} packets × ${j.sticker_count} stickers` : many(j.packets, "sticker"));
const JOB_STATUS = { created: ["Made, not sent yet", "pill-muted"], sent: ["At the press", "pill-info"], received: ["In stock", "pill-ok"] };
const BOX_PILL = { printing: "pill-info", in_stock: "pill-muted", with_distributor: "pill-ok", blocked: "pill-danger" };
const PACKET_COLOR = { printing: "#a855f7", unclaimed: "#e92546", sold: "#f5a524", assigned: "#10b981", blocked: "#ff3b5c" };
const EVENT_TEXT = { made: "Made", received: "Received from the press", given: "Given to", taken_back: "Taken back", blocked: "Blocked", unblocked: "Unblocked" };
const when = (d) => (d ? new Date(d).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const what = (t, s) => [s, { vehicle: "Vehicle QR", tag: "Tag QR", card: "Digital card" }[t] || "Safety QR"].filter(Boolean).join(" · ");
const errText = (e, fallback) => { const d = e?.response?.data?.detail; return typeof d === "string" ? d : fallback; };
const rs = (paise) => `₹${(Number(paise || 0) / 100).toLocaleString("en-IN")}`;
const th = { padding: "8px 10px", fontWeight: 600, fontSize: 12, textTransform: "uppercase", letterSpacing: ".04em" };
const td = { padding: "10px" };
const EMPTY = { product_type: "vehicle", product_subtype: "Car", packets: 200, box_size: 100, label: "" };

export default function PacketDesk({ vendors = [], onChange }) {
  const [params] = useSearchParams();
  const [tab, setTab] = useState("jobs");
  const [jobs, setJobs] = useState(null);
  const [form, setForm] = useState(null);                 // the "New print job" box
  const [busy, setBusy] = useState("");
  // Kinds to choose from (Car, Keys, Wallet ...): the built-in ones and those an admin added with "+".
  const [kinds, setKinds] = useState(builtinKindRows);
  const [kindNew, setKindNew] = useState(null);           // null: the "add a kind" line is closed
  const [kindErr, setKindErr] = useState("");
  const [note, setNote] = useState(null);                 // {ok, text}
  const [files, setFiles] = useState(null);               // {job, boxes}: files for the press
  const [boxes, setBoxes] = useState({ items: [], total: 0, summary: {} });
  const [boxF, setBoxF] = useState({ status: "", q: "", job_id: "", vendor_id: "" });
  const [boxNo, setBoxNo] = useState("");
  const [box, setBox] = useState(null);                   // {box, packets}: the open box
  const [scan, setScan] = useState("");                   // "" | "box" | "packet" | "check"
  const [find, setFind] = useState("");
  const [found, setFound] = useState(null);
  const [asks, setAsks] = useState({ items: [], pending: 0, pending_direct: 0, pending_distributor: 0, by_distributor: [] });   // customers waiting for a yes or a no
  const [askF, setAskF] = useState("pending");
  const [accept, setAccept] = useState(null);             // {r, paid}: accepting a request for stickers straight from Nek Sathi

  const say = (ok, text) => setNote({ ok, text });
  const loadJobs = useCallback(() => api.get("/admin/qr/print-jobs").then((r) => setJobs(r.data.items || [])).catch(() => setJobs([])), []);
  const loadBoxes = useCallback((f) => {
    const p = new URLSearchParams();
    Object.entries(f || {}).forEach(([k, v]) => { if (v) p.set(k, v); });
    p.set("limit", 100);
    return api.get(`/admin/qr/boxes?${p.toString()}`).then((r) => setBoxes(r.data)).catch(() => {});
  }, []);
  const loadAsks = useCallback((st) => api.get(`/admin/qr/activations?status=${st || ""}`).then((r) => setAsks(r.data)).catch(() => {}), []);
  const refresh = useCallback(() => { loadJobs(); loadBoxes(boxF); loadAsks(askF); if (onChange) onChange(); }, [loadJobs, loadBoxes, boxF, loadAsks, askF, onChange]);

  const lookup = useCallback(async (value) => {
    const v = String(value || "").trim();
    if (!v) return;
    setTab("find"); setFind(v); setFound(null);
    try { setFound((await api.get(`/admin/qr/packet?value=${encodeURIComponent(v)}`)).data); }
    catch (e) { setFound({ ok: false, message: errText(e, "Could not look this sticker up.") }); }
  }, []);
  const openBox = useCallback(async (no) => {
    const key = String(no || "").trim().toUpperCase();
    if (!key) return;
    try { setBox({ ...(await api.get(`/admin/qr/boxes/${encodeURIComponent(key)}`)).data, checks: [], vendor_id: "", typed: "", err: "" }); }
    catch (e) { say(false, errText(e, "Box not found.")); }
  }, []);

  useEffect(() => { loadJobs(); loadAsks("pending"); if (!new URLSearchParams(window.location.search).get("vendor")) loadBoxes({}); }, [loadJobs, loadBoxes, loadAsks]);
  // Opened by scanning a box label with the phone camera (…/admin/qr?box=BX-…) or from the search box (?q=NS-…).
  useEffect(() => {
    const b = params.get("box"); const q = params.get("q") || ""; const vend = params.get("vendor") || "";
    if (params.get("tab") === "asks") {                     // from the dashboard or a notification: open the tab and bring it into view
      setTab("asks");
      setTimeout(() => { try { document.querySelector('[data-testid="pd-tab-asks"]')?.scrollIntoView({ block: "center" }); } catch { /* not needed */ } }, 80);
    }
    else if (b) { setTab("boxes"); openBox(b); } else if (/^NS-/i.test(q)) lookup(q);
    else if (vend) { const f = { status: "", q: "", job_id: "", vendor_id: vend }; setTab("boxes"); setBoxF(f); loadBoxes(f); }
  }, [params, openBox, lookup, loadBoxes]);
  // Accept or reject a request. Stickers straight from Nek Sathi (`paid` is given): the admin says how the plan is paid.
  const answer = async (r, yes, paid) => {
    const direct = r.source === "direct";
    if (yes && !direct && !window.confirm(`Accept for ${r.vendor_name || "the distributor"}?\n\n${r.label} is activated for ${r.customer_name || "the customer"}, and ${r.plan_name} (${rs(r.plan_price_paise)}) is taken from that distributor's wallet.`)) return;
    let reason = "";
    if (!yes) { reason = window.prompt(`Reject the request for ${r.label}? You can write why${direct ? "" : " (the customer is not shown the distributor's name)"}.`, ""); if (reason === null) return; }
    setBusy(`ask-${r.id}`); setNote(null);
    try {
      await api.post(`/admin/qr/activations/${r.id}/${yes ? "accept" : "reject"}`, yes ? (direct ? { paid: !!paid } : {}) : { reason });
      say(true, !yes ? `The request for ${r.label} is rejected. Its stickers are free again.`
        : direct && !paid ? `${r.label} is approved for ${r.customer_name || "the customer"}. The plan starts when they pay ${rs(r.plan_price_paise)} in the app.`
          : `${r.label} is activated for ${r.customer_name || "the customer"}.`);
      setAccept(null);
      refresh();
    } catch (e) { say(false, errText(e, "That did not work. Please try again.")); setAccept(null); loadAsks(askF); }
    finally { setBusy(""); }
  };

  // ---------------------------------------------------------------- print jobs
  const loadKinds = useCallback(() => api.get("/admin/qr/kinds").then((r) => setKinds(kindRows(r.data))).catch(() => {}), []);
  useEffect(() => { loadKinds(); }, [loadKinds]);
  const kindList = form ? (kinds[form.product_type] || []) : [];
  const kindNow = form ? kindList.find((k) => k.name === form.product_subtype) : null;
  const addKind = async () => {
    const name = (kindNew || "").trim();
    if (name.length < 2 || busy) return;
    setBusy("kind"); setKindErr("");
    try {
      const r = (await api.post("/admin/qr/kinds", { product_type: form.product_type, name })).data;
      setKinds(kindRows(r.kinds)); setForm((f) => ({ ...f, product_subtype: r.added })); setKindNew(null);
    } catch (e) { setKindErr(errText(e, "The kind could not be added. Please try again.")); }
    finally { setBusy(""); }
  };
  const removeKind = async () => {
    if (!kindNow?.custom || busy) return;
    if (!window.confirm(`Remove "${kindNow.name}" from the list of kinds?\n\nStickers already made as "${kindNow.name}" stay as they are.`)) return;
    setBusy("kind"); setKindErr("");
    try {
      const r = (await api.delete("/admin/qr/kinds", { params: { product_type: form.product_type, name: kindNow.name } })).data;
      const rows = kindRows(r.kinds);
      setKinds(rows); setForm((f) => ({ ...f, product_subtype: rows[f.product_type]?.[0]?.name || "" }));
    } catch (e) { setKindErr(errText(e, "The kind could not be removed. Please try again.")); }
    finally { setBusy(""); }
  };
  const total = form ? Math.max(0, Number(form.packets) || 0) : 0;
  const makeJob = async (e) => {
    e.preventDefault(); setBusy("job"); setNote(null);
    try {
      const r = (await api.post("/admin/qr/print-jobs", { product_type: form.product_type, packets: Number(form.packets), sticker_count: 1, box_size: Number(form.box_size), label: form.label.trim() || null, product_subtype: form.product_subtype || null, number_on_sticker: false, ready_now: true })).data;
      say(true, `${r.job_no} made: ${many(r.packets, "sticker")} in ${many(r.boxes, "box")}. Now send each box's file to the press.`);
      setForm(null); refresh();
    } catch (err) { say(false, errText(err, "Could not make the print job. Check the numbers.")); }
    finally { setBusy(""); }
  };
  const openFiles = async (job) => {
    try { setFiles((await api.get(`/admin/qr/print-jobs/${job.id}`)).data); } catch (e) { say(false, errText(e, "Could not open this print job.")); }
  };
  const csv = async (job) => {
    const res = await api.get(`/admin/qr/print-jobs/${job.id}/export.csv`, { responseType: "blob" });
    await saveFile(new Blob([res.data], { type: "text/csv" }), `nek-sathi-${job.job_no}.csv`, { mime: "text/csv" });
  };
  const markSent = async (job) => { await api.post(`/admin/qr/print-jobs/${job.id}/sent`).catch(() => {}); say(true, `${job.job_no} is marked as sent to the press.`); loadJobs(); };
  const receiveAll = async (job) => {
    if (!window.confirm(`Take every box of ${job.job_no} into company stock without scanning?\n\nDo this only after the boxes are counted by hand.`)) return;
    try { const r = (await api.post(`/admin/qr/print-jobs/${job.id}/receive-all`)).data; say(true, `${many(r.packets, "sticker")} of ${job.job_no} now in company stock.`); refresh(); }
    catch (e) { say(false, errText(e, "Could not receive the boxes.")); }
  };

  // --------------------------------------------------------------------- boxes
  const act = async (name, fn, okText) => {
    setBusy(name); setBox((b) => (b ? { ...b, err: "" } : b));
    try { const r = await fn(); say(true, okText(r.data)); await openBox(box.box.box_no); refresh(); }
    catch (e) { setBox((b) => (b ? { ...b, err: errText(e, "That did not work. Please try again.") } : b)); }
    finally { setBusy(""); }
  };
  const addCheck = (v) => { const s = String(v || "").trim(); if (s) setBox((b) => ({ ...b, typed: "", err: "", checks: b.checks.includes(s) ? b.checks : [...b.checks, s] })); };
  const receive = (skip) => act("receive", () => api.post("/admin/qr/boxes/receive", { box_no: box.box.box_no, checks: skip ? [] : box.checks, skip_check: !!skip }),
    (d) => (d.already ? `${box.box.box_no} was already in stock.` : `${box.box.box_no} received: ${many(d.packets, "sticker")} now in company stock.`));
  const give = () => act("give", () => api.post(`/admin/qr/boxes/${box.box.box_no}/give`, { vendor_id: box.vendor_id }), (d) => `${d.box_no} (${many(d.packets, "sticker")}) is now with ${d.vendor_name}. Only they can activate its stickers.`);
  const takeBack = () => { if (window.confirm(`Take ${box.box.box_no} back from ${box.box.vendor_name || "the distributor"}?\n\nStickers already activated stay with their customers.`)) act("back", () => api.post(`/admin/qr/boxes/${box.box.box_no}/take-back`), (d) => `${many(d.packets, "unused sticker")} of ${d.box_no} back in company stock.`); };
  const block = (blocked) => { if (!blocked || window.confirm(`Block ${box.box.box_no}?\n\nNo sticker of this box can be activated until you unblock it. Use this for a lost or stolen box.`)) act("block", () => api.post(`/admin/qr/boxes/${box.box.box_no}/block`, { blocked }), () => (blocked ? `${box.box.box_no} is blocked.` : `${box.box.box_no} is unblocked.`)); };
  const voidPacket = async (serial) => {
    if (!window.confirm(`Mark sticker ${serial} as void?\n\nIt can never be activated. Use this for a spoiled or missing sticker.`)) return;
    try { await api.post("/admin/qr/packets/void", { serials: [serial] }); say(true, `${serial} is void.`); lookup(serial); refresh(); }
    catch (e) { say(false, errText(e, "Could not mark this sticker.")); }
  };
  const onScan = (v) => {
    const mode = scan; setScan("");
    if (mode === "check") { if (/^BX-/i.test(v)) setBox((b) => ({ ...b, err: "That is a box label. Scan a sticker from inside the box." })); else addCheck(v); return; }
    if (/^BX-/i.test(v)) { setTab("boxes"); openBox(v); } else lookup(v);
  };

  const b = box?.box; const c = b?.counts || {};
  return (
    <div className="glass card-pad" style={{ padding: 22, marginBottom: 18 }} data-testid="packet-desk">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0, flex: "1 1 320px" }}>
          <h2 style={{ fontSize: 20 }}><Boxes size={19} style={{ verticalAlign: "-3px" }} /> Stickers and boxes</h2>
          <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>Every sticker has its own QR. A car takes any two stickers (front and back), scanned when it is activated. A box holds many stickers and is given to one distributor.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-ghost btn-sm" onClick={() => setScan("box")} data-testid="pd-scan"><ScanLine size={15} /> Scan a box or sticker</button>
          <button className="btn btn-primary btn-sm" onClick={() => { setTab("jobs"); setForm({ ...EMPTY }); }} data-testid="pd-new-job"><Plus size={15} /> New print job</button>
        </div>
      </div>

      <ol className="muted" style={{ fontSize: 12.5, margin: "12px 0 14px", paddingLeft: 20, display: "grid", gap: 2, listStyle: "decimal" }} data-testid="pd-steps">
        <li><b>Make a print job.</b> Say how many stickers and how many go in one box.</li>
        <li><b>Send each box's file to the press.</b> The box label is on top of the sheet, the stickers below it.</li>
        <li><b>Give a box to a distributor.</b> Scan its label and choose the distributor. Only they can activate its stickers.</li>
        <li><b>Answer the pending approvals.</b> A customer who scans stickers waits for a yes: from you for stickers bought straight from Nek Sathi, from the distributor for stickers out of their box.</li>
      </ol>

      {note && <div className="nk-banner" style={{ marginBottom: 12, borderColor: note.ok ? "rgba(16,185,129,.5)" : "rgba(255,59,92,.5)" }} role="status" data-testid="pd-note">{note.ok ? <CheckCircle2 size={18} color="#10b981" /> : <AlertTriangle size={18} color="#ff3b5c" />}<span>{note.text}</span></div>}

      <div className="admin-seg" style={{ marginBottom: 14 }} role="tablist">
        {[["jobs", "Print jobs"], ["boxes", `Boxes${boxes.total ? ` (${boxes.total})` : ""}`], ["asks", `Pending approval${asks.pending ? ` (${asks.pending})` : ""}`], ["find", "Find a sticker"]].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)} data-testid={`pd-tab-${k}`}>{l}</button>
        ))}
      </div>

      {/* ------------------------------------------------------------ print jobs */}
      {tab === "jobs" && (
        <div data-testid="pd-jobs">
          {jobs === null && <p className="muted"><Loader2 size={15} className="spin" /> Loading…</p>}
          {jobs && jobs.length === 0 && <p className="muted" style={{ fontSize: 14 }}>No print job yet. Tap <b>New print job</b> to make the first boxes of stickers.</p>}
          {jobs && jobs.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
                <thead><tr style={{ textAlign: "left", color: "var(--muted)" }}><th style={th}>Print job</th><th style={th}>Stickers</th><th style={th}>Where they are</th><th style={th}>Status</th><th style={th}>Action</th></tr></thead>
                <tbody>
                  {jobs.map((j) => (
                    <tr key={j.id} style={{ borderTop: "1px solid var(--panel-brd)" }} data-testid={`pd-job-${j.job_no}`}>
                      <td style={td}><b>{j.job_no}</b><div className="muted" style={{ fontSize: 12.5 }}>{what(j.product_type, j.product_subtype)} · {when(j.created_at)}</div></td>
                      <td style={td}>{jobSize(j)} <span className="muted" style={{ fontSize: 12.5 }}>· {j.boxes} {j.boxes === 1 ? "box" : "boxes"}</span></td>
                      <td style={{ ...td, fontSize: 12.5 }} className="muted">
                        {[["printing", "at the press"], ["in_stock", "in company stock"], ["with_distributor", "with distributors"], ["activated", "activated"], ["blocked", "blocked"]].filter(([k]) => j.counts[k] > 0).map(([k, l]) => `${j.counts[k]} ${l}`).join(" · ") || "—"}
                      </td>
                      <td style={td}><span className={`pill ${JOB_STATUS[j.status]?.[1] || "pill-muted"}`}>{JOB_STATUS[j.status]?.[0] || j.status}</span></td>
                      <td style={td}>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <button className="btn btn-ghost btn-sm" onClick={() => openFiles(j)} data-testid={`pd-files-${j.job_no}`}><Printer size={13} /> Files for the press</button>
                          {j.status === "created" && <button className="btn btn-ghost btn-sm" onClick={() => markSent(j)} data-testid={`pd-sent-${j.job_no}`}><Send size={13} /> Mark as sent</button>}
                          <button className="btn btn-ghost btn-sm" onClick={() => { const f = { status: "", q: "", job_id: j.id, vendor_id: "" }; setBoxF(f); loadBoxes(f); setTab("boxes"); }} data-testid={`pd-job-boxes-${j.job_no}`}><Boxes size={13} /> Boxes</button>
                          {j.counts.printing > 0 && <button className="btn btn-ghost btn-sm" onClick={() => receiveAll(j)} data-testid={`pd-receive-all-${j.job_no}`}>Receive all</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------------ boxes */}
      {tab === "boxes" && (
        <div data-testid="pd-boxes">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12, alignItems: "center" }}>
            <form onSubmit={(e) => { e.preventDefault(); openBox(boxNo); }} style={{ display: "flex", gap: 6, flex: "1 1 240px", minWidth: 0 }}>
              <input className="input" style={{ minWidth: 0 }} value={boxNo} onChange={(e) => setBoxNo(e.target.value)} placeholder="Box number, e.g. BX-2612-0001" aria-label="Box number" data-testid="pd-box-no" />
              <button className="btn btn-ghost btn-sm" data-testid="pd-box-open">Open</button>
            </form>
            <select className="input" style={{ maxWidth: 190 }} value={boxF.status} onChange={(e) => { const f = { ...boxF, status: e.target.value }; setBoxF(f); loadBoxes(f); }} aria-label="Box status" data-testid="pd-box-status">
              <option value="">All boxes</option><option value="printing">At the press</option><option value="in_stock">In company stock</option><option value="with_distributor">With a distributor</option><option value="blocked">Blocked</option>
            </select>
            {vendors.length > 0 && (
              <select className="input" style={{ maxWidth: 190 }} value={boxF.vendor_id} onChange={(e) => { const f = { ...boxF, vendor_id: e.target.value }; setBoxF(f); loadBoxes(f); }} aria-label="Distributor" data-testid="pd-box-vendor">
                <option value="">Every distributor</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            )}
            <input className="input" style={{ maxWidth: 190 }} value={boxF.q} onChange={(e) => { const f = { ...boxF, q: e.target.value }; setBoxF(f); loadBoxes(f); }} placeholder="Search box or distributor" aria-label="Search boxes" data-testid="pd-box-search" />
            {boxF.job_id && <button className="btn btn-ghost btn-sm" onClick={() => { const f = { ...boxF, job_id: "" }; setBoxF(f); loadBoxes(f); }} data-testid="pd-box-clear-job">Show all print jobs</button>}
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead><tr style={{ textAlign: "left", color: "var(--muted)" }}><th style={th}>Box</th><th style={th}>Stickers</th><th style={th}>Status</th><th style={th}>Left · activated</th><th style={th}></th></tr></thead>
              <tbody>
                {boxes.items.length === 0 && <tr><td style={td} colSpan={5} className="muted">No box for this filter. Boxes are made with a print job.</td></tr>}
                {boxes.items.map((x) => (
                  <tr key={x.id} style={{ borderTop: "1px solid var(--panel-brd)" }} data-testid={`pd-box-${x.box_no}`}>
                    <td style={td}><b>{x.box_no}</b><div className="muted" style={{ fontSize: 12.5 }}>{what(x.product_type, x.product_subtype)} · {x.job_no}</div></td>
                    <td style={td}>{x.count}</td>
                    <td style={td}><span className={`pill ${BOX_PILL[x.status] || "pill-muted"}`}>{x.status === "with_distributor" && x.vendor_name ? `With ${x.vendor_name}` : x.status_text}</span></td>
                    <td style={td} className="muted">{x.counts.printing + x.counts.in_stock + x.counts.with_distributor} · {x.counts.activated}</td>
                    <td style={td}><button className="btn btn-ghost btn-sm" onClick={() => openBox(x.box_no)} data-testid={`pd-box-open-${x.box_no}`}>Open <ChevronRight size={13} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ------------------------------------------------- pending approval: direct users | from distributors */}
      {tab === "asks" && (
        <div data-testid="pd-asks">
          <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>A customer scanned stickers in the app and waits for a yes. Stickers bought straight from Nek Sathi are answered by you. Stickers from a distributor's box are answered by that distributor (the plan price leaves their wallet); you can also answer for them here.</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
            <select className="input" style={{ maxWidth: 200 }} value={askF} onChange={(e) => { setAskF(e.target.value); loadAsks(e.target.value); }} aria-label="Requests" data-testid="pd-ask-status">
              <option value="pending">Waiting</option><option value="approved">Accepted</option><option value="rejected">Rejected</option><option value="">All</option>
            </select>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 330px), 1fr))", gap: 14, alignItems: "start" }}>
            {[["direct", "Direct users", asks.pending_direct, "Stickers bought straight from Nek Sathi. You accept or reject."],
              ["distributor", "From distributors", asks.pending_distributor, "Stickers from a distributor's box. They also see these on their own page."]].map(([src, title, waiting, hint]) => {
              const rows = asks.items.filter((r) => (r.source || "distributor") === src);
              return (
                <section key={src} className="glass" style={{ padding: 14, borderRadius: 16, minWidth: 0 }} aria-label={`Pending approval: ${title}`} data-testid={`pd-asks-${src}`}>
                  <h3 style={{ fontSize: 16, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {src === "direct" ? <ScanLine size={16} /> : <Store size={16} />} {title}
                    <span className={`pill ${waiting ? "pill-danger" : "pill-muted"}`} data-testid={`pd-asks-${src}-count`}>{waiting || 0} waiting</span>
                  </h3>
                  <p className="muted" style={{ fontSize: 12.5, margin: "4px 0 10px" }}>{hint}</p>
                  {src === "distributor" && asks.by_distributor.length > 0 && (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                      {asks.by_distributor.map((x) => <span key={x.vendor_id || x.vendor_name} className="chip" data-testid={`pd-ask-by-${x.vendor_name}`}>{x.vendor_name}: {x.count} waiting</span>)}
                    </div>
                  )}
                  {rows.length === 0 && <div className="muted" style={{ fontSize: 13.5, padding: "6px 0" }}>{askF === "pending" ? "Nobody is waiting." : "Nothing here."}</div>}
                  <div style={{ display: "grid", gap: 8 }}>
                    {rows.map((r) => (
                      <div key={r.id} className="glass" style={{ padding: "12px 14px", borderRadius: 14 }} data-testid={`pd-ask-${r.label}`}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "flex-start" }}>
                          <div style={{ minWidth: 0 }}>
                            <b style={{ fontSize: 16, overflowWrap: "anywhere" }}>{r.label}</b>
                            <div className="muted" style={{ fontSize: 12.5 }}>{r.kind === "tag" ? (r.tag_type || "tag") : (r.vehicle_type || "vehicle")} · {many(r.stickers, "sticker")} · {when(r.created_at)}</div>
                            <div style={{ fontSize: 13.5, marginTop: 4 }}>
                              {r.user_id ? <Link to={`/admin/users/${r.user_id}`} className="neon" style={{ fontWeight: 700 }}>{r.customer_name || "Customer"}</Link> : (r.customer_name || "Customer")}
                              {r.customer_phone && <a href={`tel:${r.customer_phone}`} className="muted" style={{ marginLeft: 8, fontSize: 12.5 }}>{r.customer_phone}</a>}
                            </div>
                            {src === "distributor" && <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>Distributor: <b style={{ color: "var(--text)" }}>{r.vendor_name || "—"}</b></div>}
                          </div>
                          <div style={{ textAlign: "right", fontSize: 13.5, marginLeft: "auto" }}><b>{rs(r.plan_price_paise)}</b><div className="muted" style={{ fontSize: 12.5 }}>{r.plan_name}</div></div>
                        </div>
                        {r.status === "pending" ? (
                          <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                            <button className="btn btn-primary btn-sm" style={{ flex: "1 1 120px" }} disabled={busy === `ask-${r.id}`} onClick={() => (src === "direct" ? setAccept({ r, paid: null }) : answer(r, true))} data-testid={`pd-ask-accept-${r.label}`}>{busy === `ask-${r.id}` ? <Loader2 size={13} className="spin" /> : <CheckCircle2 size={13} />} Accept</button>
                            <button className="btn btn-ghost btn-sm" style={{ flex: "1 1 100px" }} disabled={busy === `ask-${r.id}`} onClick={() => answer(r, false)} data-testid={`pd-ask-reject-${r.label}`}><Ban size={13} color="#ff3b5c" /> Reject</button>
                          </div>
                        ) : (
                          <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                            <span className={`pill ${r.status === "approved" ? "pill-ok" : r.status === "rejected" ? "pill-danger" : "pill-muted"}`}>{r.status_text}{r.answered_by ? ` · ${r.answered_by}` : ""}</span>
                            {r.status === "approved" && src === "direct" && <span className="pill pill-muted" data-testid={`pd-ask-paid-${r.label}`}>{r.plan_paid ? "Plan paid to Nek Sathi" : "Customer pays in the app"}</span>}
                          </div>
                        )}
                        {r.reason && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{r.reason}</div>}
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {accept && (
        <AdminModal title={`Accept ${accept.r.label}?`} sub={`${accept.r.customer_name || "Customer"}${accept.r.customer_phone ? ` · ${accept.r.customer_phone}` : ""} · ${accept.r.plan_name} (${rs(accept.r.plan_price_paise)})`} onClose={() => setAccept(null)} width={480} testid="pd-accept-modal">
          <p style={{ fontSize: 14, marginBottom: 10 }}>Accept only if these stickers were given to this customer by Nek Sathi. How is the plan paid?</p>
          <div role="radiogroup" aria-label="How the plan is paid" style={{ display: "grid", gap: 8 }}>
            {[[true, "Already paid to Nek Sathi", "Cash, UPI or bank transfer. The plan starts now.", "pd-ask-paid-yes"],
              [false, "The customer pays in the app", `The stickers are set up now. The plan starts when the customer pays ${rs(accept.r.plan_price_paise)} in the app.`, "pd-ask-paid-app"]].map(([v, title, text, tid]) => (
              <button key={tid} type="button" role="radio" aria-checked={accept.paid === v} onClick={() => setAccept({ ...accept, paid: v })} data-testid={tid}
                style={{ textAlign: "left", font: "inherit", color: "var(--text)", background: "var(--bg-2)", cursor: "pointer", borderRadius: 14, padding: "12px 14px", border: accept.paid === v ? "2px solid #e92546" : "1px solid var(--panel-brd)" }}>
                <b style={{ display: "block" }}>{title}</b>
                <span className="muted" style={{ fontSize: 13 }}>{text}</span>
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" style={{ flex: "1 1 150px" }} disabled={accept.paid === null || busy === `ask-${accept.r.id}`} onClick={() => answer(accept.r, true, accept.paid)} data-testid="pd-ask-confirm">{busy === `ask-${accept.r.id}` ? <Loader2 size={15} className="spin" /> : <CheckCircle2 size={15} />} Accept</button>
            <button type="button" className="btn btn-ghost" style={{ flex: "1 1 110px" }} onClick={() => setAccept(null)} data-testid="pd-ask-cancel">Cancel</button>
          </div>
        </AdminModal>
      )}

      {/* --------------------------------------------------------- find a sticker */}
      {tab === "find" && (
        <div data-testid="pd-find">
          <form onSubmit={(e) => { e.preventDefault(); lookup(find); }} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
            <input className="input" style={{ flex: "1 1 220px", minWidth: 0 }} value={find} onChange={(e) => setFind(e.target.value)} placeholder="Scan the sticker, or type its number (NS-…) or 6-digit code" aria-label="Sticker number or code" data-testid="pd-find-input" />
            <button className="btn btn-primary btn-sm" data-testid="pd-find-btn"><Search size={14} /> Find</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setScan("packet")} data-testid="pd-find-scan"><ScanLine size={14} /> Scan</button>
          </form>
          {found && !found.ok && <p style={{ color: "var(--danger)", fontSize: 14 }} role="alert" data-testid="pd-find-none">{found.message}{found.matches ? ` (${found.matches.join(", ")})` : ""}</p>}
          {found?.ok && (
            <div className="glass" style={{ padding: 14, borderRadius: 14 }} data-testid="pd-packet">
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <div><b style={{ fontSize: 17 }}>{found.packet.serial_no}</b>{found.packet.code && <span className="muted" style={{ marginLeft: 8, fontSize: 13 }}>Code {found.packet.code}</span>}
                  <div className="muted" style={{ fontSize: 12.5 }}>{what(found.packet.product_type, found.packet.product_subtype)}{found.packet.sticker_count > 1 ? ` · one QR on ${found.packet.sticker_count} stickers` : ""}{found.packet.slot ? ` · ${found.packet.slot}` : ""}</div></div>
                <span style={{ fontWeight: 800, color: PACKET_COLOR[found.packet.status] || "var(--text)" }} data-testid="pd-packet-status">{found.packet.waiting ? "Waiting for approval" : found.packet.status_text}</span>
              </div>
              <div style={{ display: "grid", gap: 4, fontSize: 13.5, margin: "10px 0" }}>
                {found.packet.box_no && <div>Box: <button type="button" style={{ background: "none", border: 0, padding: 0, font: "inherit", fontWeight: 700, cursor: "pointer", color: "#e92546", textDecoration: "underline" }} onClick={() => { setTab("boxes"); openBox(found.packet.box_no); }} data-testid="pd-packet-box">{found.packet.box_no}</button>{found.packet.job_no ? ` · print job ${found.packet.job_no}` : ""}</div>}
                {found.packet.distributor && <div>Distributor: <b>{found.packet.distributor}</b></div>}
                {found.packet.customer && <div>Customer: <Link to={found.packet.customer.to} className="neon" style={{ fontWeight: 700 }}>{found.packet.customer.name || "Customer"}</Link>{found.packet.customer.phone ? ` · ${found.packet.customer.phone}` : ""}</div>}
                {found.packet.item && <div>{found.packet.item.kind === "vehicle" ? "Vehicle" : "Tag"}: <b>{found.packet.item.label}</b></div>}
                {found.packet.with?.length > 0 && <div data-testid="pd-packet-with">Other {found.packet.with.length === 1 ? "sticker" : "stickers"} on it: {found.packet.with.map((x) => <button key={x} type="button" style={{ background: "none", border: 0, padding: 0, marginRight: 8, font: "inherit", fontWeight: 700, cursor: "pointer", color: "#e92546", textDecoration: "underline" }} onClick={() => lookup(x)}>{x}</button>)}</div>}
              </div>
              <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".04em", display: "flex", alignItems: "center", gap: 6 }} className="muted"><History size={12} /> What happened to it</div>
              <ol style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13.5, display: "grid", gap: 4 }} data-testid="pd-packet-timeline">
                {found.timeline.map((t, i) => <li key={i}><span>{t.text}</span> <span className="muted" style={{ fontSize: 12 }}>· {when(t.at)}</span></li>)}
              </ol>
              {found.packet.status !== "assigned" && found.packet.status_text.indexOf("Void") !== 0 && (
                <button className="btn btn-ghost btn-sm" style={{ marginTop: 12 }} onClick={() => voidPacket(found.packet.serial_no)} data-testid="pd-packet-void"><Ban size={13} color="#ff3b5c" /> Mark as void (spoiled or missing)</button>
              )}
            </div>
          )}
        </div>
      )}

      {scan && <QrSerialScanner onDetected={onScan} onCancel={() => setScan("")} />}

      {/* ----------------------------------------------------- new print job box */}
      {form && (
        <AdminModal title="New print job" sub="Makes boxes of stickers for one print run. Every sticker gets its own QR." onClose={() => busy !== "job" && setForm(null)} testid="pd-job-modal">
          <form onSubmit={makeJob}>
            <div className="grid grid-2">
              <div className="field"><label>What is it for?</label>
                <select className="input" value={form.product_type} onChange={(e) => { const t = e.target.value; setForm({ ...form, product_type: t, product_subtype: kinds[t]?.[0]?.name || "" }); setKindNew(null); setKindErr(""); }} data-testid="pd-type">
                  <option value="vehicle">Vehicle</option><option value="tag">Tag (pet, bag, keys, child…)</option><option value="card">Digital card</option>
                </select>
              </div>
              <div className="field"><label htmlFor="pd-subtype">Kind</label>
                <div style={{ display: "flex", gap: 8 }}>
                  {/* the last entry of the list opens the box for a kind of the admin's own; the kind chosen before stays chosen */}
                  <select id="pd-subtype" className="input" style={{ flex: 1, minWidth: 0 }} value={form.product_subtype} data-testid="pd-subtype"
                    onChange={(e) => { if (e.target.value === ADD_KIND) { setKindNew(""); setKindErr(""); } else setForm({ ...form, product_subtype: e.target.value }); }}>
                    {kindList.map((k) => <option key={k.name} value={k.name}>{k.name}</option>)}
                    <option value={ADD_KIND} data-testid="pd-kind-add-option">+ Add a new kind…</option>
                  </select>
                  <button type="button" className="btn btn-ghost btn-sm" style={{ flex: "0 0 auto" }} onClick={() => { setKindNew(""); setKindErr(""); }} aria-label="Add a kind of your own" title="Add a kind of your own" data-testid="pd-kind-add"><Plus size={16} /></button>
                </div>
              </div>
            </div>
            {kindNew !== null && (
              <div className="field" data-testid="pd-kind-form"><label htmlFor="pd-kind-new">New kind for {PRODUCT_NAME[form.product_type] || "stickers"}</label>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input id="pd-kind-new" className="input" style={{ flex: "1 1 160px", minWidth: 0 }} value={kindNew} onChange={(e) => setKindNew(e.target.value)} maxLength={24} placeholder="e.g. Helmet" autoFocus
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addKind(); } }} data-testid="pd-kind-new" />
                  <button type="button" className="btn btn-primary btn-sm" onClick={addKind} disabled={busy === "kind" || kindNew.trim().length < 2} data-testid="pd-kind-save">{busy === "kind" ? <Loader2 size={14} className="spin" /> : <Plus size={14} />} Add</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setKindNew(null); setKindErr(""); }} data-testid="pd-kind-cancel">Cancel</button>
                </div>
              </div>
            )}
            {kindErr && <p style={{ color: "var(--danger)", fontSize: 13.5, margin: "-4px 0 10px" }} role="alert" data-testid="pd-kind-error">{kindErr}</p>}
            {(kindNow?.title || kindNow?.custom) && (
              <p className="muted" style={{ fontSize: 13, margin: "-4px 0 12px", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }} data-testid="pd-kind-title">
                {kindNow.title && <span>Printed on the sticker: <b style={{ color: "var(--text)" }}>{kindNow.title}</b></span>}
                {kindNow.custom && <button type="button" className="btn btn-ghost btn-sm" onClick={removeKind} disabled={busy === "kind"} data-testid="pd-kind-remove">Remove this kind</button>}
              </p>
            )}
            <div className="grid grid-2">
              <div className="field"><label>How many stickers (max 20,000)</label><input className="input" type="number" min={1} max={20000} value={form.packets} onChange={(e) => setForm({ ...form, packets: e.target.value })} required data-testid="pd-packets" /></div>
              <div className="field"><label>Stickers in one box</label><input className="input" type="number" min={1} max={10000} value={form.box_size} onChange={(e) => setForm({ ...form, box_size: e.target.value })} required data-testid="pd-box-size" /></div>
            </div>
            <div className="field"><label>Name of this job (optional)</label><input className="input" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} maxLength={80} placeholder="e.g. Delhi launch" data-testid="pd-label" /></div>
            <p style={{ fontSize: 13.5, fontWeight: 700, margin: "2px 0 4px" }} data-testid="pd-job-sum">
              {many(total, "sticker")} · {many(Math.ceil(total / Math.max(1, Number(form.box_size) || 1)), "box")}{form.product_type === "vehicle" ? ` · enough for ${Math.floor(total / perItem(form.product_type)).toLocaleString("en-IN")} vehicles` : ""}
            </p>
            <p className="muted" style={{ fontSize: 12.5, margin: "0 0 14px" }}>{form.product_type === "vehicle" ? "A vehicle takes 2 stickers (front and back); a bike may add a third for the helmet. " : ""}Nothing readable is printed on a sticker. The stickers go into company stock at once.</p>
            <button className="btn btn-primary btn-block" disabled={busy === "job"} data-testid="pd-job-save">{busy === "job" ? <Loader2 size={16} className="spin" /> : <Plus size={16} />} Make print job</button>
          </form>
        </AdminModal>
      )}

      {/* --------------------------------------------------- files for the press */}
      {files && (
        <AdminModal title={`Files for the press · ${files.job.job_no}`} sub={`${jobSize(files.job)} · ${files.boxes.length} ${files.boxes.length === 1 ? "box" : "boxes"}`} onClose={() => setFiles(null)} width={620} testid="pd-files-modal">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => openJobFile(files.job.id, { kind: "slip" })} data-testid="pd-file-slip"><Printer size={13} /> Job slip</button>
            <button className="btn btn-ghost btn-sm" onClick={() => openJobFile(files.job.id, { kind: "labels" })} data-testid="pd-file-labels"><Printer size={13} /> Box labels</button>
            <button className="btn btn-ghost btn-sm" onClick={() => csv(files.job)} data-testid="pd-file-csv"><Download size={13} /> Data file (CSV)</button>
          </div>
          <p className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{Number(files.job.sticker_count) > 1 ? "Sticker sheets, one box at a time. On the sheet one strip is one packet: its label and its stickers." : "One file for each box: the box label is on top of the first sheet, the stickers below it. The press cuts them and puts them all in that box."} A press that prints from data can use the CSV with your sticker design.</p>
          <div style={{ maxHeight: 300, overflowY: "auto", display: "grid", gap: 6 }}>
            {files.boxes.map((x) => (
              <div key={x.id} className="glass" style={{ padding: "8px 12px", borderRadius: 12, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <div style={{ minWidth: 0 }}><b>{x.box_no}</b> <span className="muted" style={{ fontSize: 12.5 }}>{Number(x.sticker_count) > 1 ? `${x.count} packets` : many(x.count, "sticker")}</span></div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {Array.from({ length: x.sheets || 1 }, (_, n) => (
                    <button key={n} className="btn btn-ghost btn-sm" onClick={() => openJobFile(files.job.id, { kind: "stickers", box_no: x.box_no, sheet: n + 1 })} data-testid={`pd-file-stickers-${x.box_no}${n ? `-${n + 1}` : ""}`}><Printer size={13} /> {(x.sheets || 1) > 1 ? `Sheet ${n + 1}` : "Stickers"}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {files.job.status === "created" && <button className="btn btn-primary btn-block" style={{ marginTop: 14 }} onClick={() => { markSent(files.job); setFiles(null); }} data-testid="pd-files-sent"><Send size={15} /> I have sent these to the press</button>}
        </AdminModal>
      )}

      {/* ---------------------------------------------------------------- one box */}
      {b && (
        <AdminModal title={`Box ${b.box_no}`} sub={`${what(b.product_type, b.product_subtype)} · ${Number(b.sticker_count) > 1 ? `${b.count} packets · ${b.sticker_count} stickers in each` : many(b.count, "sticker")} · ${b.job_no}`} onClose={() => setBox(null)} width={600} testid="pd-box-modal">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
            <span className={`pill ${BOX_PILL[b.status] || "pill-muted"}`} data-testid="pd-box-state">{b.status === "with_distributor" && b.vendor_name ? `With ${b.vendor_name}` : b.status_text}</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(118px, 1fr))", gap: 8, marginBottom: 12 }}>
            {[["At the press", c.printing], ["In company stock", c.in_stock], ["With distributor", c.with_distributor], ["Activated", c.activated]].map(([l, n]) => (
              <div key={l} className="glass" style={{ padding: "8px 10px", borderRadius: 12 }}><div className="stat-num" style={{ fontSize: 20 }}>{n || 0}</div><div className="muted" style={{ fontSize: 11.5 }}>{l}</div></div>
            ))}
          </div>
          {box.err && <p style={{ color: "var(--danger)", fontSize: 13.5, marginBottom: 10 }} role="alert" data-testid="pd-box-error">{box.err}</p>}

          {b.status === "printing" && (
            <div className="glass" style={{ padding: 12, borderRadius: 14, marginBottom: 10 }} data-testid="pd-receive">
              <b style={{ fontSize: 14.5 }}>Receive this box from the press</b>
              <p className="muted" style={{ fontSize: 12.5, margin: "2px 0 8px" }}>Scan one or more stickers from inside the box. If a sticker belongs to another box, you are told at once.</p>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setScan("check")} data-testid="pd-check-scan"><ScanLine size={14} /> Scan a sticker</button>
                <form onSubmit={(e) => { e.preventDefault(); addCheck(box.typed); }} style={{ display: "flex", gap: 6, flex: "1 1 200px", minWidth: 0 }}>
                  <input className="input" style={{ minWidth: 0, padding: "8px 10px", fontSize: 13 }} value={box.typed} onChange={(e) => setBox({ ...box, typed: e.target.value })} placeholder="or type a sticker number or code" aria-label="Sticker number or code" data-testid="pd-check-input" />
                  <button className="btn btn-ghost btn-sm" data-testid="pd-check-add">Add</button>
                </form>
              </div>
              {box.checks.length > 0 && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }} data-testid="pd-checks">{box.checks.map((v) => <button key={v} type="button" className="chip" style={{ fontSize: 12, cursor: "pointer" }} title="Remove" onClick={() => setBox((x) => ({ ...x, err: "", checks: x.checks.filter((k) => k !== v) }))} data-testid={`pd-check-${v.replace(/^.*\/claim\//, "")}`}>{v.replace(/^.*\/claim\//, "")} ×</button>)}</div>}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                <button className="btn btn-primary btn-sm" disabled={!box.checks.length || busy === "receive"} onClick={() => receive(false)} data-testid="pd-receive-btn"><CheckCircle2 size={14} /> Check and take into stock</button>
                <button className="btn btn-ghost btn-sm" disabled={busy === "receive"} onClick={() => window.confirm("Take this box into stock without scanning a sticker?") && receive(true)} data-testid="pd-receive-skip">Take in without checking</button>
              </div>
            </div>
          )}

          {b.status === "in_stock" && (
            <div className="glass" style={{ padding: 12, borderRadius: 14, marginBottom: 10 }} data-testid="pd-give">
              <b style={{ fontSize: 14.5, display: "flex", alignItems: "center", gap: 6 }}><Store size={15} /> Give this box to a distributor</b>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                <select className="input" style={{ flex: "1 1 200px", minWidth: 0 }} value={box.vendor_id} onChange={(e) => setBox({ ...box, vendor_id: e.target.value })} aria-label="Distributor" data-testid="pd-give-vendor">
                  <option value="">Choose a distributor</option>
                  {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}{v.city ? ` · ${v.city}` : ""}</option>)}
                </select>
                <button className="btn btn-primary btn-sm" disabled={!box.vendor_id || busy === "give"} onClick={give} data-testid="pd-give-btn">Give {many(c.in_stock || 0, "sticker")}</button>
              </div>
              {vendors.length === 0 && <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>No distributor yet. Add one in <Link to="/admin/dealers" className="neon">Distributors</Link>.</p>}
            </div>
          )}

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            {b.status === "with_distributor" && <button className="btn btn-ghost btn-sm" disabled={busy === "back"} onClick={takeBack} data-testid="pd-take-back"><Undo2 size={14} /> Take back</button>}
            {b.status === "blocked"
              ? <button className="btn btn-ghost btn-sm" disabled={busy === "block"} onClick={() => block(false)} data-testid="pd-unblock"><CheckCircle2 size={14} /> Unblock the box</button>
              : <button className="btn btn-ghost btn-sm" disabled={busy === "block"} onClick={() => block(true)} data-testid="pd-block"><Ban size={14} color="#ff3b5c" /> Block (lost or stolen)</button>}
            {Array.from({ length: b.sheets || 1 }, (_, n) => <button key={n} className="btn btn-ghost btn-sm" onClick={() => openJobFile(b.job_id, { kind: "stickers", box_no: b.box_no, sheet: n + 1 })} data-testid={`pd-box-print${n ? `-${n + 1}` : ""}`}><Printer size={14} /> {(b.sheets || 1) > 1 ? `Print sheet ${n + 1}` : "Print file"}</button>)}
          </div>

          <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".04em", display: "flex", alignItems: "center", gap: 6 }} className="muted"><History size={12} /> History of this box</div>
          <ol style={{ margin: "6px 0 12px", paddingLeft: 18, fontSize: 13.5, display: "grid", gap: 3 }} data-testid="pd-box-events">
            {b.events.map((ev, i) => <li key={i}>{EVENT_TEXT[ev.kind] || ev.kind}{ev.vendor_name && ev.kind !== "received" ? ` ${ev.kind === "taken_back" ? "from " : ""}${ev.vendor_name}` : ""}{ev.note ? ` (${ev.note})` : ""} <span className="muted" style={{ fontSize: 12 }}>· {ev.by_name} · {when(ev.at)}</span></li>)}
          </ol>
          <details>
            <summary style={{ cursor: "pointer", fontSize: 13.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6, listStyle: "none" }} data-testid="pd-box-packets-toggle"><ChevronRight size={14} /><Package size={13} /> Stickers in this box ({box.packets.length})</summary>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8, maxHeight: 180, overflowY: "auto" }} data-testid="pd-box-packets">
              {box.packets.map((p) => <button key={p.serial_no} type="button" className="chip" style={{ fontSize: 11.5, cursor: "pointer", borderColor: PACKET_COLOR[p.status] }} title={p.void ? "Void" : p.status_text} onClick={() => { setBox(null); lookup(p.serial_no); }}>{p.serial_no}</button>)}
            </div>
          </details>
        </AdminModal>
      )}
    </div>
  );
}
