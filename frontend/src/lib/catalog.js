// What a customer can buy on the "Buy a QR" page. Each product is a vehicle
// type or a tag type; its plans and prices come from admin → Plans (vehicles)
// and admin → Tag plans (tags). A product with no plan on sale is not shown.
import { uniqueFeatures, isVehicleLine, vehicleLine, plansFor, TAG_FEATURES } from "./planFeatures";

export const PRODUCTS = [
  { key: "car", kind: "vehicle", type: "car", group: "vehicle", tone: "red" },
  { key: "bike", kind: "vehicle", type: "bike", group: "vehicle", tone: "red" },
  { key: "commercial", kind: "vehicle", type: "commercial", group: "vehicle", tone: "red" },
  { key: "tractor", kind: "vehicle", type: "tractor", group: "vehicle", tone: "red" },
  { key: "phone", kind: "tag", type: "phone", group: "phone", tone: "blue" },
  { key: "laptop", kind: "tag", type: "laptop", group: "phone", tone: "blue" },
  { key: "kid", kind: "tag", type: "kid", group: "family", tone: "green" },
  { key: "patient", kind: "tag", type: "patient", group: "family", tone: "green" },
  { key: "person", kind: "tag", type: "person", group: "family", tone: "green" },
  { key: "pet", kind: "tag", type: "pet", group: "family", tone: "green" },
  { key: "bag", kind: "tag", type: "bag", group: "things", tone: "violet" },
  { key: "luggage", kind: "tag", type: "luggage", group: "things", tone: "violet" },
  { key: "keys", kind: "tag", type: "keys", group: "things", tone: "violet" },
  { key: "door", kind: "tag", type: "door", group: "home", tone: "amber" },
  { key: "staff", kind: "tag", type: "staff", group: "things", tone: "violet" },
];

export const GROUPS = ["all", "packs", "services", "vehicle", "phone", "family", "things", "home"];

export const productByKey = (key) => PRODUCTS.find((p) => p.key === key);
// The product a vehicle or tag belongs to ("other" vehicles count as cars).
export const productOf = (kind, type) =>
  PRODUCTS.find((p) => p.kind === kind && p.type === type) || (kind === "vehicle" ? productByKey("car") : null);

// The plans on sale for one product, cheapest first.
export function plansOf(product, vehiclePlans, tagPlans) {
  if (!product) return [];
  const list = product.kind === "vehicle"
    ? plansFor((vehiclePlans || []).filter((p) => p.active !== false), product.type)
    : (tagPlans || []).filter((p) => p.active !== false && p.tag_type === product.type);
  return [...list].sort((a, b) => (a.price_cents || 0) - (b.price_cents || 0));
}

// The plan picked when a product is ticked: the "most popular" one, else the cheapest.
export const defaultPlan = (plans) => plans.find((p) => p.popular) || plans[0] || null;

// The lines a customer reads under "View features": exactly what admin ticked,
// with a ready-made list for tags whose plan has none.
export function planFeatures(product, plan) {
  if (!plan) return [];
  const own = (plan.features || []).filter((f) => !isVehicleLine(f));
  if (product?.kind === "vehicle") {
    const stickers = Number(plan.sticker_count) > 1 ? [`${plan.sticker_count} stickers for your vehicle (front, back, dashboard)`] : [];
    return uniqueFeatures([...(Number(plan.vehicle_limit) > 1 ? [vehicleLine(plan.vehicle_limit)] : []), ...stickers], own);
  }
  return uniqueFeatures(own.length ? own : TAG_FEATURES[product?.type] || []);
}

export const validityDays = (plan) => Number(plan?.validity_days) || 365;

// ---- Safety services (no sticker): one product per service plan made by admin.
export const SERVICE_KEYS = ["theft", "family", "zones", "sos_plus", "road"];
export const isService = (p) => p?.kind === "service";
export function serviceProducts(servicePlans) {
  return (servicePlans || []).filter((p) => p.active !== false).map((p) => ({
    key: `svc_${p.id}`, kind: "service", type: p.id, group: "services", tone: (p.services || []).length > 1 ? "green" : "blue",
    services: p.services || [], plans: [p], plan: p,
  }));
}
// The name and line shown for any product (services use admin's own words).
export const productName = (t, p) => (isService(p) ? p.plan?.name : t(`shop.p.${p.key}`));
export const productLine = (t, p) => (isService(p)
  ? (p.plan?.description || ((p.services || []).length === 1 ? t(`svcn.${p.services[0]}.line`) : (p.services || []).map((s) => t(`svcn.${s}`)).join(" · ")))
  : t(`shop.p.${p.key}.line`));
export const serviceFeatures = (t, p) => {
  const own = (p?.plan?.features || []).filter(Boolean);
  return own.length ? own : (p?.services || []).map((s) => `${t(`svcn.${s}`)}: ${t(`svcn.${s}.line`)}`);
};
