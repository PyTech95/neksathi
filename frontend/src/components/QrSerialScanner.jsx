import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Html5QrcodeSupportedFormats } from "html5-qrcode";
import { ZXingHtml5QrcodeDecoder } from "html5-qrcode/esm/zxing-html5-qrcode-decoder";
import { QrCode, X, Loader2, ImageUp, Flashlight, FlashlightOff, Camera } from "lucide-react";
import CameraProblem from "@/components/CameraProblem";
import { openCamera, videoTrack, canTorch, setTorch, keepFocus, cameraProblem } from "@/lib/camera";
import { readStockQr } from "@/lib/stockQr";

// Camera reader for the QR on a stock sticker (distributor → Activate a QR).
// Calls onDetected("NS-2612-000447") — or the 6-digit code when that is all the
// QR holds — as soon as a stock sticker is read. Other QR codes are explained
// and the camera keeps looking. "Take a photo" reads a still photo instead.
//
// Each picture is read at full camera resolution (not a shrunken copy), so the
// QR does not have to fill the screen: the phone's own QR reader is used where
// there is one, otherwise the ZXing reader that ships with the app.

const QUIET = { log() {}, warn() {}, logError() {}, logErrors() {} };
let zxingReader = null;
const zxing = () => zxingReader || (zxingReader = new ZXingHtml5QrcodeDecoder([Html5QrcodeSupportedFormats.QR_CODE], false, QUIET));

let nativeReaderP = null;
function nativeReader() {
  if (!nativeReaderP) {
    nativeReaderP = (async () => {
      try {
        if (typeof window === "undefined" || !("BarcodeDetector" in window)) return null;
        const formats = await window.BarcodeDetector.getSupportedFormats();
        return formats.includes("qr_code") ? new window.BarcodeDetector({ formats: ["qr_code"] }) : null;
      } catch { return null; }
    })();
  }
  return nativeReaderP;
}

// Draw part of the picture onto the canvas (at most `max` pixels on the long side) and read it with ZXing.
function zxingRead(source, canvas, x, y, w, h, max) {
  const k = Math.min(1, max / Math.max(w, h));
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, x, y, w, h, 0, 0, canvas.width, canvas.height);
  try { return zxing().decode(canvas).text || null; } catch { return null; }
}

// One attempt on a video frame or a photo. `wide` also tries the whole picture.
async function readQr(source, W, H, canvas, wide) {
  const native = await nativeReader();
  if (native) {
    try {
      const found = await native.detect(source);
      if (found && found[0] && found[0].rawValue) return found[0].rawValue;
    } catch { /* fall back to ZXing */ }
  }
  const side = Math.round(Math.min(W, H) * 0.85);   // the square in the middle, where the QR is held
  const text = zxingRead(source, canvas, (W - side) / 2, (H - side) / 2, side, side, 800);
  if (text || !wide) return text;
  return zxingRead(source, canvas, 0, 0, W, H, 1100);
}

