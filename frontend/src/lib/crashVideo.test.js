import { startCrashRecording, splitChunks, uploadClip, recordingLine, videoParts, CRASH_CLIPS } from "./crashVideo";

const clip = (name) => ({ video_base64: `data:video/webm;base64,${name}`, duration_ms: 1000 });

test("back camera first, then front: about 15 seconds in all", () => {
  expect(CRASH_CLIPS.map((c) => c.camera)).toEqual(["back", "front"]);
  expect(CRASH_CLIPS.map((c) => c.facingMode)).toEqual(["environment", "user"]);
  const total = CRASH_CLIPS.reduce((n, c) => n + c.seconds, 0);
  expect(total).toBeGreaterThanOrEqual(10); expect(total).toBeLessThanOrEqual(15);
});

test("both clips are recorded one after the other and the screen is told", async () => {
  const order = []; const steps = [];
  const record = async ({ facingMode }) => { order.push(facingMode); return clip(facingMode); };
  const rec = startCrashRecording({ record, onStep: (s) => steps.push(`${s.camera || ""}:${s.state}`), pauseMs: 0 });
  const clips = await rec.done;
  expect(order).toEqual(["environment", "user"]);
  expect(clips.map((c) => c.camera)).toEqual(["back", "front"]);
  expect(steps).toEqual(["back:recording", "back:done", "front:recording", "front:done", ":finished"]);
});

test("I'm OK: recording stops and nothing is kept", async () => {
  let stopped = false; let release;
  const record = ({ control }) => new Promise((resolve) => { control.stop = () => { stopped = true; resolve(null); }; release = resolve; });
  const rec = startCrashRecording({ record, pauseMs: 0 });
  await Promise.resolve();
  rec.cancel();
  expect(stopped).toBe(true);
  expect(await rec.done).toEqual([]);
  expect(typeof release).toBe("function");
});

test("cancelled after the first clip: the second camera is not opened", async () => {
  const order = []; let rec;
  const record = async ({ facingMode }) => { order.push(facingMode); await Promise.resolve(); if (facingMode === "environment") rec.cancel(); return clip(facingMode); };
  rec = startCrashRecording({ record, pauseMs: 0 });
  expect(await rec.done).toEqual([]);
  expect(order).toEqual(["environment"]);
});

test("a camera that cannot be used is skipped, the other clip is kept", async () => {
  const steps = [];
  const record = async ({ facingMode }) => { if (facingMode === "environment") throw new Error("no back camera"); return clip("front"); };
  const clips = await startCrashRecording({ record, onStep: (s) => steps.push(`${s.camera || ""}:${s.state}`), pauseMs: 0 }).done;
  expect(clips.map((c) => c.camera)).toEqual(["front"]);
  expect(steps).toContain("back:failed");
});

test("no camera at all: an empty list, and the screen says so", async () => {
  let last;
  const clips = await startCrashRecording({ record: async () => null, onStep: (s) => { last = s; }, pauseMs: 0 }).done;
  expect(clips).toEqual([]);
  expect(recordingLine(last)).toMatch(/without a video/);
});

test("a clip is cut into small pieces", () => {
  expect(splitChunks("abcdefgh", 3)).toEqual(["abc", "def", "gh"]);
  expect(splitChunks("", 3)).toEqual([]);
  expect(splitChunks("x".repeat(400000)).length).toBe(3);
});

test("a clip is sent in pieces, tied to its SOS and camera", async () => {
  const calls = [];
  const post = async (path, body) => { calls.push([path, body]); return path.endsWith("/init") ? { upload_id: "UP1" } : { id: "V1" }; };
  const out = await uploadClip(post, { camera: "back", video_base64: "abcdefgh", duration_ms: 8000 }, { sosEventId: "S1", latitude: 28.4, longitude: 77.0, chunkSize: 3 });
  expect(out).toEqual({ id: "V1" });
  expect(calls[0]).toEqual(["/user/sos-video/init", { total_chunks: 3, duration_ms: 8000, latitude: 28.4, longitude: 77.0, sos_event_id: "S1", camera: "back", source: "crash" }]);
  expect(calls.slice(1, 4).map((c) => [c[1].index, c[1].data_base64])).toEqual([[0, "abc"], [1, "def"], [2, "gh"]]);
  expect(calls[4]).toEqual(["/user/sos-video/complete", { upload_id: "UP1" }]);
});

test("a piece that fails is sent again", async () => {
  jest.useFakeTimers();
  let fails = 2; const sent = [];
  const post = async (path, body) => {
    if (path.endsWith("/chunk") && fails > 0) { fails -= 1; throw new Error("network"); }
    sent.push(path); return path.endsWith("/init") ? { upload_id: "UP1" } : { id: "V1" };
  };
  const p = uploadClip(post, { camera: "front", video_base64: "abc", duration_ms: 7000 }, { sosEventId: "S1", chunkSize: 10 });
  for (let i = 0; i < 6; i += 1) { await Promise.resolve(); jest.advanceTimersByTime(3000); await Promise.resolve(); }
  jest.useRealTimers();
  expect(await p).toEqual({ id: "V1" });
  expect(sent).toEqual(["/user/sos-video/init", "/user/sos-video/chunk", "/user/sos-video/complete"]);
});

test("the line on the countdown screen", () => {
  expect(recordingLine({ camera: "back", state: "recording" })).toBe("Recording video: back camera");
  expect(recordingLine({ camera: "front", state: "recording" })).toBe("Recording video: front camera");
  expect(recordingLine({ state: "finished", clips: 2 })).toMatch(/goes with the SOS/);
  expect(recordingLine(null)).toBe("");
});

test("a stored clip is read back whatever way it was written", () => {
  expect(videoParts("data:video/webm;base64,AAAA")).toEqual({ mime: "video/webm", base64: "AAAA" });
  expect(videoParts("data:video/webm;codecs=vp8,opus;base64,AAAA")).toEqual({ mime: "video/webm", base64: "AAAA" });   // the comma used to break playing
  expect(videoParts("data:video/mp4;base64,BBBB")).toEqual({ mime: "video/mp4", base64: "BBBB" });
  expect(videoParts("CCCC")).toEqual({ mime: "video/webm", base64: "CCCC" });
  expect(videoParts("data:text/html;base64,PGI+")).toEqual({ mime: "video/webm", base64: "PGI+" });                    // never anything but a video
  expect(videoParts(null)).toEqual({ mime: "video/webm", base64: "" });
});
