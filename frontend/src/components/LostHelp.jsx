// Shown while "lost mode" is on for a vehicle or a tag: two ways to get help.
//  - A "missing" poster (photo, name, QR) to share on WhatsApp and other apps.
//  - A post to the Nek Sathi community (members also get a notification).
import { useRef, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { Megaphone, Share2, Loader2 } from "lucide-react";
import api from "@/lib/api";
import { useT } from "@/lib/i18n";
import { shareFile } from "@/lib/files";

const W = 1080;
const H = 1350;
const PEOPLE = ["person", "kid", "patient", "staff", "pet"];
const FONT = "Manrope, 'Noto Sans Devanagari', Roboto, 'Segoe UI', Arial, sans-serif";

const loadImage = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
function wrap(ctx, text, width) {
  const out = []; let line = "";
  for (const w of String(text || "").split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width <= width || !line) line = next; else { out.push(line); line = w; }
  }
  if (line) out.push(line);
  return out;
}

export async function drawPoster({ head, name, lines = [], photo, qr, scanLine, privateLine }) {
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, W, H);
  x.fillStyle = "#e92546"; x.fillRect(0, 0, W, 200);
  x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle";
  let size = 104; x.font = `800 ${size}px ${FONT}`;
  while (x.measureText(head).width > W - 100 && size > 48) { size -= 6; x.font = `800 ${size}px ${FONT}`; }
  x.fillText(head, W / 2, 104);
  let y = 240;
  const img = photo ? await loadImage(photo.startsWith("data:") ? photo : `data:image/jpeg;base64,${photo}`) : null;
  if (img && img.width) {
    const bw = 900, bh = 500, s = Math.max(bw / img.width, bh / img.height);
    const sw = bw / s, sh = bh / s;
    x.save(); x.beginPath(); x.rect((W - bw) / 2, y, bw, bh); x.clip();
    x.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, (W - bw) / 2, y, bw, bh);
    x.restore(); y += bh + 30;
  } else { y += 150; }          // no photo: the name and the lines are drawn bigger
  x.fillStyle = "#15151c"; x.textBaseline = "alphabetic";
  size = img ? 92 : 136; x.font = `800 ${size}px ${FONT}`;
  while (x.measureText(name).width > W - 120 && size > 44) { size -= 6; x.font = `800 ${size}px ${FONT}`; }
  y += size; x.fillText(name, W / 2, y); y += 26;
  const ls = img ? 38 : 50;
  x.fillStyle = "#44444f"; x.font = `600 ${ls}px ${FONT}`;
  for (const l of lines.flatMap((t) => wrap(x, t, W - 160)).slice(0, img ? 3 : 6)) { y += Math.round(ls * 1.35); x.fillText(l, W / 2, y); }
  const boxY = H - 420;
  x.fillStyle = "#fdf1f3"; x.fillRect(60, boxY, W - 120, 320);
  if (qr) x.drawImage(qr, 90, boxY + 30, 260, 260);
  x.textAlign = "left"; x.fillStyle = "#15151c"; x.font = `800 44px ${FONT}`;
  let ty = boxY + 84;
  for (const l of wrap(x, scanLine, W - 120 - 330)) { x.fillText(l, 380, ty); ty += 54; }
  x.fillStyle = "#44444f"; x.font = `600 32px ${FONT}`; ty += 6;
  for (const l of wrap(x, privateLine, W - 120 - 330)) { x.fillText(l, 380, ty); ty += 42; }
  x.textAlign = "center"; x.fillStyle = "#e92546"; x.font = `800 36px ${FONT}`;
  x.fillText("Nek Sathi · neksathi.in", W / 2, H - 44);
  return c;
}

export default function LostHelp({ kind, item }) {
  const { t } = useT();
  const qrRef = useRef(null);
  const [url, setUrl] = useState("");
  const [seen, setSeen] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState({ text: "", bad: false });
  const name = kind === "vehicle" ? item.number_plate : item.name;
  const head = kind === "vehicle" ? t("lost.headVehicle") : PEOPLE.includes(item.tag_type) ? t("lost.headMissing") : t("lost.headLost");
  const about = kind === "vehicle" ? [item.color, item.brand, item.model || item.make_model].filter(Boolean).join(" ") : (item.description || "");

  const poster = async () => {
    setBusy("poster"); setMsg({ text: "", bad: false });
    try {
      let link = url;
      if (!link) { link = (await api.get(`/me/public-link?kind=${kind}&id=${encodeURIComponent(item.id)}`)).data.url; setUrl(link); }
      await new Promise((r) => setTimeout(r, 120));        // the QR draws itself
      const canvas = await drawPoster({ head, name, lines: [about, seen.trim()].filter(Boolean), photo: item.photo_base64, qr: qrRef.current, scanLine: t("lost.scanLine"), privateLine: t("lost.privateLine") });
      const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("poster"))), "image/jpeg", 0.9));
      const how = await shareFile(blob, `missing-${String(name || "item").replace(/[^A-Za-z0-9]+/g, "-")}.jpg`, { mime: "image/jpeg", text: `${head}: ${name}. ${t("lost.scanLine")} ${link}` });
      setMsg({ text: how === "saved" ? t("lost.posterSaved") : "", bad: false });
    } catch (e) { setMsg({ text: e?.name === "UpdateAppError" ? e.message : t("lost.failed"), bad: true }); }
    finally { setBusy(""); }
  };
  const tell = async () => {
    setBusy("tell"); setMsg({ text: "", bad: false });
    try {
      const r = await api.post("/me/lost-alert", { kind, id: item.id, text: seen.trim() || undefined });
      setMsg({ text: t("lost.told", { n: r.data.told }), bad: false });
    } catch (e) { setMsg({ text: e?.response?.data?.detail || t("lost.failed"), bad: true }); }
    finally { setBusy(""); }
  };

  return (
    <div className="glass" style={{ padding: 16, borderRadius: 14, marginTop: 10, border: "1px solid rgba(233,37,70,.45)" }} data-testid="lost-help">
      <b style={{ fontSize: 15.5 }}>{t("lost.title")}</b>
      <p className="muted" style={{ fontSize: 13, margin: "4px 0 10px" }}>{t("lost.sub")}</p>
      <input className="input" value={seen} maxLength={300} onChange={(e) => setSeen(e.target.value)} placeholder={t("lost.seenPh")} aria-label={t("lost.seenPh")} data-testid="lost-seen" />
      <button type="button" className="btn btn-primary btn-block" style={{ marginTop: 8 }} disabled={!!busy} onClick={poster} data-testid="lost-poster">{busy === "poster" ? <Loader2 size={16} className="spin" /> : <Share2 size={16} />} {t("lost.poster")}</button>
      <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} disabled={!!busy} onClick={tell} data-testid="lost-tell">{busy === "tell" ? <Loader2 size={16} className="spin" /> : <Megaphone size={16} />} {t("lost.tell")}</button>
      {msg.text && <p style={{ fontSize: 13, margin: "10px 0 0", color: msg.bad ? "var(--danger)" : "#1f8a52", fontWeight: 700 }} role="status" data-testid="lost-msg">{msg.text}</p>}
      {url && <div style={{ display: "none" }} aria-hidden="true"><QRCodeCanvas ref={qrRef} value={url} size={520} marginSize={2} level="M" /></div>}
    </div>
  );
}
