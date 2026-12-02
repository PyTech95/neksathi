// Part 5: every write endpoint (POST/PUT/PATCH, then DELETE) with a body built from its own schema.
// Wrong input may be refused (4xx); the server must never crash (5xx).
const fs = require('fs'); const B = 'http://127.0.0.1:8765';
const st = JSON.parse(fs.readFileSync(__dirname + '/state.json', 'utf8'));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SKIP = /(webhook|google-drive|gdrive|test-send|\/test$|upload|import|\/ws|\/calls?\/|bridge|shipment|courier|track-sync|\/auth\/me$|\/account$|logout|reset-all|purge|wipe|backup|restore)/;
const byName = (n) => { n = (n || '').toLowerCase();
  if (/phone|mobile/.test(n)) return '9811100001'; if (/email/.test(n)) return 'fuzz@e2e.in'; if (/password/.test(n)) return 'Test@12345';
  if (/otp|code$/.test(n)) return '123456'; if (/plate/.test(n)) return 'HR26FZ0001'; if (/base64|photo|image|avatar/.test(n)) return PNG;
  if (/date|expires_on|_on$/.test(n)) return '2027-01-01'; if (/_at$|time/.test(n)) return '2027-01-01T10:00:00Z'; if (/url|link/.test(n)) return 'https://example.com/x';
  if (/pincode/.test(n)) return '122001'; if (/lang/.test(n)) return 'en'; if (/color/.test(n)) return 'White'; return 'test'; };
(async () => {
  const api = await (await fetch(B + '/openapi.json')).json(); const S = api.components.schemas;
  const ids = { vehicle_id: st.vehicleId, tag_id: st.tagId, qr_id: st.qrId, oid: st.orderId, order_id: st.orderId, cart_id: st.cartId, doc_id: st.docId, pack_id: st.packId, vendor_id: 'V1', serial_no: 'NS-2612-000003', user_id: st.customerId, plan_id: 'PC', incident_id: st.incidentId };
  const gen = (sc, name, depth) => {
    if (!sc || depth > 4) return null;
    if (sc.$ref) return gen(S[sc.$ref.split('/').pop()], name, depth + 1);
    if (sc.anyOf || sc.oneOf) { const pick = (sc.anyOf || sc.oneOf).find((x) => x.type !== 'null') || {}; return gen(pick, name, depth); }
    if (sc.allOf) return gen(sc.allOf[0], name, depth);
    if (sc.enum) return sc.enum[0];
    if (sc.const !== undefined) return sc.const;
    switch (sc.type) {
      case 'string': { if (ids[name]) return ids[name]; let v = sc.format === 'date' ? '2027-01-01' : sc.format === 'date-time' ? '2027-01-01T10:00:00Z' : sc.format === 'email' ? 'fuzz@e2e.in' : byName(name); if (sc.maxLength && v.length > sc.maxLength) v = v.slice(0, sc.maxLength); return v; }
      case 'integer': case 'number': return Math.max(sc.minimum ?? sc.exclusiveMinimum ?? 1, /amount|price|paise|cents/.test(name || '') ? 100 : 1);
      case 'boolean': return true;
      case 'array': { const it = gen(sc.items, name, depth + 1); return it === null || (sc.minItems || 0) === 0 && typeof it === 'object' ? (sc.minItems ? [it] : []) : [it]; }
      case 'object': default: { const o = {}; for (const [k, v] of Object.entries(sc.properties || {})) { const val = gen(v, k, depth + 1); if (val !== null) o[k] = val; } return o; }
    }
  };
  const ops = [];
  for (const [p, o] of Object.entries(api.paths)) for (const m of ['post', 'put', 'patch', 'delete']) if (o[m] && !SKIP.test(p)) ops.push({ p, m, op: o[m] });
  ops.sort((a, b) => (a.m === 'delete') - (b.m === 'delete'));
  const counts = {}; const bad = []; let n = 0;
  for (const { p, m, op } of ops) {
    const path = p.replace(/\{([^}]+)\}/g, (x, k) => encodeURIComponent(ids[k] || 'x'));
    const token = p.startsWith('/api/admin') ? st.admin : p.startsWith('/api/dealer') ? st.dealer : p.startsWith('/api/org') ? st.org : (p.startsWith('/api/public') || /\/auth\/(login|register|otp|forgot|reset|signup)/.test(p)) ? null : st.customer;
    const sc = op.requestBody?.content?.['application/json']?.schema; const body = sc ? gen(sc, '', 0) : undefined;
    const qs = (op.parameters || []).filter((q) => q.in === 'query' && q.required).map((q) => `${q.name}=${encodeURIComponent(gen(q.schema, q.name, 0))}`).join('&');
    let r; try { r = await fetch(B + path + (qs ? '?' + qs : ''), { method: m.toUpperCase(), headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000) }); }
    catch (e) { bad.push(`TIMEOUT/CRASH ${m.toUpperCase()} ${p}: ${e.message.slice(0, 60)}`); continue; }
    n += 1; counts[r.status] = (counts[r.status] || 0) + 1;
    if (r.status >= 500) bad.push(`${r.status} ${m.toUpperCase()} ${p} body=${JSON.stringify(body || {}).slice(0, 120)}`);
  }
  console.log('write endpoints called:', n, JSON.stringify(counts)); bad.forEach((b) => console.log('  BAD', b));
  if (!bad.length) console.log('NO SERVER ERRORS');
})().catch((e) => { console.log('CRASH', e.stack.slice(0, 300)); });
