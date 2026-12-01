// Turn raw OCR text from a photo of an Indian number plate into a clean vehicle
// number (HR26DK8337 / 23BH1234AB). Pure functions, no camera or OCR engine
// here, so they can be unit-tested. Used by components/PlateScanner.jsx.

// Registration prefixes of the states / union territories (old and new codes).
const STATE_CODES = new Set([
  "AN", "AP", "AR", "AS", "BR", "CG", "CH", "DD", "DL", "DN", "GA", "GJ", "HP", "HR",
  "JH", "JK", "KA", "KL", "LA", "LD", "MH", "ML", "MN", "MP", "MZ", "NL", "OD", "OR",
  "PB", "PY", "RJ", "SK", "TG", "TN", "TR", "TS", "UA", "UK", "UP", "WB",
]);

// Look-alike characters OCR mixes up. Which way to fix them depends on whether
// that position of the plate must be a letter or a digit.
const TO_DIGIT = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", G: "6", T: "7", B: "8" };
const TO_LETTER = { 0: "O", 1: "I", 2: "Z", 5: "S", 6: "G", 8: "B" };

// Plate layouts, most common first. L = letter, D = digit. The running number is
// always read as 4 digits: accepting shorter ones would let a half-read plate
// (last digit cut off by the frame) pass as a valid number.
const SHAPES = [
  "LLDDLLDDDD",  // HR26DK8337
  "LLDDLDDDD",   // HR98D7949
  "LLDDLLLDDDD", // MH12ABC1234
  "LLDLLLDDDD",  // DL1CAA1111
  "LLDLLDDDD",   // DL3CA1234
  "LLDLDDDD",    // DL1A1234
  "DDLLDDDDLL",  // 23BH1234AB (Bharat series)
  "DDLLDDDDL",   // 23BH1234A
];

function coerce(win, shape) {
  let out = "";
  let fixes = 0;
  for (let i = 0; i < shape.length; i += 1) {
    const ch = win[i];
    const isLetter = ch >= "A" && ch <= "Z";
    if (shape[i] === "L") {
      if (isLetter) out += ch;
      else if (TO_LETTER[ch]) { out += TO_LETTER[ch]; fixes += 1; }
      else return null;
    } else if (!isLetter) out += ch;
    else if (TO_DIGIT[ch]) { out += TO_DIGIT[ch]; fixes += 1; }
    else return null;
  }
  return { plate: out, fixes };
}

function isPlausible(plate, shape) {
  if (shape.startsWith("DD")) return plate.slice(2, 4) === "BH";
  return STATE_CODES.has(plate.slice(0, 2));
}

// Returns { plate, fixes } for the best plate found in the text, or null.
// `fixes` = how many look-alike characters had to be corrected (0 = read as-is).
export function extractPlate(rawText) {
  const lines = String(rawText || "")
    .toUpperCase()
    .split(/[\r\n]+/)
    .map((l) => l.replace(/[^A-Z0-9]/g, ""))
    .filter(Boolean);
  if (!lines.length) return null;

  // A plate may sit on one line or be split over two (bikes, autos).
  const pool = new Set();
  lines.forEach((l, i) => {
    pool.add(l);
    if (i + 1 < lines.length) pool.add(l + lines[i + 1]);
  });
  pool.add(lines.join(""));
  // The blue "IND" badge on the left of the plate is often read as part of the text.
  [...pool].forEach((s) => { if (s.includes("IND")) pool.add(s.replace(/IND/g, "")); });
  // A zero is sometimes read twice, as "O0" or "0O".
  [...pool].forEach((s) => { if (/O0|0O/.test(s)) pool.add(s.replace(/O0|0O/g, "0")); });

  let best = null;
  pool.forEach((s) => {
    SHAPES.forEach((shape, rank) => {
      for (let i = 0; i + shape.length <= s.length; i += 1) {
        const r = coerce(s.slice(i, i + shape.length), shape);
        if (r && isPlausible(r.plate, shape)) {
          const whole = shape.length === s.length;
          const score = (whole ? 6 : 0) + shape.length * 2 - r.fixes * 25 - rank - i;
          if (!best || score > best.score) best = { plate: r.plate, fixes: r.fixes, score };
        }
      }
    });
  });
  return best ? { plate: best.plate, fixes: best.fixes } : null;
}

// Keeps the last few reads from the live camera and reports a plate only once
// the same number has been read `need` times, so one bad frame cannot fill the
// form with a wrong number.
export function createPlateVoter(need = 2, keep = 6) {
  const recent = [];
  return {
    add(plate) {
      if (!plate) return null;
      recent.push(plate);
      if (recent.length > keep) recent.shift();
      return recent.filter((p) => p === plate).length >= need ? plate : null;
    },
    reset() { recent.length = 0; },
  };
}

function smooth(arr, win) {
  const out = new Float32Array(arr.length);
  const half = Math.floor(win / 2);
  for (let i = 0; i < arr.length; i += 1) {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(arr.length - 1, i + half); k += 1) { sum += arr[k]; n += 1; }
    out[i] = sum / n;
  }
  return out;
}

