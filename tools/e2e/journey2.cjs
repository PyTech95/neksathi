// Part 2: activate a shop sticker, a distributor sale, reset password, then EVERY GET endpoint.
const fs = require('fs');
const B = 'http://127.0.0.1:8765';
const st = JSON.parse(fs.readFileSync(__dirname + '/state.json', 'utf8'));
const bad = [], notes = [];
async function call(method, path, body, token) {
  const r = await fetch(B + (path.startsWith('/api') || path === '/openapi.json' ? '' : '/api') + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null; const txt = await r.text(); try { data = JSON.parse(txt); } catch { data = txt.slice(0, 200); }
  return { status: r.status, data };
}
async function step(name, method, path, body, token, ok = [200]) {
  const r = await call(method, path, body, token);
  if (!ok.includes(r.status)) bad.push(`${name}: ${method} ${path} -> ${r.status} ${JSON.stringify(r.data).slice(0, 220)}`);
  return r.data || {};
}
(async () => {
  const { admin: A, dealer: D, customer: C } = st;
  // activate a sticker from a shop (stock 000001)
  const find = await step('qr find', 'GET', '/qr/find?value=' + encodeURIComponent('http://x/claim/NS-2612-000001'), undefined, C);
  if (!find.ok) notes.push('qr find: ' + JSON.stringify(find).slice(0, 200));
  await step('claim preview', 'GET', '/public/claim/NS-2612-000001');
  const claim = await step('claim', 'POST', '/qr/claim', { serial_no: 'NS-2612-000001', product_type: 'vehicle', payload: { number_plate: 'DL8CAF5031', vehicle_type: 'bike', speed_limit_kmh: 80 } }, C);
  st.vehicle2 = claim.id;
  await step('claim twice', 'POST', '/qr/claim', { serial_no: 'NS-2612-000001', product_type: 'vehicle', payload: { number_plate: 'DL8CAF5032', vehicle_type: 'bike' } }, C, [409]);
  // a distributor sells sticker 000005 (made for V1) for cash from the wallet
  const stock = await step('dealer stock', 'GET', '/dealer/inventory', undefined, D, [200, 404]);
  const a = await step('assign start', 'POST', '/dealer/assign/start', { kind: 'vehicle', serial_no: 'NS-2612-000005', customer_mobile: '9811100003', customer_name: 'Sunil Kumar', number_plate: 'HR51AB1234', vehicle_type: 'car', plan_id: 'PC', payment_mode: 'cash' }, D);
  if (a.assign_id) {
    const done = await step('assign verify', 'POST', '/dealer/assign/verify', { assign_id: a.assign_id, code: a.dev_code || '000000' }, D);
    st.dealerVehicle = done.vehicle_id;
    if (!a.dev_code) notes.push('assign start gave no dev code in demo mode: ' + JSON.stringify(a).slice(0, 200));
  }
  const svc = await step('assign service', 'POST', '/dealer/assign/start', { kind: 'service', customer_mobile: '9811100003', customer_name: 'Sunil Kumar', plan_id: 'SA', payment_mode: 'cash' }, D);
  if (svc.assign_id) await step('assign service verify', 'POST', '/dealer/assign/verify', { assign_id: svc.assign_id, code: svc.dev_code || '000000' }, D);
  // reset password with the mobile number (distributor)
  const fp = await step('forgot', 'POST', '/auth/forgot-password', { identifier: '9000000002' });
  const fv = await step('forgot verify', 'POST', '/auth/forgot-password/verify', { identifier: '9000000002', code: fp.dev_code });
  await step('reset', 'POST', '/auth/reset-password', { token: fv.reset_ticket, new_password: 'Fresh@12345' });
  const again = await step('login new password', 'POST', '/auth/login', { identifier: 'dealer@e2e.in', password: 'Fresh@12345' });
  st.dealer = again.access_token || D;

  // ---- every GET endpoint
  const api = (await call('GET', '/openapi.json')).data;
  const ids = { vehicle_id: st.vehicleId, tag_id: st.tagId, qr_id: st.qrId, oid: st.orderId, order_id: st.orderId, cart_id: st.cartId, doc_id: st.docId, pack_id: st.packId,
    vendor_id: 'V1', serial_no: 'NS-2612-000002', serial: 'NS-2612-000002', user_id: st.customerId, uid: st.customerId, plan_id: 'PC', incident_id: st.incidentId, batch_id: (JSON.parse(st.gen).batch_id) };
  const counts = {}; const odd = [];
  for (const [p, ops] of Object.entries(api.paths)) {
    if (!ops.get) continue;
    let path = p, skip = false;
    path = path.replace(/\{([^}]+)\}/g, (m, k) => { if (ids[k]) return encodeURIComponent(ids[k]); skip = true; return m; });
    if (skip || /\/(export|download|stream|ws|sticker|qr\.png|\.pdf|\.png|photo|image|video|audio)/.test(path)) continue;
    const token = p.startsWith('/api/admin') ? A : p.startsWith('/api/dealer') ? st.dealer : (p.startsWith('/api/public') || p.startsWith('/api/org')) ? null : C;
    if (p.startsWith('/api/org')) continue;
    let r; try { r = await call('GET', path, undefined, token); } catch (e) { odd.push(`CRASH ${path} ${e.message}`); continue; }
    counts[r.status] = (counts[r.status] || 0) + 1;
    if (r.status >= 500) bad.push(`GET ${path} -> ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
    else if (r.status >= 400 && ![401, 403, 404, 422].includes(r.status)) odd.push(`${r.status} ${path} ${JSON.stringify(r.data).slice(0, 120)}`);
    else if ([404].includes(r.status) && !/\{|incident|track|live|invite|claim|resolve|card|share/.test(p)) odd.push(`404 ${path} ${JSON.stringify(r.data).slice(0, 90)}`);
  }
  fs.writeFileSync(__dirname + '/state.json', JSON.stringify(st, null, 1));
  console.log('PART 2 bad:', bad.length); bad.forEach((b) => console.log('  BAD', b));
  console.log('notes:', notes.length ? notes : 'none');
  console.log('GET sweep statuses:', JSON.stringify(counts)); odd.slice(0, 25).forEach((o) => console.log('  ODD', o));
  console.log('stock', JSON.stringify(stock).slice(0, 120));
})().catch((e) => { console.log('CRASH', e.stack.slice(0, 400)); process.exit(1); });
