// Ready-made lines for the "What this plan includes" tick list (admin → Plans
// and Tag plans). They are the words a customer reads on the plan card. They
// only describe the plan: ticking one does not switch anything on or off.
// To offer a new ready-made line, add it here.
export const VEHICLE_FEATURES = [
  "Emergency & Wrong Parking scans",
  "WhatsApp / SMS alerts",
  "Basic activity log",
  "Emergency contacts",
  "Family live tracking",
  "Speed limit alerts",
  "SOS video recording",
  "Accident auto-alert",
  "Anti-theft lock and siren",
  "Intruder photo alert",
  "Safe zone alerts",
];

export const TAG_FEATURES = {
  person: ["Masked emergency call", "Blood group & medical notes", "Live location on scan"],
  kid: ["Guardian masked call", "Kid-needs-help SOS", "School & class info", "Live location"],
  patient: ["Caretaker masked call", "Medical notes & allergies", "Emergency SOS"],
  staff: ["Company masked call", "Verify identity on scan"],
  pet: ["Owner masked call", "Found-pet alert", "Live location"],
  bag: ["Found-bag alert", "Reward note", "Owner masked call"],
  luggage: ["Found-luggage alert", "Reward note", "Owner masked call"],
  keys: ["Found-keys alert", "Owner masked call"],
  phone: ["Found-device alert", "Owner masked call"],
  laptop: ["Found-device alert", "Owner masked call"],
  door: ["Doorbell alert to phone", "Voice note from visitor"],
  other: ["Found alert", "Owner masked call"],
};

// Two lines are "the same" when only capitals, spaces, signs or a final "s"
// differ ("WhatsApp / SMS alert" = "WhatsApp / SMS alerts").
export const featureKey = (s) => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim()
  .split(" ").map((w) => (w.length > 3 ? w.replace(/s$/, "") : w)).join(" ");

// A list with no repeats (the first wording met is kept).
export const uniqueFeatures = (...lists) => {
  const seen = new Set(); const out = [];
  lists.flat().forEach((f) => {
    const text = String(f || "").trim(); const k = featureKey(text);
    if (text && k && !seen.has(k)) { seen.add(k); out.push(text); }
  });
  return out;
};

// The "how many vehicles" line always follows the plan's vehicle limit.
export const vehicleLine = (limit) => (Number(limit) > 1 ? `Up to ${Number(limit)} vehicles` : "1 vehicle");
export const isVehicleLine = (s) => /^\s*(up\s*to\s+)?\d+\s+vehicles?\s*$/i.test(String(s || ""));


// The vehicle plans that fit a vehicle type: a plan with no "for" list fits every vehicle.
export function plansFor(plans, vehicleType) {
  return (plans || []).filter((p) => !(p.applies_to && p.applies_to.length) || !vehicleType || p.applies_to.includes(vehicleType));
}
