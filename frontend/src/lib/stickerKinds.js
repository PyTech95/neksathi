// The kinds a sticker can be made for (Car, Keys, Wallet ...).
//
// The server has the full list: the built-in kinds, the ones an admin added with
// the "+" button, and the words a sticker of each kind carries ("Key Safety QR").
// This copy of the built-in kinds is what the forms show until the server
// answers, or if it cannot be reached.
export const BUILTIN_KINDS = {
  vehicle: ["Car", "Two-wheeler / Bike", "Tractor", "Commercial / Truck", "Auto / Rickshaw", "Other"],
  tag: ["Pet", "Mobile / Gadget", "Child / Kid", "Elderly / Senior", "Luggage / Bag", "Keys", "Wallet / Documents", "Cycle", "Doorbell", "Other"],
  card: ["Personal", "Business"],
};

export const PRODUCT_NAME = { vehicle: "vehicles", tag: "tags", card: "digital cards" };

// {vehicle: [{name, custom, title}], tag: [...], card: [...]}
export function builtinKindRows() {
  return Object.fromEntries(Object.entries(BUILTIN_KINDS).map(([p, list]) => [p, list.map((name) => ({ name, custom: false, title: null }))]));
}

// What the server sent, made safe to use (missing products fall back to the built-in list).
export function kindRows(data) {
  const base = builtinKindRows();
  if (!data || typeof data !== "object") return base;
  return Object.fromEntries(Object.keys(base).map((p) => [p, Array.isArray(data[p]) && data[p].length ? data[p].filter((k) => k && typeof k.name === "string") : base[p]]));
}

export const kindNames = (rows, product) => ((rows && rows[product]) || []).map((k) => k.name);

// The last entry of a "Kind" list: choosing it opens the box where an admin types
// a kind of their own (Helmet, Aeroplane ...). It is never a kind itself.
export const ADD_KIND = "__add_kind__";
