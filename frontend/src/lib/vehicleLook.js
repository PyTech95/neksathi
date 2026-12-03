// What a vehicle looks like in the app: its body shape (worked out from the
// type and the make & model the customer chose) and its paint colour. The
// pictures themselves are in components/ItemArt.jsx. These are our own simple
// drawings of a shape, not pictures of a maker's model.

// Words that decide the shape. Matched on whole words of the make & model,
// lower case, without dots, dashes or spaces inside a name ("wagon r" = "wagonr").
const SHAPES = {
  hatch: [
    "alto", "spresso", "celerio", "wagonr", "swift", "baleno", "ignis", "ritz", "zen", "estilo", "astar", "800",
    "i10", "i20", "nios", "santro", "eon", "tiago", "altroz", "indica", "nano", "bolt", "glanza", "liva", "etiosliva",
    "kwid", "polo", "figo", "jazz", "brio", "micra", "beat", "spark", "punto", "comet", "c3", "kuv100", "pulse",
  ],
  sedan: [
    "dzire", "ciaz", "sx4", "esteem", "kizashi", "aura", "verna", "xcent", "accent", "elantra", "sonata", "tigor", "zest",
    "indigo", "manza", "amaze", "city", "civic", "accord", "camry", "corolla", "etios", "yaris", "virtus", "vento", "jetta",
    "passat", "slavia", "rapid", "octavia", "superb", "aspire", "fiesta", "sunny", "scala", "logan", "verito",
  ],
  suv: [
    "safari", "harrier", "nexon", "punch", "sierra", "sumo", "creta", "venue", "exter", "alcazar", "tucson", "ioniq", "kona",
    "brezza", "vitara", "fronx", "jimny", "gypsy", "scross", "scorpio", "scorpion", "thar", "roxx", "bolero", "xuv300", "xuv400",
    "xuv500", "xuv700", "xuv3xo", "xuv", "tuv300", "be6", "xev", "fortuner", "hyryder", "taisor", "cruiser", "legender",
    "elevate", "crv", "wrv", "brv", "seltos", "sonet", "syros", "ev6", "ev9", "kiger", "duster", "captur", "taigun", "tiguan",
    "troc", "kushaq", "kodiaq", "kylaq", "karoq", "astor", "hector", "gloster", "zs", "windsor", "magnite", "terrano", "kicks",
    "aircross", "compass", "meridian", "wrangler", "ecosport", "endeavour", "gurkha", "pajero", "outlander", "basalt", "curvv",
    "suv", "jeep",
  ],
  muv: [
    "ertiga", "xl6", "invicto", "eeco", "omni", "versa", "innova", "crysta", "hycross", "rumion", "vellfire", "carens",
    "carnival", "marazzo", "xylo", "triber", "lodgy", "tavera", "enjoy", "mobilio", "traveller", "winger", "van", "muv", "mpv",
  ],
  pickup: ["hilux", "pikup", "pickup", "camper", "dmax", "vcross", "yodha", "xenon", "maxx"],
  scooter: [
    "activa", "dio", "grazia", "aviator", "jupiter", "ntorq", "pep", "zest", "wego", "iqube", "access", "burgman",
    "avenis", "fascino", "rayzr", "ray", "aerox", "destini", "pleasure", "maestro", "duet", "xoom", "vida", "chetak",
    "vespa", "sxl", "vxl", "s1", "ola", "ather", "450s", "450x", "rizta", "optima", "photon", "nyx",
    "scooter", "scooty", "moped", "xl100",
  ],
};

// One brand name can make both shapes; these words win over everything else.
const FIRST = [
  ["pickup", /\b(pik ?-?up|pick ?-?up|d ?-?max|v ?-?cross)\b/],
  ["sedan", /\bswift ?-?dzire\b/],
  ["hatch", /\betios ?-?liva\b/],
  ["suv", /\b(grand ?-?vitara|urban ?-?cruiser|c3 ?-?aircross|s ?-?cross|thar|bolero neo)\b/],
];

const words = (text) => String(text || "").toLowerCase().replace(/[.+]/g, "").replace(/-/g, " ").split(/[^a-z0-9]+/).filter(Boolean);

