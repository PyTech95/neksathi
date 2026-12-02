import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ScanLine, X, Loader2, Check, ImageUp, Camera, Flashlight, FlashlightOff } from "lucide-react";
import CameraProblem from "@/components/CameraProblem";
import { openCamera, videoTrack, canTorch, setTorch, keepFocus, cameraProblem } from "@/lib/camera";
import { extractPlate, createPlateVoter, findTextBox, binarizeForOcr } from "@/lib/plateOcr";

// Camera scanner that reads a vehicle number plate ON THE DEVICE (no API key, no
// per-scan cost). The OCR engine is Tesseract, served from our own /ocr/ folder
// (frontend/public/ocr) and only downloaded the first time a scan is opened.
// Calls onDetected("HR26DK8337") once the same number has been read twice.

const OCR_BASE = `${window.location.origin}/ocr/`;
const GUIDE_W = 0.88;     // guide box width, as a share of the viewfinder width
const GUIDE_RATIO = 2.1;  // guide box width / height (fits one- and two-line plates)
const SMALL_W = 240;      // working width used to locate the characters
const OCR_W = 640;        // width of the cleaned-up image handed to OCR
const PAD = 24;           // white margin around it (OCR reads better with one)

let scriptPromise = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = `${OCR_BASE}tesseract.min.js`;
      s.async = true;
      s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error("reader failed to load")));
      s.onerror = () => { scriptPromise = null; reject(new Error("reader failed to load")); };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

async function createReader() {
  const T = await loadTesseract();
  const worker = await T.createWorker("eng", 1, {
    workerPath: `${OCR_BASE}worker.min.js`,
    // One engine build that runs on every phone (no SIMD needed). A plate is a
    // tiny image, so the faster SIMD builds are not worth another 8 MB of app size.
    corePath: `${OCR_BASE}tesseract-core-lstm.wasm.js`,
    langPath: OCR_BASE.replace(/\/$/, ""),
    gzip: true,
    workerBlobURL: false,
  });
  await worker.setParameters({
    tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
    tessedit_pageseg_mode: T.PSM.SINGLE_BLOCK,
    user_defined_dpi: "150",
  });
  return worker;
}

function toGray(ctx, w, h) {
  const { data } = ctx.getImageData(0, 0, w, h);
  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
  return gray;
}

// source = <video> or <img>; crop = the guide box in the source's own pixels.
// Locates the characters, cleans the image up and runs OCR on just that part.
async function readPlate(worker, source, crop, canvases) {
  const { small, work, out } = canvases;
  const sh = Math.max(8, Math.round((SMALL_W * crop.h) / crop.w));
  small.width = SMALL_W; small.height = sh;
  const sctx = small.getContext("2d", { willReadFrequently: true });
  sctx.drawImage(source, crop.x, crop.y, crop.w, crop.h, 0, 0, SMALL_W, sh);
  const box = findTextBox(toGray(sctx, SMALL_W, sh), SMALL_W, sh);

  const f = crop.w / SMALL_W;
  const oh = Math.max(16, Math.min(520, Math.round((OCR_W * box.h) / box.w)));
  work.width = OCR_W; work.height = oh;
  const wctx = work.getContext("2d", { willReadFrequently: true });
  wctx.drawImage(source, crop.x + box.x * f, crop.y + box.y * f, box.w * f, box.h * f, 0, 0, OCR_W, oh);
  const clean = binarizeForOcr(toGray(wctx, OCR_W, oh), OCR_W, oh);

  out.width = OCR_W + PAD * 2; out.height = oh + PAD * 2;
  const octx = out.getContext("2d");
  octx.fillStyle = "#fff";
  octx.fillRect(0, 0, out.width, out.height);
  const img = octx.createImageData(OCR_W, oh);
  for (let i = 0, p = 0; i < clean.length; i += 1, p += 4) { img.data[p] = clean[i]; img.data[p + 1] = clean[i]; img.data[p + 2] = clean[i]; img.data[p + 3] = 255; }
  octx.putImageData(img, PAD, PAD);

  const { data } = await worker.recognize(out);
  return extractPlate(data.text);
}

