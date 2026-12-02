import { PRODUCTS, plansOf, defaultPlan, planFeatures, productOf } from "./catalog";

const car = PRODUCTS.find((p) => p.key === "car");
const bag = PRODUCTS.find((p) => p.key === "bag");
const vehiclePlans = [
  { id: "A", name: "Any", price_cents: 19900, applies_to: [], features: ["Up to 2 vehicles", "Alerts"], vehicle_limit: 2 },
  { id: "C", name: "Car", price_cents: 49900, applies_to: ["car"], popular: true, features: ["Alerts", "alert", "Crash"] },
  { id: "B", name: "Bike", price_cents: 9900, applies_to: ["bike"] },
  { id: "X", name: "Old", price_cents: 100, active: false },
];
const tagPlans = [{ id: "T1", tag_type: "bag", price_cents: 9900 }, { id: "T2", tag_type: "keys", price_cents: 9900 }];

test("a product only offers the plans made for it, cheapest first", () => {
  expect(plansOf(car, vehiclePlans, tagPlans).map((p) => p.id)).toEqual(["A", "C"]);
  expect(plansOf(bag, vehiclePlans, tagPlans).map((p) => p.id)).toEqual(["T1"]);
  expect(defaultPlan(plansOf(car, vehiclePlans, tagPlans)).id).toBe("C");
});

test("features are what admin ticked, without repeats; tags fall back to a ready-made list", () => {
  expect(planFeatures(car, vehiclePlans[0])).toEqual(["Up to 2 vehicles", "Alerts"]);
  expect(planFeatures(car, vehiclePlans[1])).toEqual(["Alerts", "Crash"]);
  expect(planFeatures(bag, tagPlans[0]).length).toBeGreaterThan(0);
});

test("vehicles and tags map back to their product", () => {
  expect(productOf("vehicle", "bike").key).toBe("bike");
  expect(productOf("vehicle", "other").key).toBe("car");
  expect(productOf("tag", "pet").key).toBe("pet");
});
