import { bodyOf, paintOf, artOfTag, artOfProduct, lookOfItem, shade, lightness } from "./vehicleLook";
import { VEHICLE_BRANDS, BRANDS_BY_TYPE, VEHICLE_COLORS } from "./vehicleData";

const CAR_SHAPES = ["hatch", "sedan", "suv", "muv", "pickup"];

test("every car in the app's brand and model list gets a real shape", () => {
  const missed = [];
  for (const brand of BRANDS_BY_TYPE.car) for (const model of VEHICLE_BRANDS[brand]) {
    if (!CAR_SHAPES.includes(bodyOf("car", `${brand} ${model}`))) missed.push(`${brand} ${model}`);
  }
  expect(missed).toEqual([]);
});

test("the shape follows the model the customer has", () => {
  const cases = [
    ["car", "Tata Safari", "suv"], ["car", "Maruti Suzuki WagonR", "hatch"], ["car", "maruti wagon r vxi", "hatch"], ["car", "Maruti Suzuki Swift", "hatch"],
    ["car", "Maruti Suzuki Swift Dzire", "sedan"], ["car", "Honda City", "sedan"], ["car", "Toyota Innova Crysta", "muv"], ["car", "Maruti Suzuki S-Presso", "hatch"],
    ["car", "Toyota Hilux", "pickup"], ["car", "Mahindra Scorpio-N", "suv"], ["car", "Mahindra XUV 3XO", "suv"], ["car", "Hyundai Grand i10 Nios", "hatch"],
    ["car", "Maruti Suzuki Grand Vitara", "suv"], ["car", "Citroen C3", "hatch"], ["car", "Citroen C3 Aircross", "suv"], ["car", "Toyota Etios Liva", "hatch"],
    ["car", "", "car"], ["car", "Some new car", "car"], ["other", "", "car"], [undefined, undefined, "car"],
    ["bike", "Honda 2W Activa", "scooter"], ["bike", "TVS Jupiter 125", "scooter"], ["bike", "Vespa ZX 125", "scooter"], ["bike", "Ola Electric S1 Pro", "scooter"],
    ["bike", "Hero Splendor Plus", "bike"], ["bike", "Royal Enfield Classic 350", "bike"], ["bike", "TVS Star City+", "bike"], ["bike", "", "bike"],
    ["tractor", "Swaraj 744 FE", "tractor"], ["commercial", "Tata Commercial Ace", "truck"], ["commercial", "Mahindra Commercial Bolero Pik-Up", "pickup"],
    ["commercial", "Maruti Dzire tour", "sedan"], ["commercial", "Toyota Innova taxi", "muv"], ["commercial", "", "truck"],
  ];
  expect(cases.filter(([t, m, want]) => bodyOf(t, m) !== want).map(([t, m, want]) => `${t} ${m} -> ${bodyOf(t, m)} (want ${want})`)).toEqual([]);
});

test("a car model is never drawn as a two-wheeler and the other way round", () => {
  expect(bodyOf("car", "Tata Zest")).toBe("sedan");
  expect(bodyOf("bike", "TVS Zest")).toBe("scooter");
  expect(bodyOf("bike", "Honda City")).toBe("bike");
});

test("paint for every colour the form offers, and for typed colours", () => {
  expect(VEHICLE_COLORS.filter((c) => !/^#[0-9a-f]{6}$/.test(paintOf(c) || ""))).toEqual([]);
  expect(paintOf("Pearl White")).toBe(paintOf("white"));
  expect(paintOf("dark grey")).toBe(paintOf("Grey"));
  expect(paintOf("")).toBeNull();
  expect(paintOf("some shade")).toBeNull();
});

test("pictures for tags, products and things the customer owns", () => {
  expect(artOfTag("pet")).toBe("pet");
  expect(artOfTag("something new")).toBe("tag");
  expect(artOfProduct({ kind: "vehicle", type: "commercial" })).toBe("truck");
  expect(artOfProduct({ kind: "tag", type: "kid" })).toBe("kid");
  expect(artOfProduct({ kind: "service", services: ["theft"] })).toBe("svc_theft");
  expect(artOfProduct({ kind: "service", services: ["theft", "family"] })).toBe("svc_pack");
  expect(lookOfItem({ vehicle_type: "car", make_model: "Tata Safari", color: "Black" })).toEqual({ name: "suv", paint: paintOf("black") });
  expect(lookOfItem({ tag_type: "keys", name: "Car keys" })).toEqual({ name: "keys", paint: null });
});

test("shade and lightness", () => {
  expect(shade("#808080", -1)).toBe("#000000");
  expect(shade("#808080", 1)).toBe("#ffffff");
  expect(lightness("#ffffff")).toBe(1);
  expect(lightness("#000000")).toBe(0);
});
