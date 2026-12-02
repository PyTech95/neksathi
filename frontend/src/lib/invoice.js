// The payment bill as a PDF file, made on the phone (no pop-up window, no
// print dialog), so "Download bill" works in the app as well as on the website.
// The bill is drawn on an A4 canvas and put into a one-page PDF.
import { jpegToPdf } from "./pdf";

const W = 1240;          // A4 at 150 dpi
const H = 1754;
const M = 80;            // page margin
const RED = "#e92546";
const DARK = "#15151c";
const MUTED = "#666670";
const LABEL = "#9a3047";
const FONT = "Manrope, Roboto, 'Segoe UI', Arial, sans-serif";

const inr = (p) => `₹${((p || 0) / 100).toLocaleString("en-IN")}`;
export const invoiceNo = (tx) => String(tx?.id || "").replace(/-/g, "").slice(0, 10).toUpperCase();

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Lines of `text` that fit in `width`.
function wrap(ctx, text, width) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width <= width || !line) line = next;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function put(ctx, text, x, y, { size = 26, weight = 500, color = DARK, align = "left" } = {}) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(String(text ?? ""), x, y);
}

export async function drawInvoice(tx, { logoSrc = "/website/logo-original.jpg" } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);

  const cust = tx.customer || {};
  const inv = invoiceNo(tx);
  const date = tx.date ? new Date(tx.date).toLocaleString("en-IN") : "—";

  // header: logo left, "PAYMENT RECEIPT" and the bill number right
  const logo = await loadImage(logoSrc);
  if (logo && logo.width) {
    const lh = 120;
    const lw = Math.min(420, (logo.width / logo.height) * lh);
    ctx.drawImage(logo, M, 70, lw, lh);
  } else {
    put(ctx, "Nek Sathi", M, 150, { size: 52, weight: 800, color: RED });
  }
  ctx.font = `800 22px ${FONT}`;
  const badge = "PAYMENT RECEIPT";
  const bw = ctx.measureText(badge).width + 48;
  ctx.fillStyle = RED;
  roundRect(ctx, W - M - bw, 82, bw, 46, 23);
  ctx.fill();
  put(ctx, badge, W - M - bw / 2, 113, { size: 22, weight: 800, color: "#fff", align: "center" });
  put(ctx, `Bill #${inv}`, W - M, 180, { size: 40, weight: 800, align: "right" });
  ctx.fillStyle = RED;
  ctx.fillRect(M, 228, W - 2 * M, 6);

  // billed to / details
  let y = 300;
  put(ctx, "BILLED TO", M, y, { size: 22, weight: 800, color: LABEL });
  put(ctx, "DETAILS", W - M, y, { size: 22, weight: 800, color: LABEL, align: "right" });
  const left = [
    [cust.name || "Customer", 32, 800],
    [cust.phone || "", 26, 500],
    [cust.email && !String(cust.email).includes("@phone.") ? cust.email : "", 26, 500],
  ].filter(([t]) => t);
  left.forEach(([t, s, w], i) => put(ctx, t, M, y + 48 + i * 40, { size: s, weight: w }));
  const right = [
    `Date: ${date}`,
    `Status: ${String(tx.status || "").toUpperCase()}`,
    tx.number_plate ? `For: ${tx.number_plate}` : "",
  ].filter(Boolean);
  right.forEach((t, i) => put(ctx, t, W - M, y + 48 + i * 40, { size: 26, weight: 600, align: "right" }));

  // the item
  y = 300 + 48 + Math.max(left.length, right.length) * 40 + 50;
  ctx.fillStyle = "#faf0f2";
  ctx.fillRect(M, y, W - 2 * M, 64);
  put(ctx, "DESCRIPTION", M + 20, y + 42, { size: 21, weight: 800, color: LABEL });
  put(ctx, "VALIDITY", M + 700, y + 42, { size: 21, weight: 800, color: LABEL });
  put(ctx, "AMOUNT", W - M - 20, y + 42, { size: 21, weight: 800, color: LABEL, align: "right" });
  y += 64;
  ctx.font = `600 27px ${FONT}`;
  const desc = wrap(ctx, tx.title || tx.plan_name || "Nek Sathi plan", 640);
  desc.forEach((line, i) => put(ctx, line, M + 20, y + 50 + i * 38, { size: 27, weight: 600 }));
  put(ctx, tx.validity_days ? `${tx.validity_days} days` : "—", M + 700, y + 50, { size: 27 });
  put(ctx, inr(tx.amount_paise), W - M - 20, y + 50, { size: 27, weight: 700, align: "right" });
  y += 50 + (desc.length - 1) * 38 + 30;
  ctx.fillStyle = "#e9e9ee";
  ctx.fillRect(M, y, W - 2 * M, 2);

  // totals
  y += 60;
  const bx = W - M - 460;
  put(ctx, "Subtotal", bx, y, { size: 27, color: MUTED });
  put(ctx, inr(tx.amount_paise), W - M - 20, y, { size: 27, align: "right" });
  y += 30;
  ctx.fillStyle = RED;
  ctx.fillRect(bx, y, W - M - bx, 4);
  y += 54;
  put(ctx, "Total paid", bx, y, { size: 34, weight: 800 });
  put(ctx, inr(tx.amount_paise), W - M - 20, y, { size: 34, weight: 800, align: "right" });

  // payment line
  if (tx.status === "successful") {
    y += 70;
    const names = { razorpay: "Razorpay", cashfree: "Cashfree", dry: "test", free: "" };
    const pv = tx.provider in names ? names[tx.provider] : tx.provider;
    const via = pv ? ` · via ${pv}` : "";
    const line = `✓ Payment successful${tx.payment_id ? ` · Txn ID: ${tx.payment_id}` : ""}${via}`;
    ctx.font = `600 24px ${FONT}`;
    const rows = wrap(ctx, line, W - 2 * M - 48);
    const bh = 32 + rows.length * 34;
    ctx.fillStyle = "#f2fbf5";
    roundRect(ctx, M, y, W - 2 * M, bh, 16);
    ctx.fill();
    ctx.strokeStyle = "#cdeedd";
    ctx.lineWidth = 2;
    ctx.stroke();
    rows.forEach((r, i) => put(ctx, r, M + 24, y + 44 + i * 34, { size: 24, weight: 600, color: "#1b7a4b" }));
  }

  // footer
  ctx.fillStyle = "#e9e9ee";
  ctx.fillRect(M, H - 190, W - 2 * M, 2);
  put(ctx, "Thank you for choosing Nek Sathi. Har musibat mein, ek Nek Sathi.", W / 2, H - 130, { size: 24, weight: 600, color: MUTED, align: "center" });
  put(ctx, "neksathi.in · This is a computer-generated receipt.", W / 2, H - 90, { size: 22, color: MUTED, align: "center" });
  return canvas;
}

// The bill as a PDF Blob.
export async function invoicePdf(tx) {
  const canvas = await drawInvoice(tx);
  const jpeg = await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("could not draw the bill"))), "image/jpeg", 0.92));
  const bytes = new Uint8Array(jpeg.arrayBuffer ? await jpeg.arrayBuffer() : await new Response(jpeg).arrayBuffer());
  return new Blob([jpegToPdf(bytes, W, H)], { type: "application/pdf" });
}
