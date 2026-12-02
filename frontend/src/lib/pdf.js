// A one-page PDF that holds one JPEG picture (an A4 bill drawn on a canvas).
// Small and library-free: the JPEG goes in as is (DCTDecode), so the PDF is
// as sharp as the picture. Works the same in the browser and in the app.

const ascii = (s) => Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 0xff);

export const A4 = { w: 595.28, h: 841.89 }; // points

export function jpegToPdf(jpeg, imgW, imgH, page = A4) {
  const bytes = jpeg instanceof Uint8Array ? jpeg : new Uint8Array(jpeg);
  const parts = [];
  const offsets = [];
  let length = 0;
  const push = (b) => { const u = typeof b === "string" ? ascii(b) : b; parts.push(u); length += u.length; };
  const obj = (n, body) => { offsets[n] = length; push(`${n} 0 obj\n${body}\nendobj\n`); };

  // fit the picture on the page, keep its shape, top aligned
  const s = Math.min(page.w / imgW, page.h / imgH);
  const w = imgW * s, h = imgH * s, x = (page.w - w) / 2, y = page.h - h;
  const draw = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im0 Do Q`;

  push("%PDF-1.4\n%âãÏÓ\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.w} ${page.h}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  offsets[4] = length;
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);
  push(bytes);
  push("\nendstream\nendobj\n");
  obj(5, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);

  const xref = length;
  let table = "xref\n0 6\n0000000000 65535 f \n";
  for (let i = 1; i <= 5; i += 1) table += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  push(`${table}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
