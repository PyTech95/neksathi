// Reads the text of a paper's photo ON THE PHONE (no key, no cost per photo) and
// finds its end date. It uses the same reader as the number-plate scanner, served
// from our own /ocr/ folder and loaded only when a photo is added.
import { findExpiry } from "@/lib/paperDate";

const OCR_BASE = `${window.location.origin}/ocr/`;
let scriptPromise = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = `${OCR_BASE}tesseract.min.js`; s.async = true;
      s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error("reader failed to load")));
      s.onerror = () => { scriptPromise = null; reject(new Error("reader failed to load")); };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

// photo: a data URL. Gives { date, sure } or null when no date could be read.
// Never throws; gives up after `timeoutMs` (an old phone, a huge photo).
export async function readPaperDate(photo, timeoutMs = 45000) {
  let worker = null;
  const work = (async () => {
    const T = await loadTesseract();
    worker = await T.createWorker("eng", 1, {
      workerPath: `${OCR_BASE}worker.min.js`, corePath: `${OCR_BASE}tesseract-core-lstm.wasm.js`,
      langPath: OCR_BASE.replace(/\/$/, ""), gzip: true, workerBlobURL: false,
    });
    await worker.setParameters({ tessedit_pageseg_mode: T.PSM.SPARSE_TEXT, user_defined_dpi: "200" });
    const r = await worker.recognize(photo);
    return findExpiry(r?.data?.text || "");
  })();
  let timer = null;
  try {
    return await Promise.race([work, new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })]);
  } catch { return null; }
  finally { clearTimeout(timer); work.catch(() => {}).finally(() => { try { worker?.terminate(); } catch { /* gone */ } }); }
}
