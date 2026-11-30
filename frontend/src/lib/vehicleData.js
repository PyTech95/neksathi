// Brand → model lists for the vehicle add/edit forms (Indian market, practical
// subset). The forms always add an "Other / not listed" escape so any brand or
// model can still be typed. Keep "Other" OUT of these arrays — the picker adds it.

export const VEHICLE_BRANDS = {
  // Cars
  "Maruti Suzuki": ["Alto", "S-Presso", "Celerio", "WagonR", "Swift", "Dzire", "Baleno", "Fronx", "Ignis", "Ciaz", "Ertiga", "XL6", "Brezza", "Grand Vitara", "Jimny", "Invicto"],
  "Hyundai": ["Grand i10 Nios", "i20", "Aura", "Exter", "Venue", "Verna", "Creta", "Alcazar", "Tucson", "Ioniq 5"],
  "Tata": ["Tiago", "Tigor", "Altroz", "Punch", "Nexon", "Curvv", "Harrier", "Safari"],
  "Mahindra": ["Bolero", "Bolero Neo", "Scorpio Classic", "Scorpio-N", "Thar", "Thar Roxx", "XUV300", "XUV400", "XUV700", "Marazzo"],
  "Toyota": ["Glanza", "Taisor", "Urban Cruiser Hyryder", "Rumion", "Innova Crysta", "Innova Hycross", "Fortuner", "Hilux", "Camry", "Vellfire"],
  "Honda": ["Amaze", "City", "Elevate"],
  "Kia": ["Sonet", "Syros", "Seltos", "Carens", "Carnival", "EV6"],
  "Renault": ["Kwid", "Triber", "Kiger"],
  "Volkswagen": ["Virtus", "Taigun", "Tiguan"],
  "Skoda": ["Slavia", "Kushaq", "Kodiaq"],
  "MG": ["Comet EV", "Astor", "Hector", "Gloster", "Windsor EV", "ZS EV"],
  "Nissan": ["Magnite"],
  "Citroen": ["C3", "C3 Aircross", "Basalt"],
  "Jeep": ["Compass", "Meridian", "Wrangler"],
  "Ford": ["EcoSport", "Figo", "Aspire", "Endeavour"],
  // Two-wheelers
  "Hero": ["Splendor Plus", "HF Deluxe", "Passion", "Glamour", "Super Splendor", "Xtreme 125R", "Xtreme 160R", "Xpulse 200", "Destini 125", "Pleasure+"],
  "Honda 2W": ["Activa", "Dio", "Shine", "SP 125", "Unicorn", "Hornet 2.0", "CB350", "Activa Electric"],
  "Bajaj": ["Platina", "CT 100", "CT 125X", "Pulsar 125", "Pulsar 150", "Pulsar N160", "Pulsar NS200", "Avenger", "Dominar", "Chetak"],
  "TVS": ["Sport", "Star City+", "Radeon", "Raider 125", "Apache RTR 160", "Apache RTR 200", "Ntorq 125", "Jupiter", "Jupiter 125", "iQube"],
  "Royal Enfield": ["Hunter 350", "Classic 350", "Bullet 350", "Meteor 350", "Himalayan", "Continental GT 650", "Interceptor 650"],
  "Yamaha": ["FZ", "FZ-S", "R15", "MT-15", "Fascino 125", "RayZR 125", "Aerox 155"],
  "Suzuki 2W": ["Access 125", "Burgman Street", "Avenis", "Gixxer", "Gixxer SF"],
  "KTM": ["125 Duke", "200 Duke", "250 Duke", "390 Duke", "RC 200", "RC 390"],
  "Jawa": ["Jawa 42", "Jawa 42 Bobber", "Jawa 350", "Perak"],
  "Yezdi": ["Roadster", "Scrambler", "Adventure"],
  "Kawasaki": ["Ninja 300", "Ninja 500", "Ninja 650", "Z650", "Vulcan S"],
  "Harley-Davidson": ["X440", "Nightster", "Fat Boy"],
  "Triumph": ["Speed 400", "Scrambler 400 X", "Street Triple", "Bonneville"],
  "BMW Motorrad": ["G 310 R", "G 310 GS", "G 310 RR"],
  "Vespa": ["SXL 125", "VXL 125", "ZX 125"],
  "Ola Electric": ["S1 X", "S1 Air", "S1 Pro", "S1 Gig"],
  "Ather": ["450S", "450X", "Rizta"],
  "TVS Electric": ["iQube", "iQube ST", "X"],
  "Hero Electric": ["Optima", "Photon", "NYX"],
  // Tractors
  "Mahindra Tractor": ["JIVO 245", "275 DI", "475 DI", "575 DI", "Yuvo 575", "Arjun Novo", "OJA"],
  "Swaraj": ["735 FE", "744 FE", "855 FE", "963 FE"],
  "Sonalika": ["DI 35", "DI 745", "DI 750", "Sikander DI 60"],
  "John Deere": ["5050 D", "5105", "5310", "5405"],
  "New Holland": ["3230", "3600", "Excel 4710"],
  "Eicher Tractor": ["380", "480", "557", "650"],
  // Commercial
  "Tata Commercial": ["Ace", "Ace EV", "Intra V30", "Intra V50", "407", "709", "LPT 1109"],
  "Ashok Leyland": ["Dost", "Bada Dost", "Partner", "Ecomet"],
  "Mahindra Commercial": ["Jeeto", "Supro", "Bolero Pik-Up", "Furio"],
  "Eicher Commercial": ["Pro 2049", "Pro 2059", "Pro 3015"],
};

