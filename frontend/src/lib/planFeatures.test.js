import { featureKey, uniqueFeatures, vehicleLine, isVehicleLine, VEHICLE_FEATURES, TAG_FEATURES } from "./planFeatures";

test("the same line written a little differently is one line", () => {
  expect(featureKey("WhatsApp / SMS alert")).toBe(featureKey("whatsapp/sms  Alerts"));
  expect(featureKey("Emergency & Wrong Parking scans")).toBe(featureKey("Emergency and wrong parking scan"));
  expect(featureKey("Speed limit alerts")).not.toBe(featureKey("Safe zone alerts"));
});

test("a merged list has no repeats and keeps the first wording", () => {
  expect(uniqueFeatures(["WhatsApp / SMS alert", " "], ["WhatsApp / SMS alerts", "Reward note"], null)).toEqual(["WhatsApp / SMS alert", "Reward note"]);
});

test("the vehicles line follows the vehicle limit", () => {
  expect(vehicleLine(1)).toBe("1 vehicle");
  expect(vehicleLine("5")).toBe("Up to 5 vehicles");
  expect(vehicleLine("")).toBe("1 vehicle");
  ["1 vehicle", "Up to 5 vehicles", "up to 12 Vehicles ", "2 vehicles"].forEach((s) => expect(isVehicleLine(s)).toBe(true));
  ["Everything in Basic", "Vehicle tracking", "5 vehicles and family"].forEach((s) => expect(isVehicleLine(s)).toBe(false));
});

test("the ready-made lists have no repeats", () => {
  expect(uniqueFeatures(VEHICLE_FEATURES)).toEqual(VEHICLE_FEATURES);
  Object.values(TAG_FEATURES).forEach((list) => expect(uniqueFeatures(list)).toEqual(list));
});
