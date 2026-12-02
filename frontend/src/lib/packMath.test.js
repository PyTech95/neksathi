import { packSavings, packItemKey } from "./packMath";

const PACK = { id: "K1", name: "Family pack", price_cents: 49900, items: [
  { kind: "vehicle", type: "car", plan_id: "P1", qty: 1 },
  { kind: "tag", type: "keys", plan_id: "T1", qty: 2 },
  { kind: "service", plan_id: "S1", qty: 1 },
] };
const rows = [
  { uid: "a", key: "car", plan_id: "P1", pack: "K1", price: 49900 },
  { uid: "b", key: "keys", plan_id: "T1", pack: "K1", price: 4900 },
  { uid: "c", key: "keys", plan_id: "T1", pack: "K1", price: 4900 },
  { uid: "d", key: "svc_S1", plan_id: "S1", pack: "K1", price: 19900 },
  { uid: "e", key: "bike", plan_id: "P2", price: 9900 },           // not part of the pack
];

test("pack item keys match the basket keys", () => {
  expect(PACK.items.map(packItemKey)).toEqual(["car", "keys", "svc_S1"]);
});

test("a whole pack: its lines add up to the pack price, other lines are untouched", () => {
  const r = packSavings(rows, [PACK]);
  expect(r.broken).toEqual([]);
  expect(r.complete.K1.saving).toBe(49900 + 4900 * 2 + 19900 - 49900);
  const left = rows.filter((x) => x.pack).reduce((s, x) => s + x.price - r.save[x.uid], 0);
  expect(left).toBe(49900);
  expect(r.save.e).toBeUndefined();
  Object.values(r.save).forEach((v) => expect(Number.isInteger(v)).toBe(true));
});

test("a pack with a line missing or a changed plan gives no saving", () => {
  expect(packSavings(rows.filter((x) => x.uid !== "c"), [PACK])).toMatchObject({ save: {}, broken: ["K1"] });
  expect(packSavings(rows.map((x) => (x.uid === "a" ? { ...x, plan_id: "P9" } : x)), [PACK]).broken).toEqual(["K1"]);
  expect(packSavings(rows, []).broken).toEqual(["K1"]);        // pack no longer on sale
});

test("a pack priced above its items saves nothing", () => {
  const r = packSavings(rows, [{ ...PACK, price_cents: 999999 }]);
  expect(r.complete.K1.saving).toBe(0);
});