// Which brands belong to which vehicle type, so the brand picker only offers
// brands that match the selected type (a "Car" never lists Hero/Swaraj, a "Bike"
// never lists Maruti/Mahindra Tractor, etc.). "Other" / unknown falls back to the
// full list. Keep these keys in sync with VEHICLE_BRANDS above.
export const BRANDS_BY_TYPE = {
  car: ["Maruti Suzuki", "Hyundai", "Tata", "Mahindra", "Toyota", "Honda", "Kia", "Renault", "Volkswagen", "Skoda", "MG", "Nissan", "Citroen", "Jeep", "Ford"],
  bike: ["Hero", "Honda 2W", "Bajaj", "TVS", "Royal Enfield", "Yamaha", "Suzuki 2W", "KTM", "Jawa", "Yezdi", "Kawasaki", "Harley-Davidson", "Triumph", "BMW Motorrad", "Vespa", "Ola Electric", "Ather", "TVS Electric", "Hero Electric"],
  tractor: ["Mahindra Tractor", "Swaraj", "Sonalika", "John Deere", "New Holland", "Eicher Tractor"],
  commercial: ["Tata Commercial", "Ashok Leyland", "Mahindra Commercial", "Eicher Commercial"],
};

// Brand names to show for a given vehicle type. Unknown / "other" → all brands.
export function brandsForType(type) {
  const list = BRANDS_BY_TYPE[type];
  return list && list.length ? list : Object.keys(VEHICLE_BRANDS);
}

// Display label for a brand key. The data keys carry a "2W" suffix only to keep
// car-Honda and bike-Honda as distinct keys; users just see "Honda". (We keep the
// Electric/Tractor/Commercial suffixes — they're informative and don't collide.)
export function brandLabel(key) {
  return (key || "").replace(/\s+2W$/, "");
}

// --- Vehicle number (Indian plate) helpers ---
// Stored WITHOUT spaces, always uppercase.
export function cleanPlate(raw) {
  return (raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}
// Two accepted shapes:
//   Standard state series : SS D(1-2) L(1-3) N(1-4)  e.g. HR09AB1235, DL1CAA1111
//   BH (Bharat) series    : DD BH N(4) L(1-2)        e.g. 23BH1234AB
const STD_PLATE = /^[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{1,4}$/;
const BH_PLATE = /^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/;
export function isValidPlate(raw) {
  const p = cleanPlate(raw);
  return BH_PLATE.test(p) || STD_PLATE.test(p);
}
// Pretty display with spaces between the segments (HR 09 AB 1235 / 23 BH 1234 AB).
export function formatPlate(raw) {
  const p = cleanPlate(raw);
  let m = p.match(/^([0-9]{2})(BH)([0-9]{4})([A-Z]{1,2})$/);         // BH series
  if (m) return `${m[1]} ${m[2]} ${m[3]} ${m[4]}`;
  m = p.match(/^([A-Z]{2})([0-9]{1,2})([A-Z]{1,3})([0-9]{1,4})$/);   // standard
  if (m) return `${m[1]} ${m[2]} ${m[3]} ${m[4]}`;
  return p; // unrecognised — show exactly what's stored
}

// 12 common vehicle colours.
export const VEHICLE_COLORS = [
  "White", "Silver", "Grey", "Black", "Red", "Blue",
  "Brown", "Green", "Yellow", "Orange", "Maroon", "Golden",
];

// Vehicle type options used across the forms.
export const VEHICLE_TYPES = [
  { value: "car", label: "Car" },
  { value: "bike", label: "Two-wheeler / Bike" },
  { value: "tractor", label: "Tractor" },
  { value: "commercial", label: "Commercial / Truck" },
  { value: "other", label: "Other" },
];
