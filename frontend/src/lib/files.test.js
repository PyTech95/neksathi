// In the app, saving and sharing go through the native plugin (a download
// link and the web share sheet do nothing in Android's web view).
jest.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
jest.mock("./neknative", () => ({
  __esModule: true,
  default: {
    saveFile: jest.fn(),
    shareText: jest.fn(),
  },
}));

const NekNative = require("./neknative").default;
const { saveFile, shareText } = require("./files");

test("app: saveFile hands the bytes to the native side as base64", async () => {
  NekNative.saveFile.mockResolvedValueOnce({ uri: "content://x", name: "neksathi-qr.png", folder: "Download/Nek Sathi" });
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
  const r = await saveFile(blob, "neksathi-qr.png");
  expect(r.uri).toBe("content://x");
  const arg = NekNative.saveFile.mock.calls[0][0];
  expect(arg).toMatchObject({ name: "neksathi-qr.png", mime: "image/png", open: true, data: "AQID" });
  expect(arg.toast).toMatch(/Downloads/);
});

test("app: share opens the phone's share sheet, it does not copy", async () => {
  NekNative.shareText.mockResolvedValueOnce(undefined);
  const writeText = jest.fn();
  Object.assign(navigator, { clipboard: { writeText } });
  const r = await shareText({ title: "Nek Sathi", text: "Join me https://neksathi.in/register?ref=AB12" });
  expect(r).toBe("shared");
  expect(NekNative.shareText).toHaveBeenCalledWith(expect.objectContaining({ text: "Join me https://neksathi.in/register?ref=AB12" }));
  expect(writeText).not.toHaveBeenCalled();
});

test("an older app without the native share falls back without crashing", async () => {
  NekNative.shareText.mockRejectedValueOnce(new Error("\"NekNative.shareText()\" is not implemented on android"));
  const writeText = jest.fn(async () => undefined);
  Object.assign(navigator, { clipboard: { writeText }, share: undefined });
  const r = await shareText({ text: "hello", url: "https://neksathi.in" });
  expect(r).toBe("copied");
  expect(writeText).toHaveBeenCalledWith("hello\nhttps://neksathi.in");
});