export default function PlateScanner({ onDetected, onCancel }) {
  const videoRef = useRef(null);
  const stageRef = useRef(null);
  const streamRef = useRef(null);
  const workerRef = useRef(null);
  const aliveRef = useRef(true);
  const timerRef = useRef(null);
  const canvasesRef = useRef(null);
  const fileRef = useRef(null);
  const camRunRef = useRef(0);
  const voterRef = useRef(createPlateVoter(2));
  const [cam, setCam] = useState("starting");    // starting | live | paused | problem
  const [camProblem, setCamProblem] = useState(null);
  const [engineReady, setEngineReady] = useState(false);
  const [engineErr, setEngineErr] = useState("");
  const [guess, setGuess] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoMsg, setPhotoMsg] = useState("");
  const [torch, setTorchState] = useState({ ok: false, on: false });

  if (!canvasesRef.current) {
    canvasesRef.current = { small: document.createElement("canvas"), work: document.createElement("canvas"), out: document.createElement("canvas") };
  }

  const stopCamera = useCallback(() => {
    try { streamRef.current && streamRef.current.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
    streamRef.current = null;
    if (videoRef.current) { try { videoRef.current.srcObject = null; } catch { /* noop */ } }
  }, []);

  const stopAll = useCallback(() => {
    aliveRef.current = false;
    clearTimeout(timerRef.current);
    stopCamera();
    const w = workerRef.current;
    workerRef.current = null;
    if (w) { try { w.terminate(); } catch { /* noop */ } }
  }, [stopCamera]);

  const finish = useCallback((plate) => { stopAll(); onDetected(plate); }, [stopAll, onDetected]);
  const cancel = useCallback(() => { stopAll(); onCancel(); }, [stopAll, onCancel]);

  const startCamera = useCallback(async () => {
    camRunRef.current += 1;
    const run = camRunRef.current;
    stopCamera();
    setCamProblem(null); setTorchState({ ok: false, on: false }); setCam("starting");
    try {
      const stream = await openCamera();
      if (!aliveRef.current || run !== camRunRef.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; try { await videoRef.current.play(); } catch { /* autoplay */ } }
      const track = videoTrack(stream);
      keepFocus(track);
      setTorchState({ ok: canTorch(track), on: false });
      setCam("live");
    } catch (e) {
      if (!aliveRef.current || run !== camRunRef.current) return;
      setCamProblem(cameraProblem(e)); setCam("problem");
    }
  }, [stopCamera]);

  // Live loop: read the guide box, one frame after another, until the same
  // number comes back twice.
  const tick = useCallback(async () => {
    if (!aliveRef.current) return;
    const v = videoRef.current;
    const stage = stageRef.current;
    const worker = workerRef.current;
    if (v && stage && worker && streamRef.current && v.videoWidth > 0 && v.readyState >= 2) {
      const { width: cw, height: ch } = stage.getBoundingClientRect();
      if (cw > 0 && ch > 0) {
        const scale = Math.max(cw / v.videoWidth, ch / v.videoHeight); // object-fit: cover
        const gw = cw * GUIDE_W;
        const gh = gw / GUIDE_RATIO;
        const crop = { w: gw / scale, h: gh / scale };
        crop.x = (v.videoWidth - crop.w) / 2;
        crop.y = (v.videoHeight - crop.h) / 2;
        let res = null;
        try { res = await readPlate(worker, v, crop, canvasesRef.current); } catch { /* skip this frame */ }
        if (!aliveRef.current) return;
        if (res) {
          setGuess(res.plate);
          const sure = voterRef.current.add(res.plate);
          if (sure) { finish(sure); return; }
        }
      }
    }
    timerRef.current = setTimeout(tick, 160);
  }, [finish]);

  useEffect(() => {
    aliveRef.current = true;
    startCamera();
    createReader()
      .then((w) => {
        if (!aliveRef.current) { w.terminate(); return; }
        workerRef.current = w; setEngineReady(true); tick();
      })
      .catch(() => { if (aliveRef.current) setEngineErr("The plate reader could not load. Check the internet connection and try again, or type the number."); });
    return stopAll;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Closing the photo picker without a photo turns the camera back on.
  useEffect(() => {
    const el = fileRef.current;
    if (!el) return undefined;
    const back = () => { if (aliveRef.current) startCamera(); };
    el.addEventListener("cancel", back);
    return () => el.removeEventListener("cancel", back);
  }, [startCamera, engineErr]);

  const toggleTorch = async () => {
    const track = videoTrack(streamRef.current);
    if (!track) return;
    const on = !torch.on;
    try { await setTorch(track, on); setTorchState({ ok: true, on }); } catch { setTorchState({ ok: false, on: false }); }
  };

  // The phone's camera app cannot open while this screen holds the camera.
  const beforePhoto = () => { if (cam === "live" || cam === "starting") { camRunRef.current += 1; stopCamera(); setCam("paused"); } };

  // Read one photo (sharper than a video frame; also the way in when the live camera does not open).
  const onPhoto = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file || !workerRef.current) return;
    setPhotoBusy(true); setPhotoMsg("");
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const W = img.naturalWidth;
      const H = img.naturalHeight;
      // Whole photo first, then the middle of it (plate small in the frame).
      const crops = [{ x: 0, y: 0, w: W, h: H }, { x: W * 0.15, y: H * 0.25, w: W * 0.7, h: H * 0.5 }];
      let found = null;
      for (const c of crops) {
        // eslint-disable-next-line no-await-in-loop
        found = await readPlate(workerRef.current, img, c, canvasesRef.current).catch(() => null);
        if (found) break;
      }
      if (found) setGuess(found.plate);
      else setPhotoMsg("Could not read a number in that photo. Go closer, keep the plate straight and fill the photo with it, then try again.");
    } catch {
      setPhotoMsg("That photo could not be opened. Try again.");
    } finally {
      URL.revokeObjectURL(url);
      if (aliveRef.current) setPhotoBusy(false);
    }
  };

  const photoButton = (
    <label className="btn btn-ghost btn-sm" style={{ cursor: engineReady ? "pointer" : "not-allowed", opacity: engineReady ? 1 : 0.6 }} onClick={engineReady ? beforePhoto : undefined} data-testid="plate-scan-photo">
      {photoBusy ? <Loader2 size={15} className="spin" /> : <ImageUp size={15} />} Take a photo
      <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={onPhoto} disabled={!engineReady || photoBusy} style={{ display: "none" }} />
    </label>
  );
  const showStage = !engineErr && (cam === "starting" || cam === "live");

  // Rendered into <body>: the form cards use backdrop-filter, which would
  // otherwise trap this full-screen overlay inside the card.
  return createPortal(
    <div className="cam-overlay" data-testid="plate-scanner">
      <div className="cam-shell">
        <div className="cam-top">
          <span className="chip"><ScanLine size={13} /> Scan number plate</span>
          <button type="button" className="cam-x" onClick={cancel} aria-label="Close scanner" data-testid="plate-scan-cancel"><X size={20} /></button>
        </div>

        {engineErr ? (
          <div className="cam-err">
            <p style={{ fontSize: 14, color: "#fff" }}>{engineErr}</p>
            <button type="button" className="btn btn-primary btn-sm" style={{ marginTop: 14 }} onClick={cancel}>Type the number</button>
          </div>
        ) : cam === "problem" && camProblem ? (
          <>
            <CameraProblem problem={camProblem} onRetry={startCamera} testid="plate-scan">{photoButton}</CameraProblem>
            {!engineReady && <p className="muted center" style={{ fontSize: 12, marginTop: 4, color: "#c9cad6" }}>Getting the reader ready…</p>}
          </>
        ) : cam === "paused" ? (
          <div className="cam-err">
            <p style={{ fontSize: 14, color: "#fff" }}>{photoBusy ? "Reading the photo…" : "The camera is off while you take a photo."}</p>
            <div style={{ display: "flex", gap: 10, marginTop: 14, justifyContent: "center", flexWrap: "wrap" }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={startCamera} disabled={photoBusy} data-testid="plate-scan-camera-on"><Camera size={15} /> Turn the camera on</button>
              {photoButton}
            </div>
          </div>
        ) : null}

        {/* The camera view stays in the page (hidden when not in use) so it is ready again at once. */}
        <div style={{ display: showStage ? "block" : "none" }}>
          <div className="cam-stage" ref={stageRef} style={{ aspectRatio: "4 / 3" }}>
            <video ref={videoRef} playsInline muted autoPlay className="cam-video" />
            {/* Guide box: only what is inside it is read. */}
            <div style={{ position: "absolute", left: "50%", top: "50%", width: `${GUIDE_W * 100}%`, aspectRatio: `${GUIDE_RATIO}`, transform: "translate(-50%, -50%)", border: "2px solid #fff", borderRadius: 12, boxShadow: "0 0 0 2000px rgba(0,0,0,.45)", pointerEvents: "none" }} />
            {(cam !== "live" || !engineReady) && <div className="cam-loading"><Loader2 size={30} className="spin" /></div>}
          </div>
          <p className="muted center" style={{ fontSize: 13, margin: "12px 0 4px", color: "#c9cad6" }}>
            {engineReady ? "Hold the number plate inside the box. The number fills in by itself." : "Getting the reader ready…"}
          </p>
          <div style={{ display: "flex", gap: 10, marginTop: 8, justifyContent: "center", flexWrap: "wrap" }}>
            {torch.ok && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={toggleTorch} aria-pressed={torch.on} data-testid="plate-scan-torch">
                {torch.on ? <FlashlightOff size={15} /> : <Flashlight size={15} />} {torch.on ? "Light off" : "Light on"}
              </button>
            )}
            {photoButton}
          </div>
        </div>

        {photoMsg && <p style={{ color: "#ff8fa3", fontSize: 13, textAlign: "center", marginTop: 8 }} data-testid="plate-scan-photo-error">{photoMsg}</p>}

        {guess && (
          <div style={{ textAlign: "center", marginTop: 10 }}>
            <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: 2, color: "#fff" }} data-testid="plate-scan-guess">{guess}</div>
            <button type="button" className="btn btn-primary btn-sm" style={{ marginTop: 8 }} onClick={() => finish(guess)} data-testid="plate-scan-use"><Check size={15} /> Use this number</button>
          </div>
        )}
        <p className="muted center" style={{ fontSize: 11, marginTop: 10, color: "#9a9bb0" }}>Always check the number against the plate. You can correct it after scanning.</p>
      </div>
    </div>,
    document.body
  );
}
