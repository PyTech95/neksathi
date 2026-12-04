// What the phone records when a crash is detected, and how it is sent.
//
// A WebView can open only one camera at a time, so the two cameras are recorded
// one after the other: the back camera first (the road, the other vehicle), then
// the front camera (the person). Together about 15 seconds.
//
// Recording starts the moment a crash is suspected, while the "I'm OK" countdown
// runs. "I'm OK" cancels it and nothing is kept. Only when the SOS is really sent
// are the clips sent too, tied to that SOS, for the family and the Super Admin.

export const CRASH_CLIPS = [
  { camera: "back", facingMode: "environment", seconds: 8 },
  { camera: "front", facingMode: "user", seconds: 7 },
];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Starts recording at once. Returns { done, cancel }:
//   done   -> Promise of the clips that were recorded: [{camera, video_base64, duration_ms}]
//             (empty after cancel(), or when no camera could be used)
//   cancel -> stop now and keep nothing
// record({seconds, facingMode, control}) does one clip and resolves {video_base64, duration_ms} or null.
// onStep tells the screen what is happening: {camera, state: "recording" | "done" | "failed"} and, at
// the end, {state: "finished", clips: n}.
export function startCrashRecording({ record, clips = CRASH_CLIPS, onStep, pauseMs = 350 } = {}) {
  const control = { cancelled: false, stop: null };
  const tell = (step) => { try { if (onStep) onStep(step); } catch (_) { /* the screen is gone: fine */ } };
  const done = (async () => {
    const got = [];
    for (let i = 0; i < clips.length; i += 1) {
      const c = clips[i];
      if (control.cancelled) break;
      if (i > 0 && pauseMs) await wait(pauseMs);            // let the first camera close before the second opens
      if (control.cancelled) break;
      tell({ camera: c.camera, state: "recording", seconds: c.seconds });
      let out = null;
      try { out = await record({ seconds: c.seconds, facingMode: c.facingMode, control }); } catch (_) { out = null; }
      if (control.cancelled) break;
      if (out && out.video_base64) {
        got.push({ camera: c.camera, video_base64: out.video_base64, duration_ms: out.duration_ms || c.seconds * 1000 });
        tell({ camera: c.camera, state: "done" });
      } else tell({ camera: c.camera, state: "failed" });
    }
    if (control.cancelled) return [];
    tell({ state: "finished", clips: got.length });
    return got;
  })();
  return {
    done,
    cancel() { control.cancelled = true; try { if (control.stop) control.stop(); } catch (_) { /* nothing to stop */ } },
  };
}

export function splitChunks(text, size = 180000) {
  const out = [];
  for (let i = 0; i < (text || "").length; i += size) out.push(text.slice(i, i + size));
  return out;
}

// Sends one clip in small pieces. A server in front of the app can refuse a big
// upload in one go; small pieces always pass, and a piece that fails is tried again.
// post(path, body) must resolve the answer's data.
export async function uploadClip(post, clip, { sosEventId, latitude, longitude, chunkSize = 180000, tries = 3 } = {}) {
  const parts = splitChunks(clip.video_base64, chunkSize);
  if (!parts.length) return null;
  const again = async (fn) => {
    let last;
    for (let n = 0; n < tries; n += 1) {
      try { return await fn(); } catch (e) { last = e; await wait(600 * (n + 1)); }
    }
    throw last;
  };
  const init = await again(() => post("/user/sos-video/init", {
    total_chunks: parts.length, duration_ms: clip.duration_ms, latitude, longitude,
    sos_event_id: sosEventId, camera: clip.camera, source: "crash",
  }));
  for (let i = 0; i < parts.length; i += 1) {
    await again(() => post("/user/sos-video/chunk", { upload_id: init.upload_id, index: i, data_base64: parts[i] }));
  }
  return again(() => post("/user/sos-video/complete", { upload_id: init.upload_id }));
}

// A line for the countdown screen.
export function recordingLine(step) {
  if (!step) return "";
  if (step.state === "finished") return step.clips > 0 ? "Video recorded. It goes with the SOS." : "The camera could not be used. The SOS goes without a video.";
  const cam = step.camera === "front" ? "front camera" : "back camera";
  if (step.state === "recording") return `Recording video: ${cam}`;
  if (step.state === "failed") return `The ${cam} could not be used.`;
  return `Recorded: ${cam}`;
}

// A stored clip ("data:video/webm;base64,AAAA", an older "data:video/webm;codecs=vp8,opus;base64,AAAA",
// or bare base64) as its kind and its base64 text, so it can be played from memory.
export function videoParts(stored) {
  const text = String(stored || "");
  const at = text.indexOf(";base64,");
  if (text.startsWith("data:") && at > 0) {
    const kind = text.slice(5, at).split(";")[0].split(",")[0].trim();
    return { mime: /^video\/[a-z0-9.+-]+$/i.test(kind) ? kind : "video/webm", base64: text.slice(at + 8) };
  }
  return { mime: "video/webm", base64: text };
}

// The clip as an address a player can read from memory. (A long data: address
// does not play on every phone, and one written with a codec list did not play
// at all.) The caller frees it with URL.revokeObjectURL when the player goes away.
export function clipUrl(stored) {
  const { mime, base64 } = videoParts(stored);
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}
