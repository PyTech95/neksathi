// Download a file and share a link, the same way on the website and in the app.
//
// Inside the Android app a download link (<a download>) does nothing and the
// web share sheet does not exist, so the app's own native code saves the file
// in Downloads/Nek Sathi (and opens it) and shows the phone's share sheet.
// On the website the browser does it as usual.
import { Capacitor } from "@capacitor/core";
import NekNative from "./neknative";

const isNative = () => { try { return Capacitor.isNativePlatform(); } catch { return false; } };
const hindi = () => { try { return localStorage.getItem("nk_lang") === "hi"; } catch { return false; } };
const unsupported = (e) => /not implemented|unimplemented/i.test(String(e?.message || e?.code || ""));

export class UpdateAppError extends Error {
  constructor() {
    super(hindi() ? "फ़ाइल सेव करने के लिए Nek Sathi ऐप अपडेट करें।" : "Please update the Nek Sathi app to save files.");
    this.name = "UpdateAppError";
  }
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error || new Error("read failed"));
    r.readAsDataURL(blob);
  });
}

async function toBlob(src, mime) {
  if (src instanceof Blob) return src;
  if (src instanceof Uint8Array || src instanceof ArrayBuffer) return new Blob([src], { type: mime || "application/octet-stream" });
  if (typeof src === "string") return (await fetch(src)).blob();     // data: URL or blob: URL
  throw new Error("Nothing to save");
}

// Save a file (Blob, bytes, or a data:/blob: URL) under `name`.
// App: Downloads/Nek Sathi, a "Saved" message, and the file opens (open:false to skip).
// Website: the browser's normal download.
export async function saveFile(src, name, { mime, open = true } = {}) {
  const blob = await toBlob(src, mime);
  const type = mime || blob.type || "application/octet-stream";
  if (isNative()) {
    const data = await blobToBase64(blob);
    try {
      return await NekNative.saveFile({
        data, name, mime: type, open,
        toast: hindi() ? "Downloads › Nek Sathi में सेव हो गया" : "Saved in Downloads › Nek Sathi",
      });
    } catch (e) {
      if (unsupported(e)) throw new UpdateAppError();
      throw e;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { name };
}

// The phone's share sheet for a message and/or link. Returns "shared",
// "cancelled" or "copied" (no share sheet: the text was copied instead).
// The phone's share sheet with a file (a poster, a bill). In a browser that
// cannot share files the file is saved instead. Returns "shared" or "saved".
export async function shareFile(src, name, { mime, text = "", title = "Nek Sathi" } = {}) {
  const blob = await toBlob(src, mime);
  const type = mime || blob.type || "application/octet-stream";
  if (isNative()) {
    try {
      await NekNative.shareFile({ data: await blobToBase64(blob), name, mime: type, text, title: hindi() ? "शेयर करें" : "Share" });
      return "shared";
    } catch (e) {
      if (String(e?.code || e?.message || "").match(/UNIMPLEMENTED|not implemented/i)) throw new UpdateAppError();
      throw e;
    }
  }
  try {
    const file = new File([blob], name, { type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text, title }); return "shared"; }
  } catch (e) { if (e?.name === "AbortError") return "shared"; }
  await saveFile(blob, name, { mime: type, open: false });
  return "saved";
}

export async function shareText({ title = "Nek Sathi", text = "", url = "" } = {}) {
  const full = [text, url && !text.includes(url) ? url : ""].filter(Boolean).join("\n");
  if (isNative()) {
    try {
      await NekNative.shareText({ text: full, subject: title, title: hindi() ? "शेयर करें" : "Share" });
      return "shared";
    } catch (e) {
      if (!unsupported(e)) throw e;      // an older app: fall through to the web way
    }
  }
  if (typeof navigator !== "undefined" && navigator.share) {
    try {
      await navigator.share(url ? { title, text, url } : { title, text: full });
      return "shared";
    } catch (e) {
      if (e?.name === "AbortError") return "cancelled";
    }
  }
  try { await navigator.clipboard.writeText(full); return "copied"; } catch { return "failed"; }
}
