const fs = require('fs'); const B = 'http://127.0.0.1:8765';
const st = JSON.parse(fs.readFileSync(__dirname + '/state.json', 'utf8'));
(async () => {
  const api = await (await fetch(B + '/openapi.json')).json();
  const ids = { vehicle_id: st.vehicleId, tag_id: st.tagId, qr_id: st.qrId, oid: st.orderId, order_id: st.orderId, cart_id: st.cartId, doc_id: st.docId, pack_id: st.packId, vendor_id: 'V1', serial_no: 'NS-2612-000002', user_id: st.customerId, plan_id: 'PC', incident_id: st.incidentId };
  const counts = {}; const bad = [];
  for (const [p, ops] of Object.entries(api.paths)) {
    if (!ops.get || p.startsWith('/api/google-drive')) continue;
    let skip = false; const path = p.replace(/\{([^}]+)\}/g, (m, k) => { if (ids[k]) return encodeURIComponent(ids[k]); skip = true; return m; });
    if (skip || /\/(export|download|stream|ws|sticker|\.pdf|\.png|photo|image|video|audio)/.test(path)) continue;
    const token = p.startsWith('/api/admin') ? st.admin : p.startsWith('/api/dealer') ? st.dealer : p.startsWith('/api/org') ? st.org : p.startsWith('/api/public') ? null : st.customer;
    const r = await fetch(B + path, { headers: token ? { authorization: 'Bearer ' + token } : {}, signal: AbortSignal.timeout(20000) }).catch((e) => ({ status: 'ERR' }));
    counts[r.status] = (counts[r.status] || 0) + 1; if (r.status >= 500 || r.status === 'ERR') bad.push(`${r.status} GET ${path}`);
  }
  console.log('GET sweep after the write test:', JSON.stringify(counts)); bad.forEach((b) => console.log('  BAD', b)); if (!bad.length) console.log('NO SERVER ERRORS');
})();
