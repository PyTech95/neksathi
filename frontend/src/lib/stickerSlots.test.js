import { stickerSlots, slotsReady, slotSerials } from "./stickerSlots";

const ok = (serial, count) => ({ serial, state: "ok", count });

test("a car takes two stickers, a bike may add the helmet, a tag one or two", () => {
  expect(stickerSlots("vehicle", "car").map((s) => [s.key, s.required])).toEqual([["front", true], ["back", true]]);
  expect(stickerSlots("vehicle", "Bike").map((s) => [s.key, s.required])).toEqual([["front", true], ["back", true], ["helmet", false]]);
  expect(stickerSlots("vehicle", "tractor")).toHaveLength(2);
  expect(stickerSlots("tag").map((s) => [s.key, s.required])).toEqual([["main", true], ["second", false]]);
  expect(stickerSlots("card")).toHaveLength(1);
});

test("ready only when every needed sticker is scanned and none is wrong", () => {
  const car = stickerSlots("vehicle", "car"); const bike = stickerSlots("vehicle", "bike"); const tag = stickerSlots("tag");
  expect(slotsReady(car, [ok("NS-1"), null])).toBe(false);
  expect(slotsReady(car, [ok("NS-1"), ok("NS-2")])).toBe(true);
  expect(slotsReady(car, [ok("NS-1"), { serial: "NS-2", state: "bad" }])).toBe(false);
  expect(slotsReady(car, [ok("NS-1"), { serial: "NS-2", state: "checking" }])).toBe(false);
  expect(slotsReady(bike, [ok("NS-1"), ok("NS-2"), null])).toBe(true);        // the helmet is optional
  expect(slotsReady(bike, [ok("NS-1"), null, ok("NS-3")])).toBe(true);        // any two
  expect(slotsReady(tag, [ok("NS-1"), null])).toBe(true);
  expect(slotsReady(tag, [null, null])).toBe(false);
  expect(slotsReady(car, [ok("NS-1", 2), null])).toBe(true);                  // an older packet: one QR on two stickers
  expect(slotSerials([ok("NS-1"), null, ok("NS-3"), { serial: "x", state: "bad" }])).toEqual(["NS-1", "NS-3"]);
});
