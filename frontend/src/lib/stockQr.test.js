import { readStockQr, NOT_STOCK_TEXT } from "./stockQr";

test("a stock sticker's QR gives its serial", () => {
  expect(readStockQr("https://neksathi.in/claim/NS-2612-000447")).toEqual({ serial: "NS-2612-000447" });
  expect(readStockQr("/claim/ns-2612-000447?from=sheet")).toEqual({ serial: "NS-2612-000447" });
  expect(readStockQr(" NS-2612-000447 ")).toEqual({ serial: "NS-2612-000447" });
});

test("the 6-digit printed code is kept as a code", () => {
  expect(readStockQr("482913")).toEqual({ code: "482913" });
  expect(readStockQr("482 913")).toEqual({ code: "482913" });
});

test("other QR codes are explained, not filled in", () => {
  expect(readStockQr("https://neksathi.in/scan/0f3a9c1e-77aa-4b4b")).toEqual({ error: NOT_STOCK_TEXT });
  expect(readStockQr("https://neksathi.in/t/abcdef12")).toEqual({ error: NOT_STOCK_TEXT });
  expect(readStockQr("upi://pay?pa=shop@upi&pn=Shop").error).toMatch(/not a Nek Sathi sticker/);
  expect(readStockQr("").error).toBeTruthy();
});

test("a box label gives the box number", () => {
  expect(readStockQr("https://neksathi.in/admin/qr?box=BX-2612-0012")).toEqual({ serial: "BX-2612-0012", box: true });
  expect(readStockQr("bx-2612-0012")).toEqual({ serial: "BX-2612-0012", box: true });
});
