// MY56FU4545 -> MY 56 FU 4545 (anything that isn't a usual Indian plate stays as it is)
export function fmtPlate(p) {
  const s = String(p || "").toUpperCase().replace(/\s+/g, "");
  const m = s.match(/^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/);
  return m ? [m[1], m[2], m[3], m[4]].filter(Boolean).join(" ") : String(p || "");
}

// "9876543210", "+91 98765 43210", "098765 43210" -> "9876543210"; anything else -> ""
export function cleanMobile(v) {
  let d = String(v || "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : "";
}
