import { fixPicker, watchError, gpsWait } from "./driveWatch";

test("in a browser every fix is taken", () => {
  const pick = fixPicker();
  expect([pick("web", 1000), pick("web", 2000), pick("web", 2100)]).toEqual([true, true, true]);
});

test("the slow watch is skipped while the fast one delivers", () => {
  const pick = fixPicker({ quietMs: 6000 });
  expect(pick("plugin", 1000)).toBe(true);          // nothing fast yet: use it
  expect(pick("web", 2000)).toBe(true);
  expect(pick("plugin", 3000)).toBe(false);         // a fast fix came a second ago
  expect(pick("web", 3100)).toBe(true);
  expect(pick("plugin", 9000)).toBe(false);         // 5.9 s of quiet: still the fast one's turn
  expect(pick("plugin", 9200)).toBe(true);          // the fast one went quiet: fall back
});

test("only the plugin (iPhone): every fix is taken", () => {
  const pick = fixPicker();
  expect([pick("plugin", 10000), pick("plugin", 20000)]).toEqual([true, true]);
});

test("why a watch failed", () => {
  expect(watchError({ code: 1 })).toBe("permission");
  expect(watchError({ code: 2 })).toBe("off");
  expect(watchError({ code: 3 })).toBe("timeout");
  expect(watchError(new Error("Location permission was denied"))).toBe("permission");
  expect(watchError(new Error("Location services are not enabled"))).toBe("off");
  expect(watchError("location unavailable")).toBe("off");
  expect(watchError(new Error("something else"))).toBe("timeout");
  expect(watchError(null)).toBe("timeout");
});

test("what the driver is told while waiting for GPS", () => {
  expect(gpsWait(1000, false)).toBe("looking");
  expect(gpsWait(15000, false)).toBe("looking");
  expect(gpsWait(25000, false)).toBe("slow");       // 20 s and nothing: say what to do
  expect(gpsWait(3000, true)).toBe(null);           // fixes are coming
  expect(gpsWait(25000, true)).toBe("lost");        // they stopped
});
