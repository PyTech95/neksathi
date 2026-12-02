// Part 7: access control. A customer must not read admin or distributor data; nobody without a login reads private data;
// a customer must not read another customer's things.
const fs = require('fs'); const B = 'http://127.0.0.1:8765';
const st = JSON.parse(fs.readFileSync(__dirname + '/state.json', 'utf8'));
(async () => {
  const api = await (await fetch(B + '/openapi.json')).json(); const open = []; let n = 0;
  const ids = { vehicle_id: st.vehicleId, tag_id: st.tagId, oid: st.orderId, order_id: st.orderId, cart_id: st.cartId, doc_id: st.docId, pack_id: st.packId, vendor_id: 'V1', serial_no: 'NS-2612-000002', user_id: st.customerId, plan_id: 'PC', qr_id: st.qrId };
  const get = async (path, token) => (await fetch(B + path, { headers: token ? { authorization: 'Bearer ' + token } : {}, signal: AbortSignal.timeout(15000) }).catch(() => ({ status: 0 }))).status;
  for (const [p, ops] of Object.entries(api.paths)) {
    if (!ops.get) continue;
    const path = p.replace(/\{([^}]+)\}/g, (m, k) => encodeURIComponent(ids[k] || 'x'));
    if (p.startsWith('/api/admin')) { for (const [who, t] of [['customer', st.customer], ['distributor', st.dealer], ['nobody', null]]) { n += 1; const s = await get(path, t); if (s === 200) open.push(`${who} can read ${p}`); } }
    else if (p.startsWith('/api/dealer')) { for (const [who, t] of [['customer', st.customer], ['nobody', null]]) { n += 1; const s = await get(path, t); if (s === 200) open.push(`${who} can read ${p}`); } }
    else if (p.startsWith('/api/org')) { for (const [who, t] of [['customer', st.customer], ['nobody', null]]) { n += 1; const s = await get(path, t); if (s === 200) open.push(`${who} can read ${p}`); } }
    else if (/^\/api\/(me|vehicles|tags|family|alerts|cards|cart|auth\/me|community|safe|wallet|referral|documents)/.test(p)) { n += 1; const s = await get(path, null); if (s === 200) open.push(`nobody (no login) can read ${p}`); }
  }
  // another customer's things, by id
  const other = st.customer2;
  for (const p of [`/api/vehicles/${st.vehicleId}`, `/api/vehicles/${st.vehicleId}/extras`, `/api/vehicles/${st.vehicleId}/track`, `/api/tags/${st.tagId}`, `/api/me/documents/${st.docId}`, `/api/me/orders/${st.orderId}`, `/api/me/vehicles/${st.vehicleId}/sticker.png`, `/api/me/public-link?kind=vehicle&id=${st.vehicleId}`]) {
    n += 1; const s = await get(p, other); if (s === 200) open.push(`another customer can read ${p}`); }
  for (const [m, p, body] of [['PUT', `/api/vehicles/${st.vehicleId}/scan-info`, { note: 'hacked' }], ['PUT', `/api/vehicles/${st.vehicleId}/parked`, { latitude: 1, longitude: 1 }], ['POST', `/api/vehicles/${st.vehicleId}/lost_mode`, { enabled: true }], ['DELETE', `/api/me/documents/${st.docId}`, undefined], ['POST', '/api/me/lost-alert', { kind: 'vehicle', id: st.vehicleId }], ['DELETE', `/api/vehicles/${st.vehicleId}`, undefined]]) {
    n += 1; const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + other }, body: body ? JSON.stringify(body) : undefined }); if (r.status < 400) open.push(`another customer can ${m} ${p} (${r.status})`); }
  console.log('access checks:', n); console.log(open.length ? open.join('\n') : 'NOTHING OPEN THAT SHOULD BE CLOSED');
})();