export default function QrSerialScanner({ onDetected, onCancel }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const aliveRef = useRef(true);
  const doneRef = useRef(false);
  const timerRef = useRef(null);
  const runRef = useRef(0);
  const fileRef = useRef(null);
  const canvasRef = useRef(null);
  const tickRef = useRef(0);
  const [cam, setCam] = useState("starting");    // starting | live | paused | problem
  const [camProblem, setCamProblem] = useState(null);
  const [notice, setNotice] = useState("");
  const [torch, setTorchState] = useState({ ok: false, on: false });
  const [photoBusy, setPhotoBusy] = useState(false);
  if (!canvasRef.current) canvasRef.current = document.createElement("canvas");

  const stopCamera = useCallback(() => {
    clearTimeout(timerRef.current);
    try { streamRef.current && streamRef.current.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
    streamRef.current = null;
    if (videoRef.current) { try { videoRef.current.srcObject = null; } catch { /* noop */ } }
  }, []);

  const handle = useCallback((text) => {
    if (doneRef.current || !aliveRef.current || !text) return;
    const r = readStockQr(text);
    if (r.error) { setNotice(r.error); return; }
    doneRef.current = true;
    stopCamera();
    onDetected(r.serial || r.code);
  }, [onDetected, stopCamera]);

  // Live loop: read the picture again and again until a QR is found.
  const loop = useCallback(async (run) => {
    if (!aliveRef.current || doneRef.current || run !== runRef.current) return;
    const v = videoRef.current;
    if (v && streamRef.current && v.videoWidth > 0 && v.readyState >= 2) {
      tickRef.current += 1;
      const text = await readQr(v, v.videoWidth, v.videoHeight, canvasRef.current, tickRef.current % 3 === 0).catch(() => null);
      if (!aliveRef.current || run !== runRef.current) return;
      if (text) handle(text);
      if (doneRef.current) return;
    }
    timerRef.current = setTimeout(() => loop(run), 120);
  }, [handle]);

  const startCamera = useCallback(async () => {
    runRef.current += 1;
    const run = runRef.current;
    stopCamera();
    if (!aliveRef.current || doneRef.current) return;
    setCamProblem(null); setNotice(""); setTorchState({ ok: false, on: false }); setCam("starting");
    try {
      const stream = await openCamera();
      if (!aliveRef.current || doneRef.current || run !== runRef.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; try { await videoRef.current.play(); } catch { /* autoplay */ } }
      const track = videoTrack(stream);
      keepFocus(track);
      setTorchState({ ok: canTorch(track), on: false });
      setCam("live");
      loop(run);
    } catch (e) {
      if (!aliveRef.current || run !== runRef.current) return;
      setCamProblem(cameraProblem(e)); setCam("problem");
    }
  }, [stopCamera, loop]);

  useEffect(() => {
    aliveRef.current = true;
    startCamera();
    return () => { aliveRef.current = false; runRef.current += 1; stopCamera(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Closing the photo picker without a photo turns the camera back on.
  useEffect(() => {
    const el = fileRef.current;
    if (!el) return undefined;
    const back = () => { if (aliveRef.current && !doneRef.current) startCamera(); };
    el.addEventListener("cancel", back);
    return () => el.removeEventListener("cancel", back);
  }, [startCamera]);

  const toggleTorch = async () => {
    const track = videoTrack(streamRef.current);
    if (!track) return;
    const on = !torch.on;
    try { await setTorch(track, on); setTorchState({ ok: true, on }); } catch { setTorchState({ ok: false, on: false }); }
  };

  // The phone's camera app cannot open while this screen holds the camera.
  const beforePhoto = () => { if (cam === "live" || cam === "starting") { runRef.current += 1; stopCamera(); setCam("paused"); } };

  const onPhoto = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setPhotoBusy(true); setNotice("");
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const text = await readQr(img, img.naturalWidth, img.naturalHeight, canvasRef.current, true);
      if (text) handle(text);
      else if (aliveRef.current) setNotice("No QR was found in that photo. Hold the phone closer so the QR is big and sharp, and try again.");
    } catch {
      if (aliveRef.current) setNotice("That photo could not be opened. Try again.");
    } finally {
      URL.revokeObjectURL(url);
      if (aliveRef.current) setPhotoBusy(false);
    }
  };

  const close = () => { aliveRef.current = false; runRef.current += 1; stopCamera(); onCancel(); };

  const photoButton = (
    <label className="btn btn-ghost btn-sm" style={{ cursor: photoBusy ? "wait" : "pointer" }} onClick={beforePhoto} data-testid="qr-serial-photo">
      {photoBusy ? <Loader2 size={15} className="spin" /> : <ImageUp size={15} />} Take a photo
      <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={onPhoto} disabled={photoBusy} style={{ display: "none" }} data-testid="qr-serial-photo-input" />
    </label>
  );
  const showStage = cam === "starting" || cam === "live";

  return createPortal(
    <div className="cam-overlay" data-testid="qr-serial-scanner">
      <div className="cam-shell">
        <div className="cam-top">
          <span className="chip"><QrCode size={13} /> Scan the sticker's QR</span>
          <button type="button" className="cam-x" onClick={close} aria-label="Close scanner" data-testid="qr-serial-cancel"><X size={20} /></button>
        </div>

        {cam === "problem" && camProblem ? (
          <CameraProblem problem={camProblem} onRetry={startCamera} testid="qr-serial">{photoButton}</CameraProblem>
        ) : cam === "paused" ? (
          <div className="cam-err">
            <p style={{ fontSize: 14, color: "#fff" }}>{photoBusy ? "Reading the photo…" : "The camera is off while you take a photo."}</p>
            <div style={{ display: "flex", gap: 10, marginTop: 14, justifyContent: "center", flexWrap: "wrap" }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={startCamera} disabled={photoBusy} data-testid="qr-serial-camera-on"><Camera size={15} /> Turn the camera on</button>
              {photoButton}
            </div>
          </div>
        ) : null}

        {/* The camera view stays in the page (hidden when not in use) so it is ready again at once. */}
        <div style={{ display: showStage ? "block" : "none" }}>
          <div className="cam-stage" style={{ aspectRatio: "4 / 3" }} data-testid="qr-serial-view">
            <video ref={videoRef} playsInline muted autoPlay className="cam-video" />
            {/* Guide square: hold the QR here. */}
            <div style={{ position: "absolute", left: "50%", top: "50%", height: "72%", aspectRatio: "1", transform: "translate(-50%, -50%)", border: "2px solid #fff", borderRadius: 14, boxShadow: "0 0 0 2000px rgba(0,0,0,.35)", pointerEvents: "none" }} />
            {cam !== "live" && <div className="cam-loading"><Loader2 size={30} className="spin" /></div>}
          </div>
          <p className="muted center" style={{ fontSize: 13, margin: "12px 0 4px", color: "#c9cad6" }}>
            Hold the QR on the sticker inside the square. The serial fills in by itself.
          </p>
          <div style={{ display: "flex", gap: 10, marginTop: 8, justifyContent: "center", flexWrap: "wrap" }}>
            {torch.ok && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={toggleTorch} aria-pressed={torch.on} data-testid="qr-serial-torch">
                {torch.on ? <FlashlightOff size={15} /> : <Flashlight size={15} />} {torch.on ? "Light off" : "Light on"}
              </button>
            )}
            {photoButton}
          </div>
        </div>

        {notice && <p style={{ color: "#ff8fa3", fontSize: 13, textAlign: "center", marginTop: 10, lineHeight: 1.45 }} data-testid="qr-serial-notice">{notice}</p>}
        <p className="muted center" style={{ fontSize: 11, marginTop: 10, color: "#9a9bb0" }}>You can also close this and type the serial or the 6-digit code printed on the sticker.</p>
      </div>
    </div>,
    document.body
  );
}
