// A WhatsApp link (wa.me) needs the number with its country code and no "+":
// 9711123456, 09711123456 or +91 97111 23456 -> 919711123456. Anything else -> "".
export function waNumber(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : '';
}