function shapeFromWords(text, allowed) {
  const raw = String(text || "").toLowerCase();
  for (const [shape, re] of FIRST) if (allowed.includes(shape) && re.test(raw)) return shape;
  const w = words(text);
  // also try neighbours joined, so "wagon r" and "s presso" are found
  const joined = w.map((x, i) => (i + 1 < w.length ? x + w[i + 1] : x));
  const all = new Set([...w, ...joined]);
  for (const shape of allowed) if (SHAPES[shape].some((k) => all.has(k))) return shape;
  return null;
}

const CAR_SHAPES = ["pickup", "muv", "suv", "sedan", "hatch"];

// The drawing to use for a vehicle. `type` is the app's vehicle type
// (car, bike, tractor, commercial, other); `makeModel` is free text.
export function bodyOf(type, makeModel) {
  const t = String(type || "car").toLowerCase();
  if (t === "tractor") return "tractor";
  if (t === "bike") return shapeFromWords(makeModel, ["scooter"]) || "bike";
  if (t === "commercial") return shapeFromWords(makeModel, ["pickup", "muv", "sedan", "hatch"]) || "truck";
  return shapeFromWords(makeModel, CAR_SHAPES) || "car";
}

const PAINTS = {
  white: "#f2f3f6", silver: "#c3c8d2", grey: "#8a909e", gray: "#8a909e", black: "#2a2c36", red: "#d6263f", blue: "#2f6fdd",
  brown: "#8a5a3c", green: "#2e9a5b", yellow: "#f2c21f", orange: "#f0812a", maroon: "#7d1f33", golden: "#c9a13b", gold: "#c9a13b",
  beige: "#d9c9a8", cream: "#ece2c6", purple: "#7b4bd1", violet: "#7b4bd1", pink: "#e667a0", bronze: "#a0733f", navy: "#22407f",
  सफेद: "#f2f3f6", सफ़ेद: "#f2f3f6", काला: "#2a2c36", लाल: "#d6263f", नीला: "#2f6fdd", हरा: "#2e9a5b", पीला: "#f2c21f",
};

// Paint for a colour the customer chose or typed ("White", "pearl white", "Dark Grey").
// Unknown or empty → null, and the drawing uses its own colour.
export function paintOf(color) {
  const w = String(color || "").toLowerCase().split(/[^a-zऀ-ॿ]+/).filter(Boolean);
  for (let i = w.length - 1; i >= 0; i -= 1) if (PAINTS[w[i]]) return PAINTS[w[i]];
  return null;
}

// Tag type → drawing.
const TAG_ART = {
  person: "person", kid: "kid", patient: "patient", staff: "staff", pet: "pet", bag: "bag", luggage: "luggage",
  keys: "keys", phone: "phone", laptop: "laptop", door: "door", other: "tag",
};
export const artOfTag = (tagType) => TAG_ART[tagType] || "tag";

const SERVICE_ART = { theft: "svc_theft", family: "svc_family", zones: "svc_zones", sos_plus: "svc_sos", road: "svc_road" };

// Drawing for something on sale (a row of the Buy a QR page).
export function artOfProduct(product) {
  if (!product) return "tag";
  if (product.kind === "service") {
    const s = product.services || [];
    return s.length === 1 ? SERVICE_ART[s[0]] || "svc_pack" : "svc_pack";
  }
  if (product.kind === "vehicle") return bodyOf(product.type, "");
  return artOfTag(product.type);
}

// Drawing and paint for something the customer owns (a vehicle or a tag).
export function lookOfItem(item) {
  if (!item) return { name: "tag", paint: null };
  if (item.vehicle_type !== undefined || item.number_plate !== undefined) {
    return { name: bodyOf(item.vehicle_type, item.make_model), paint: paintOf(item.color) };
  }
  return { name: artOfTag(item.tag_type), paint: null };
}

// Darker or lighter shade of a #rrggbb colour (amount -1..1).
export function shade(hex, amount) {
  const n = parseInt(String(hex).replace("#", ""), 16);
  const to = amount < 0 ? 0 : 255;
  const k = Math.abs(amount);
  const ch = (v) => Math.round(v + (to - v) * k);
  const r = ch((n >> 16) & 255); const g = ch((n >> 8) & 255); const b = ch(n & 255);
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

// 0 (black) .. 1 (white)
export function lightness(hex) {
  const n = parseInt(String(hex).replace("#", ""), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}
