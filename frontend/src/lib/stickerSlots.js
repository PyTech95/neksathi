// How many stickers one vehicle or tag takes when it is activated.
// Every sticker has its own QR: a car (and any other vehicle) takes two, front
// and back; a bike may add a third for the helmet; a tag takes one and, if
// wanted, a second. The server has the same rule (services/stock_qr.py).
const BIKES = ["bike", "two-wheeler", "two_wheeler", "scooter", "scooty"];

export function stickerSlots(kind, vehicleType) {
  if (kind === "tag") return [{ key: "main", required: true }, { key: "second", required: false }];
  if (kind === "card") return [{ key: "main", required: true }];
  const slots = [{ key: "front", required: true }, { key: "back", required: true }];
  if (BIKES.includes(String(vehicleType || "").toLowerCase())) slots.push({ key: "helmet", required: false });
  return slots;
}

export const SLOT_LABEL = {
  front: "Front sticker", back: "Back sticker", helmet: "Helmet sticker (optional)",
  main: "Sticker", second: "Second sticker (optional)",
};

// Are the scanned stickers enough? `items` lines up with `slots`; an item is
// { serial, state: "ok" | "bad" | "checking", count } or null. `count` is how many
// stickers one scan stands for (an older packet has one QR on two stickers).
export function slotsReady(slots, items) {
  const ok = (items || []).filter((x) => x && x.state === "ok");
  if ((items || []).some((x) => x && x.state !== "ok")) return false;
  const total = ok.reduce((n, x) => n + Math.max(1, Number(x.count) || 1), 0);
  return ok.length > 0 && total >= slots.filter((s) => s.required).length;
}

export const slotSerials = (items) => (items || []).filter((x) => x && x.state === "ok").map((x) => x.serial);
