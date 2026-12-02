import { jpegToPdf } from "./pdf";

const text = (u) => Array.from(u, (b) => String.fromCharCode(b)).join("");

test("one-page PDF with the picture and a correct cross-reference table", () => {
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const pdf = jpegToPdf(jpeg, 1240, 1754);
  const s = text(pdf);
  expect(s.startsWith("%PDF-1.4")).toBe(true);
  expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
  expect(s).toContain("/Width 1240 /Height 1754");
  expect(s).toContain(`/Length ${jpeg.length}`);
  // every xref entry points at the start of its object
  const xrefAt = Number(s.match(/startxref\n(\d+)/)[1]);
  expect(s.slice(xrefAt, xrefAt + 4)).toBe("xref");
  const rows = s.slice(xrefAt).split("\n").slice(3, 8);
  rows.forEach((row, i) => {
    const off = Number(row.slice(0, 10));
    expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
  });
  // the JPEG bytes are inside unchanged
  const at = s.indexOf("stream\n", s.indexOf("4 0 obj")) + 7;
  expect(Array.from(pdf.slice(at, at + jpeg.length))).toEqual(Array.from(jpeg));
});