// Indexes i where arr[i] >= thr, grouped into runs; runs closer than `gap` are merged.
function runs(arr, thr, gap) {
  const out = [];
  let start = -1;
  for (let i = 0; i <= arr.length; i += 1) {
    const on = i < arr.length && arr[i] >= thr;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      const last = out[out.length - 1];
      if (last && start - last[1] <= gap) last[1] = i - 1; else out.push([start, i - 1]);
      start = -1;
    }
  }
  return out;
}

// Find where the plate's characters are inside a (small, greyscale) camera crop,
// so OCR gets just the number instead of the bumper, grille and plate frame.
// Characters are dense in vertical strokes, so we look for the rows and columns
// with the most left-right brightness jumps. Works for dark-on-light and
// light-on-dark plates and for one-line and two-line plates.
// `gray` = Uint8 array of width*height. Returns { x, y, w, h } in the same pixels.
export function findTextBox(gray, width, height) {
  const full = { x: 0, y: 0, w: width, h: height };
  if (!gray || width < 16 || height < 8) return full;
  const edge = new Uint8Array(width * height);
  const rows = new Float32Array(height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      if (Math.abs(gray[i + 1] - gray[i - 1]) > 34) { edge[i] = 1; rows[y] += 1; }
    }
  }
  const rs = smooth(rows, 5);
  let peak = 0;
  let peakY = 0;
  for (let y = 0; y < height; y += 1) if (rs[y] > peak) { peak = rs[y]; peakY = y; }
  if (peak < 6) return full; // nothing that looks like text

  // Row band(s): the line holding the peak, plus a second line right above/below it.
  const bands = runs(rs, peak * 0.25, 1);
  const main = bands.find((b) => peakY >= b[0] && peakY <= b[1]);
  if (!main) return full;
  let [y0, y1] = main;
  const lineH = y1 - y0 + 1;
  bands.forEach((b) => {
    if (b === main) return;
    const gap = b[0] > y1 ? b[0] - y1 : y0 - b[1];
    const h = b[1] - b[0] + 1;
    if (gap >= 0 && gap <= lineH && h >= lineH * 0.5 && h <= lineH * 1.6) { y0 = Math.min(y0, b[0]); y1 = Math.max(y1, b[1]); }
  });

  // Column span of the characters inside that band.
  const cols = new Float32Array(width);
  for (let y = y0; y <= y1; y += 1) for (let x = 0; x < width; x += 1) cols[x] += edge[y * width + x];
  const cs = smooth(cols, 7);
  let cPeak = 0;
  for (let x = 0; x < width; x += 1) if (cs[x] > cPeak) cPeak = cs[x];
  const spans = runs(cs, cPeak * 0.12, Math.round(width * 0.1));
  if (!spans.length) return full;
  const widest = spans.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a));
  const [x0, x1] = widest;

  const padX = Math.round(lineH * 0.45);
  const padY = Math.round(lineH * 0.3);
  const bx = Math.max(0, x0 - padX);
  const by = Math.max(0, y0 - padY);
  const bw = Math.min(width, x1 + padX + 1) - bx;
  const bh = Math.min(height, y1 + padY + 1) - by;
  if (bw < width * 0.12 || bh < 6) return full;
  return { x: bx, y: by, w: bw, h: bh };
}

// Erase every ink area that touches the edge of the image.
function clearBorderInk(ink, width, height) {
  const n = width * height;
  const stack = [];
  const push = (i) => { if (ink[i] === 1) { ink[i] = 2; stack.push(i); } };
  for (let x = 0; x < width; x += 1) { push(x); push((height - 1) * width + x); }
  for (let y = 0; y < height; y += 1) { push(y * width); push(y * width + width - 1); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % width;
    if (x > 0) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (i >= width) push(i - width);
    if (i < n - width) push(i + width);
  }
}

// Turn a greyscale crop into clean black-on-white for OCR: pick the threshold
// (Otsu), make the characters the ink, then erase every ink area that touches
// the crop's edge. That removes the bumper, the plate frame and the blue IND
// strip, which OCR otherwise reads as extra letters. Black-on-white,
// black-on-yellow and yellow/white-on-dark plates all come out as black on white.
// Returns a Uint8 array (0 = ink, 255 = paper) of the same size.
export function binarizeForOcr(gray, width, height) {
  const n = width * height;
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i += 1) hist[gray[i]] += 1;
  let sum = 0;
  for (let t = 0; t < 256; t += 1) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let thr = 127;
  for (let t = 0; t < 256; t += 1) {
    wB += hist[t];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const diff = sumB / wB - (sum - sumB) / wF;
    const between = wB * wF * diff * diff;
    if (between > best) { best = between; thr = t; }
  }
  // Which side is the characters? Look only at the middle of the crop, where the
  // plate is: there the plate background is the majority and the characters the
  // minority. (The edges may be all bumper, which would fool a whole-image count.)
  const x0 = Math.floor(width * 0.15);
  const x1 = Math.ceil(width * 0.85);
  const y0 = Math.floor(height * 0.2);
  const y1 = Math.ceil(height * 0.8);
  let dark = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (gray[y * width + x] <= thr) dark += 1;
  const lightText = dark > ((x1 - x0) * (y1 - y0)) / 2;

  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) ink[i] = (gray[i] <= thr) !== lightText ? 1 : 0;
  clearBorderInk(ink, width, height);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) out[i] = ink[i] === 1 ? 0 : 255;
  return out;
}
