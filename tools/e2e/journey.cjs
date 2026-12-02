// Part 1: a real journey through the API (admin, customer, stranger, distributor),
// then every GET endpoint with the ids made on the way. Writes state.json for the screen crawl.
const fs = require('fs');
const B = 'http://127.0.0.1:8765';
const bad = [], notes = [];
async function call(method, path, body, token) {
  const r = await fetch(B + '/api' + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null; const txt = await r.text(); try { data = JSON.parse(txt); } catch { data = txt.slice(0, 200); }
  return { status: r.status, data };
}
async function step(name, method, path, body, token, ok = [200]) {
  const r = await call(method, path, body, token);
  if (!ok.includes(r.status)) bad.push(`${name}: ${method} ${path} -> ${r.status} ${JSON.stringify(r.data).slice(0, 220)}`);
  return r.data || {};
}
const otpLogin = async (phone) => {
  const q = await step('otp request ' + phone, 'POST', '/auth/otp/request', { phone });
  const v = await step('otp verify ' + phone, 'POST', '/auth/otp/verify', { phone, code: q.dev_code });
  return v;
};
(async () => {
  const st = {};
  const adm = await step('admin login', 'POST', '/auth/login', { identifier: 'admin@e2e.in', password: 'Test@12345' });
  const dl = await step('dealer login', 'POST', '/auth/login', { identifier: '9000000002', password: 'Test@12345' });
  st.admin = adm.access_token; st.dealer = dl.access_token;
  const A = st.admin, D = st.dealer;

  // ---- customer: login, name, a car and a bag, pay for both and a safety pack
  const c1 = await otpLogin('9811100001'); const C = c1.access_token; st.customer = C; st.customerId = c1.user?.id;
  if (c1.is_new !== true) notes.push('a first OTP login did not say is_new');
  await step('set name', 'PUT', '/auth/me', { name: 'Asha Verma' }, C);
  const veh = await step('add vehicle', 'POST', '/vehicles', { number_plate: 'HR26DK8337', vehicle_type: 'car', brand: 'Maruti', model: 'Swift', color: 'White' }, C, [200, 201]);
  const tag = await step('add tag', 'POST', '/tags', { name: 'School bag', tag_type: 'bag' }, C, [200, 201]);
  st.vehicleId = veh.id; st.tagId = tag.id; st.qrId = veh.qr_id; st.tagQr = tag.qr_id;
  const addr = { name: 'Asha Verma', phone: '9811100001', line1: 'House 12, Sector 14', city: 'Gurugram', pincode: '122001' };
  const cart = await step('cart checkout', 'POST', '/cart/checkout', { items: [{ kind: 'vehicle', id: veh.id, plan_id: 'PC' }, { kind: 'tag', id: tag.id, plan_id: 'Tbag' }, { kind: 'service', id: 'SF', plan_id: 'SF' }], address: addr }, C);
  st.cartId = cart.cart_id;
  if (cart.amount_paise !== 59900 + 9900 + 19900) notes.push('cart total is ' + cart.amount_paise);
  await step('cart verify', 'POST', '/cart/verify', { cart_id: cart.cart_id }, C);
  const orders = await step('my orders', 'GET', '/me/orders', undefined, C);
  st.orderId = (orders.items || [])[0]?.id;
  if ((orders.items || []).length !== 2) notes.push('orders after one cart: ' + (orders.items || []).length);
  const veh2 = await step('vehicle after pay', 'GET', '/vehicles/' + veh.id, undefined, C);
  if (veh2.plan_status !== 'active') notes.push('vehicle plan after pay: ' + veh2.plan_status);
  const svc = await step('my services', 'GET', '/me/services', undefined, C);

  // ---- papers, parked spot, note, lost alert, timer (needs family)
  const doc = await step('add paper', 'POST', '/me/documents', { doc_type: 'insurance', vehicle_id: veh.id, expires_on: '2027-06-21', number: 'POL 1', remind: true }, C, [200, 201]);
  st.docId = doc.id;
  await step('parked', 'PUT', `/vehicles/${veh.id}/parked`, { latitude: 28.4595, longitude: 77.0266, note: 'Level 2' }, C);
  await step('scan info', 'PUT', `/vehicles/${veh.id}/scan-info`, { note: 'Back in 10 minutes', hours: 1, blood_group: 'O+' }, C);
  await step('timer without family', 'POST', '/me/safe-timer', { minutes: 15 }, C, [400]);
  const fam = await step('create family', 'POST', '/family', { name: 'Verma family' }, C, [200, 201]);
  const c2 = await otpLogin('9811100002'); st.customer2 = c2.access_token;
  await step('name 2', 'PUT', '/auth/me', { name: 'Ravi Verma' }, c2.access_token);
  const code = fam.invite_code || fam.code || (fam.family || {}).invite_code;
  if (code) await step('join family', 'POST', '/family/join', { code, invite_code: code }, c2.access_token, [200, 201]);
  else notes.push('family create gave no invite code: ' + JSON.stringify(fam).slice(0, 160));
  await step('sos recipients', 'PUT', '/me/sos-recipients', { user_ids: [c2.user?.id] }, C);
  await step('timer start', 'POST', '/me/safe-timer', { minutes: 15, note: 'Home', latitude: 28.45, longitude: 77.02 }, C);
  await step('timer more', 'POST', '/me/safe-timer/more', { minutes: 15 }, C);
  await step('timer safe', 'POST', '/me/safe-timer/safe', undefined, C);
  const sos = await step('sos', 'POST', '/me/sos', { latitude: 28.45, longitude: 77.02, message: 'test', source: 'app' }, C);
  await step('sos ack', 'POST', `/me/sos-events/${sos.id}/ack`, undefined, C);
  await step('community join', 'POST', '/community/join', undefined, c2.access_token);
  await step('lost mode', 'POST', `/vehicles/${veh.id}/lost_mode`, { enabled: true }, C);
  await step('lost alert', 'POST', '/me/lost-alert', { kind: 'vehicle', id: veh.id, text: 'Sector 14 market' }, C);
  await step('public link', 'GET', `/me/public-link?kind=vehicle&id=${veh.id}`, undefined, C);
  await step('lost mode off', 'POST', `/vehicles/${veh.id}/lost_mode`, { enabled: false }, C);

  // ---- a stranger scans the car
  const pub = await step('public lookup', 'GET', '/public/qr/' + veh.qr_id);
  if (!pub.first_scan || pub.owner_note !== 'Back in 10 minutes' || pub.blood_group !== 'O+') notes.push('public lookup: ' + JSON.stringify(pub).slice(0, 200));
  await step('first scan', 'POST', `/public/qr/${veh.qr_id}/first-scan`, { mine: false });
  const al = await step('scan alert', 'POST', `/public/qr/${veh.qr_id}/alert`, { type: 'emergency', scanner_note: 'Accident near gate', scanner_lat: 28.45, scanner_lng: 77.02 });
  st.incidentId = al.incident_id || al.id;
  await step('tag lookup', 'GET', '/public/tag/' + tag.qr_id);
  await step('tag alert', 'POST', `/public/tag/${tag.qr_id}/alert`, { type: 'found', scanner_note: 'Found at school gate' });
  const feed = await step('owner alerts', 'GET', '/alerts', undefined, C);

  // ---- admin: stock, a pack, plans
  const gen = await step('generate stock', 'POST', '/admin/qr/generate-bulk', { count: 4, batch_label: 'E2E', product_type: 'vehicle' }, A);
  const genD = await step('generate for dealer', 'POST', '/admin/qr/generate-bulk', { count: 3, batch_label: 'E2E dealer', product_type: 'vehicle', vendor_id: 'V1' }, A);
  const inv = await step('admin inventory', 'GET', '/admin/qr/inventory?limit=50', undefined, A, [200, 404]);
  const pack = await step('create pack', 'POST', '/admin/packs', { name: 'Family pack', items: [{ kind: 'vehicle', type: 'car', plan_id: 'PC' }, { kind: 'service', plan_id: 'SF' }], price_cents: 69900 }, A, [200, 201]);
  st.packId = pack.id;
  await step('credit dealer wallet', 'POST', '/admin/wallets/dealer/V1/credit', { amount_rupees: 5000, note: 'advance' }, A);
  st.gen = JSON.stringify(gen).slice(0, 300); st.genD = JSON.stringify(genD).slice(0, 300);
  fs.writeFileSync(__dirname + '/state.json', JSON.stringify(st, null, 1));
  console.log('JOURNEY bad:', bad.length); bad.forEach((b) => console.log('  BAD', b));
  console.log('notes:', notes.length ? notes : 'none');
  console.log('svc', JSON.stringify(svc).slice(0, 160)); console.log('feed', (feed.items || feed || []).length, '| gen', st.gen.slice(0, 200));
})().catch((e) => { console.log('JOURNEY CRASH', e.message); process.exit(1); });
