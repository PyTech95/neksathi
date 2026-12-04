let mockNative = true; const mockCalls = [];
let mockAnswer = { status: { available: true, reason: "ok" }, check: { ok: true } };
jest.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => mockNative }, registerPlugin: () => ({}) }));
jest.mock("./neknative", () => ({ __esModule: true, default: {
  biometricStatus: async () => { if (mockAnswer.status instanceof Error) throw mockAnswer.status; return mockAnswer.status; },
  biometricCheck: async (o) => { mockCalls.push(o); if (mockAnswer.check instanceof Error) throw mockAnswer.check; return mockAnswer.check; } } }));
import { lockOn, setLock, lockChosen, lockStatus, askFinger, neverLocked, offerShown, markOfferShown } from "./appLock";

beforeEach(() => { localStorage.clear(); mockNative = true; mockCalls.length = 0; mockAnswer = { status: { available: true, reason: "ok" }, check: { ok: true } }; });

test("the lock is off until it is switched on, and it is only for the app", () => {
  expect(lockOn()).toBe(false); expect(lockChosen()).toBe(false);
  setLock(true); expect(lockOn()).toBe(true); expect(lockChosen()).toBe(true);
  mockNative = false; expect(lockOn()).toBe(false);                    // the same choice on a website does nothing
  mockNative = true; setLock(false); expect(lockOn()).toBe(false); expect(lockChosen()).toBe(true);
  expect(offerShown()).toBe(false); markOfferShown(); expect(offerShown()).toBe(true);
});

test("what the phone says about fingerprint and face", async () => {
  expect(await lockStatus()).toEqual({ available: true, reason: "ok" });
  mockAnswer.status = { available: false, reason: "none_enrolled" };
  expect(await lockStatus()).toEqual({ available: false, reason: "none_enrolled" });
  mockAnswer.status = new Error("not implemented");                   // an app build from before the lock
  expect(await lockStatus()).toEqual({ available: false, reason: "unavailable" });
  mockNative = false; expect(await lockStatus()).toEqual({ available: false, reason: "web" });
});

test("the prompt: yes, cancelled, too many wrong tries", async () => {
  expect(await askFinger("Unlock Nek Sathi", "Use your fingerprint")).toEqual({ ok: true });
  expect(mockCalls[0]).toEqual({ title: "Unlock Nek Sathi", subtitle: "Use your fingerprint" });
  mockAnswer.check = Object.assign(new Error("cancelled"), { code: "cancel" });
  expect(await askFinger("x")).toEqual({ ok: false, why: "cancel" });
  mockAnswer.check = Object.assign(new Error("too many"), { code: "lockout" });
  expect(await askFinger("x")).toEqual({ ok: false, why: "lockout" });
  mockAnswer.check = new Error("something else");
  expect(await askFinger("x")).toEqual({ ok: false, why: "error" });
  mockNative = false; expect(await askFinger("x")).toEqual({ ok: false, why: "unavailable" });
});

test("a scanned QR, a live link and the sign-in screens are never locked", () => {
  ["/scan/abc", "/t/abc", "/c/abc", "/live/x", "/track/x", "/claim/NS-1", "/otp-login", "/login", "/"].forEach((p) => expect(neverLocked(p)).toBe(true));
  ["/dashboard", "/alerts", "/settings", "/vehicle/1", "/scanner", "/family"].forEach((p) => expect(neverLocked(p)).toBe(false));
});
