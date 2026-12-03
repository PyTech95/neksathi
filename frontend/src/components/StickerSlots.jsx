// The stickers of one vehicle or tag, scanned one by one.
//
// Every sticker has its own QR and nothing readable is printed on it, so each
// one is scanned with the camera: a car takes two (front, back), a bike may add
// the helmet, a tag one or two (see lib/stickerSlots.js). The parent gives
// `check(value)`, which asks the server about one scanned sticker and answers
// { ok, serial, text, count }. A sticker scanned twice is refused here.
import { lazy, Suspense, useState } from "react";
import { Camera, CheckCircle2, Loader2, XCircle, X } from "lucide-react";
import { SLOT_LABEL } from "@/lib/stickerSlots";

const QrSerialScanner = lazy(() => import("@/components/QrSerialScanner"));
const TEXT = {
  scan: "Scan", again: "Scan again", checking: "Checking this sticker…", ok: "Scanned",
  same: "This sticker is already scanned in another place. Scan a different one.", remove: "Remove",
  type: "or type its number or code", add: "Add",
};

export default function StickerSlots({ slots, items, onChange, check, labels = {}, slotLabel, testid = "slot", allowType = false, locked = [] }) {
  const [scanAt, setScanAt] = useState(-1);
  const [typed, setTyped] = useState({});
  const L = { ...TEXT, ...labels };
  const name = (s) => (slotLabel ? slotLabel(s.key) : SLOT_LABEL[s.key]) || s.key;
  const list = slots.map((_, i) => (items || [])[i] || null);

  const put = (i, item) => { const next = list.slice(); next[i] = item; onChange(next); return next; };
  const take = async (i, raw) => {
    const value = String(raw || "").trim();
    if (!value) return;
    let now = put(i, { value, serial: value, state: "checking" });
    let r;
    try { r = await check(value); } catch (e) { r = { ok: false, text: e?.response?.data?.detail || "Could not check this sticker. Try again." }; }
    const serial = r?.serial || value;
    const twice = r?.ok && now.some((x, n) => n !== i && x && x.serial === serial);
    now = now.slice();
    now[i] = { value, serial, state: r?.ok && !twice ? "ok" : "bad", text: twice ? L.same : r?.text, count: r?.count, meta: r?.meta };
    onChange(now);
  };

  const addTyped = (i, key) => { const v = typed[key]; setTyped({ ...typed, [key]: "" }); take(i, v); };

  return (
    <div style={{ display: "grid", gap: 8 }} data-testid={`${testid}-list`}>
      {slots.map((s, i) => {
        const it = list[i]; const lock = locked.includes(i);
        const color = it?.state === "ok" ? "rgba(16,185,129,.55)" : it?.state === "bad" ? "rgba(255,59,92,.6)" : "var(--panel-brd)";
        return (
          <div key={s.key} style={{ border: `1.5px solid ${color}`, borderRadius: 14, padding: "10px 12px", background: "var(--bg-2, transparent)" }} data-testid={`${testid}-${s.key}`}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, justifyContent: "space-between", flexWrap: "wrap" }}>
              <div style={{ minWidth: 0, flex: "1 1 130px" }}>
                <b style={{ fontSize: 14.5 }}>{name(s)}</b>
                {it?.state === "checking" && <div className="muted" style={{ fontSize: 12.5, display: "flex", gap: 5, alignItems: "center" }} data-testid={`${testid}-checking-${s.key}`}><Loader2 size={13} className="spin" /> {L.checking}</div>}
                {it?.state === "ok" && <div style={{ fontSize: 12.5, color: "var(--ok, #10b981)", fontWeight: 600, display: "flex", gap: 5, alignItems: "flex-start" }} data-testid={`${testid}-ok-${s.key}`}><CheckCircle2 size={13} style={{ flex: "0 0 auto", marginTop: 2 }} /> <span>{it.text || L.ok}</span></div>}
                {it?.state === "bad" && <div style={{ fontSize: 12.5, color: "var(--danger, #ff3b5c)", fontWeight: 600, display: "flex", gap: 5, alignItems: "flex-start" }} role="alert" data-testid={`${testid}-bad-${s.key}`}><XCircle size={13} style={{ flex: "0 0 auto", marginTop: 2 }} /> <span>{it.text}</span></div>}
              </div>
              {!lock && (
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <button type="button" className={`btn btn-sm ${it?.state === "ok" ? "btn-ghost" : "btn-primary"}`} onClick={() => setScanAt(i)} aria-label={`${it ? L.again : L.scan}: ${name(s)}`} data-testid={`${testid}-scan-${s.key}`}>
                    <Camera size={15} /> {it ? L.again : L.scan}
                  </button>
                  {it && <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 8 }} onClick={() => put(i, null)} aria-label={`${L.remove}: ${name(s)}`} data-testid={`${testid}-clear-${s.key}`}><X size={15} /></button>}
                </div>
              )}
            </div>
            {allowType && !lock && !it && (
              // not a <form>: this block often sits inside the parent's own form
              <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                <input className="input" style={{ minWidth: 0, flex: 1, padding: "8px 10px", fontSize: 13 }} value={typed[s.key] || ""} onChange={(e) => setTyped({ ...typed, [s.key]: e.target.value })}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTyped(i, s.key); } }} placeholder={L.type} aria-label={`${name(s)}: ${L.type}`} maxLength={300} data-testid={`${testid}-input-${s.key}`} />
                <button type="button" className="btn btn-ghost btn-sm" disabled={!(typed[s.key] || "").trim()} onClick={() => addTyped(i, s.key)} data-testid={`${testid}-add-${s.key}`}>{L.add}</button>
              </div>
            )}
          </div>
        );
      })}
      {scanAt >= 0 && (
        <Suspense fallback={null}>
          <QrSerialScanner onDetected={(v) => { const i = scanAt; setScanAt(-1); take(i, v); }} onCancel={() => setScanAt(-1)} />
        </Suspense>
      )}
    </div>
  );
}
