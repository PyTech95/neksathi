import { KEYS, LISTS, SCAN_LANGS, SCAN_STRINGS } from "./scanLangs";
import { STRINGS } from "./translations";

test("every scan language has one line for every key, and the keys exist in English", () => {
  expect(Object.keys(LISTS).sort()).toEqual(SCAN_LANGS.map((l) => l.id).sort());
  for (const id of Object.keys(LISTS)) {
    expect([id, LISTS[id].length]).toEqual([id, KEYS.length]);
    expect(LISTS[id].every((s) => typeof s === "string" && s.trim().length > 0)).toBe(true);
    expect(SCAN_STRINGS[id]["em.blood"]).toContain("{group}");
  }
  expect(KEYS.filter((k) => STRINGS.en[k] == null)).toEqual([]);
  expect(new Set(KEYS).size).toBe(KEYS.length);
});
