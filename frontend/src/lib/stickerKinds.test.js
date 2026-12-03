import { BUILTIN_KINDS, builtinKindRows, kindRows, kindNames } from "./stickerKinds";

test("built-in kinds are there before the server answers", () => {
  const rows = builtinKindRows();
  expect(kindNames(rows, "tag")).toEqual(BUILTIN_KINDS.tag);
  expect(rows.vehicle[0]).toEqual({ name: "Car", custom: false, title: null });
});

test("the server's list is used, with the kinds the admin added", () => {
  const rows = kindRows({ tag: [{ name: "Keys", custom: false, title: "Key Safety QR" }, { name: "Helmet", custom: true, title: "Helmet Safety QR" }], vehicle: [], card: null });
  expect(kindNames(rows, "tag")).toEqual(["Keys", "Helmet"]);
  expect(rows.tag[1].custom).toBe(true);
  expect(kindNames(rows, "vehicle")).toEqual(BUILTIN_KINDS.vehicle);      // an empty or missing list falls back
  expect(kindNames(rows, "card")).toEqual(BUILTIN_KINDS.card);
});

test("a broken answer does not break the form", () => {
  expect(kindNames(kindRows(null), "tag")).toEqual(BUILTIN_KINDS.tag);
  expect(kindNames(kindRows("oops"), "vehicle")).toEqual(BUILTIN_KINDS.vehicle);
  expect(kindNames(kindRows({ tag: [null, { name: 5 }, { name: "Pet" }] }), "tag")).toEqual(["Pet"]);
  expect(kindNames(null, "tag")).toEqual([]);
});
