// What a distributor scanned or typed for a stock sticker:
//   https://neksathi.in/claim/NS-2612-000447 -> { serial: "NS-2612-000447" }
//   NS-2612-000447                          -> { serial: "NS-2612-000447" }
//   482913 (the 6-digit code on the sticker) -> { code: "482913" }
//   https://neksathi.in/scan/<id>            -> { error } (a vehicle/tag that is already set up)
//   https://neksathi.in/admin/qr?box=BX-2612-0012 -> { serial: "BX-2612-0012", box: true } (a box label)
// The server checks it again; this only gives a quick answer on the phone.
export const NOT_STOCK_TEXT = "This QR belongs to a vehicle or tag that is already set up, not to your stock. Scan a sticker from your stock.";

export function readStockQr(raw) {
  const s = String(raw || "").trim();
  if (!s) return { error: "Nothing was read. Try again." };
  const m = s.match(/\/claim\/([A-Za-z0-9][A-Za-z0-9-]{1,40})/i);
  if (m) return { serial: m[1].toUpperCase() };
  // The label on a box of packets: https://neksathi.in/admin/qr?box=BX-2612-0012 (or just BX-2612-0012).
  const b = s.match(/[?&]box=(BX-[A-Za-z0-9-]{3,30})/i) || s.match(/^(BX-[A-Za-z0-9-]{3,30})$/i);
  if (b) return { serial: b[1].toUpperCase(), box: true };
  if (/(^|\/)(scan|t|c)\/[A-Za-z0-9-]{6,}/i.test(s) && s.includes("/")) return { error: NOT_STOCK_TEXT };
  const compact = s.replace(/\s+/g, "");
  if (/^\d{6}$/.test(compact)) return { code: compact };
  if (/^[A-Za-z0-9][A-Za-z0-9-]{2,40}$/.test(compact)) return { serial: compact.toUpperCase() };
  return { error: "This QR is not a Nek Sathi sticker." };
}
