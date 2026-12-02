// A camera often hands over a few black frames while it starts (the sensor has
// not exposed yet). Such a frame must never be sent as "the photo".
// Returns true when the picture on `source` (canvas / video / image) is
// (almost) completely black.
export function isBlankFrame(source, w, h) {
  try {
    const sw = w || source.videoWidth || source.width;
    const sh = h || source.videoHeight || source.height;
    if (!sw || !sh) return true;
    const c = document.createElement("canvas");
    c.width = 32; c.height = 24;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, sw, sh, 0, 0, 32, 24);
    return blankPixels(ctx.getImageData(0, 0, 32, 24).data);
  } catch (_) {
    return false;   // can't read the pixels: don't block the photo
  }
}

// RGBA bytes -> true when the average brightness is near zero and nothing is lit.
export function blankPixels(data) {
  let sum = 0, max = 0, n = 0;
  for (let i = 0; i + 2 < data.length; i += 4) {
    const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sum += y; n += 1;
    if (y > max) max = y;
  }
  return n === 0 || (sum / n < 10 && max < 40);
}
