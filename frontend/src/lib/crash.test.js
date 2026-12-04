import { createCrashDetector, GRAVITY } from "./crash";

// readings 16 ms apart, as a phone gives them
const feed = (det, list, start = 0) => { let hit = -1; list.forEach((a, i) => { if (det.sample(a, start + i * 16) && hit < 0) hit = i; }); return hit; };
const rest = { x: 0, y: 0, z: GRAVITY };
const many = (a, n) => Array.from({ length: n }, () => a);

test("lying still, walking and a normal ride raise nothing", () => {
  const det = createCrashDetector();
  const walk = Array.from({ length: 400 }, (_, i) => ({ x: 1.5 * Math.sin(i / 4), y: 0.8, z: GRAVITY + 4 * Math.sin(i / 6) }));
  expect(feed(det, [...many(rest, 100), ...walk, ...many({ x: 3, y: 2, z: 13 }, 50)])).toBe(-1);
});

test("one very hard reading is a possible crash, once", () => {
  const det = createCrashDetector();
  expect(feed(det, [...many(rest, 10), { x: 20, y: 18, z: 14 }])).toBe(10);
  expect(det.sample({ x: 30, y: 0, z: 9 }, 2000)).toBe(false);                 // the same crash: quiet for 8 seconds
  expect(det.sample({ x: 30, y: 0, z: 9 }, 9000)).toBe(true);
});

test("a fall is caught by its landing even when the peak is missed between two readings", () => {
  const det = createCrashDetector();
  const falling = many({ x: 0.3, y: 0.2, z: 0.6 }, 20);                         // about 0.3 s in the air
  const landing = { x: 6, y: 5, z: 16 };                                        // 1.8G: under the hard-hit line
  expect(feed(det, [...many(rest, 20), ...falling, landing, rest])).toBe(40);
});

test("a short moment of low force (a hand moving down) is not a fall", () => {
  const det = createCrashDetector();
  expect(feed(det, [...many(rest, 20), ...many({ x: 0, y: 0, z: 2 }, 3), { x: 6, y: 5, z: 16 }, ...many(rest, 20)])).toBe(-1);
});

test("a landing long after the fall does not count", () => {
  const det = createCrashDetector();
  expect(feed(det, [...many({ x: 0, y: 0, z: 1 }, 20), ...many(rest, 120), { x: 6, y: 5, z: 16 }])).toBe(-1);
});

test("a sudden jolt between two readings is a possible crash", () => {
  const det = createCrashDetector();
  expect(feed(det, [...many(rest, 10), { x: -14, y: 12, z: -6 }])).toBe(10);    // each reading under 3G, the change is 2.4G
});
