// Finds the end date of a paper (PUC, insurance, licence ...) in the text read
// from its photo. Papers print it in many ways:
//   "Valid upto 12/03/2027", "Validity: 05-Mar-2027", "From 13/03/2026 To 12/03/2027",
//   "Expiry Date 2027-03-12", "Valid till 12 March 2027".
// Rule: a date that follows a word like "valid upto / expiry / till / to" wins
// (the latest of those); otherwise the latest date on the paper that is not
// marked as a date of issue or birth. Returns { date: "YYYY-MM-DD", sure } or null.
// `sure` is true when an end-date word stood before the date.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const END_WORD = /(valid\s*(?:up\s*to|upto|till|until|thru|through|to)|validity|expir\w*|exp\.?\s*(?:date|dt)|\bupto\b|\bup\s*to\b|\btill\b|\buntil\b|due\s*date|\bto\b|\bn\.?\s*t\.?\b|\btr\b)(?:\s*(?:date|dt|on))?[^0-9a-z]{0,12}$/i;
const START_WORD = /(issue\w*|\bfrom\b|birth|d\.?\s*o\.?\s*b|date\s*of\s*(?:test|reg\w*|purchase|registration)|reg\w*\s*date|test\s*date|tested\s*on|invoice|printed|dated)(?:\s*(?:date|dt|on))?[^0-9a-z]{0,12}$/i;

const pad = (n) => String(n).padStart(2, "0");
function make(y, m, d) {
  const year = y < 100 ? 2000 + y : y;
  if (year < 2000 || year > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(year, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;       // 31 Feb and the like
  return `${year}-${pad(m)}-${pad(d)}`;
}

export function datesIn(text) {
  const s = String(text || "").replace(/[|]/g, "/").replace(/\s+/g, " ");
  const found = [];
  const add = (iso, at, len) => { if (iso && !found.some((f) => at < f.at + f.len && f.at < at + len)) found.push({ iso, at, len }); };
  let m;
  const ymd = /\b(20\d\d)[-/.](\d{1,2})[-/.](\d{1,2})\b/g;
  while ((m = ymd.exec(s))) add(make(+m[1], +m[2], +m[3]), m.index, m[0].length);
  const dmy = /\b(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{4}|\d{2})\b/g;
  while ((m = dmy.exec(s))) add(make(+m[3], +m[2], +m[1]), m.index, m[0].length);
  const dMonY = /\b(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]{0,3}(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*[\s\-/.,]{0,3}(\d{4}|\d{2})\b/gi;
  while ((m = dMonY.exec(s))) add(make(+m[3], MONTHS[m[2].toLowerCase()], +m[1]), m.index, m[0].length);
  const monDY = /\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*[\s\-/.]{0,3}(\d{1,2})(?:st|nd|rd|th)?[\s,]{1,3}(\d{4})\b/gi;
  while ((m = monDY.exec(s))) add(make(+m[3], MONTHS[m[1].toLowerCase()], +m[2]), m.index, m[0].length);
  found.sort((a, b) => a.at - b.at);
  return found.map((f) => {
    const before = s.slice(Math.max(0, f.at - 42), f.at);
    return { date: f.iso, end: END_WORD.test(before), start: START_WORD.test(before) && !END_WORD.test(before) };
  });
}

export function findExpiry(text) {
  const all = datesIn(text);
  const latest = (list) => list.map((d) => d.date).sort().pop();
  const marked = all.filter((d) => d.end);
  if (marked.length) return { date: latest(marked), sure: true };
  const rest = all.filter((d) => !d.start);
  if (rest.length) return { date: latest(rest), sure: false };
  return null;
}
