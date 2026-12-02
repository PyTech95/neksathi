// Part 6: more screens used by hand against the real backend.
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const BUILD = path.resolve(__dirname, '../../frontend/build'); const API = 'http://127.0.0.1:8765';
const st = JSON.parse(fs.readFileSync(__dirname + '/state.json', 'utf8'));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => { let p = req.url.split('?')[0]; if (p === '/') p = '/index.html'; const f = path.join(BUILD, p);
  if (fs.existsSync(f) && fs.statSync(f).isFile()) { res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); }
  else { res.writeHead(200, { 'Content-Type': 'text/html' }); fs.createReadStream(path.join(BUILD, 'index.html')).pipe(res); } });
server.listen(8768, async () => {
  const b = await chromium.launch(); const log = []; const errs = [];
  const mk = async (token) => { const ctx = await b.newContext({ viewport: { width: 360, height: 760 }, geolocation: { latitude: 28.4595, longitude: 77.0266 }, permissions: ['geolocation'] });
    await ctx.addInitScript((t) => { try { if (t) localStorage.setItem('nk_token', t); localStorage.setItem('ns_tour_done', '1'); } catch (e) {} }, token || '');
    await ctx.route('**/api/**', async (route) => { const u = new URL(route.request().url()); try { const resp = await route.fetch({ url: API + u.pathname + u.search }); await route.fulfill({ response: resp }); } catch (e) { await route.abort(); } });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push('JS ' + e.message.slice(0, 120)));
    page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400 && !/sticker\.png/.test(r.url())) errs.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')}`); });
    return page; };
  const T = { timeout: 9000 }; const tid = (x) => `[data-testid="${x}"]`;
  const step = async (page, name, fn) => { try { await fn(); log.push('ok   ' + name); } catch (e) { const ids = await page.evaluate(() => [...document.querySelectorAll('[data-testid]')].filter((x) => x.offsetParent !== null).map((x) => x.getAttribute('data-testid')).join(' ').slice(0, 500)).catch(() => ''); log.push('FAIL ' + name + ': ' + e.message.split('\n')[0].slice(0, 120) + ' | ids: ' + ids); } };
  const go = (page, u) => page.goto('http://127.0.0.1:8768' + u, { waitUntil: 'networkidle' });

  let p = await mk('');
  await step(p, 'reset password by hand with a mobile number (distributor), then log in with it', async () => {
    await go(p, '/forgot-password'); await p.fill(tid('forgot-email'), '90000 00002', T); await p.click(tid('forgot-send-btn'), T);
    const code = ((await p.textContent(tid('forgot-dev-code'), T)) || '').match(/\d{6}/)[0];
    await p.fill(tid('forgot-code'), code, T); await p.click(tid('forgot-verify-btn'), T);
    await p.fill(tid('forgot-new-password'), 'Newpass@789', T); await p.fill(tid('forgot-confirm-password'), 'Newpass@789', T); await p.click(tid('forgot-reset-btn'), T); await p.waitForSelector(tid('forgot-done'), T);
    const r = await (await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: '9000000002', password: 'Newpass@789' }) })).json(); if (!r.access_token) throw new Error('login with the new password failed');
  });
  p = await mk(st.customer);
  await step(p, 'My papers: add a PUC paper with a date, it shows in the list', async () => {
    await go(p, '/documents'); await p.click(tid('docs-add'), T); await p.click(tid('doc-type-puc'), T); await p.fill(tid('doc-date'), '2026-12-20', T); await p.click(tid('doc-save'), T);
    await p.waitForSelector(tid('doc-form'), { state: 'detached', timeout: 9000 }); const txt = await p.evaluate(() => document.body.innerText); if (!/Pollution|PUC/.test(txt) || !/Ends in|days left/.test(txt)) throw new Error('paper not in list: ' + txt.slice(0, 160).replace(/\n/g, ' '));
  });
  await step(p, 'Activate my QR: a shop sticker, car, number, Activate', async () => {
    await go(p, '/activate?serial=NS-2612-000002'); await p.waitForSelector(tid('act-found'), T); await p.click(tid('act-type-car'), T);
    await p.fill(tid('act-plate'), 'MH12PQ9087', T); await p.click(tid('act-activate'), T); await p.waitForSelector(tid('act-done'), T);
  });
  await step(p, 'Reach safely timer: start, 15 minutes more, I am safe', async () => {
    await go(p, '/safety'); await p.click(tid('stm-15'), T); await p.fill(tid('stm-note'), 'Auto to home', T); await p.click(tid('stm-start'), T); await p.waitForSelector(tid('stm-running'), T);
    const c1 = await p.textContent(tid('stm-clock')); await p.click(tid('stm-more'), T); await p.waitForTimeout(900); const c2 = await p.textContent(tid('stm-clock'));
    if (!(parseInt(c2) > parseInt(c1))) throw new Error(`clock ${c1} -> ${c2}`);
    await p.click(tid('stm-safe'), T); await p.waitForSelector(tid('stm-start'), T); const m = await p.textContent(tid('stm-msg'), T); if (!/Nobody/.test(m)) throw new Error('message: ' + m);
  });
  await step(p, 'Fake call: rings after 10 seconds, answer, end', async () => {
    await p.fill(tid('fake-name'), 'Papa', T); await p.click(tid('fake-start'), T); await p.waitForSelector(tid('fake-call-screen'), { timeout: 15000 });
    if ((await p.textContent(tid('fake-caller'))) !== 'Papa') throw new Error('caller name'); await p.click(tid('fake-answer'), T); await p.waitForTimeout(1200); await p.click(tid('fake-end'), T); await p.waitForSelector(tid('fake-call-screen'), { state: 'detached', timeout: 5000 });
  });
  await step(p, 'Vehicle page: lost mode on shows "Get help", tell the community, lost mode off', async () => {
    await go(p, '/vehicle/' + st.vehicleId); await p.click(tid('toggle-lost-mode'), T); await p.waitForSelector(tid('lost-help'), T);
    await p.click(tid('lost-tell'), T); const m = await p.textContent(tid('lost-msg'), T); if (!/Posted|already told/.test(m)) throw new Error('message: ' + m);
    await p.click(tid('toggle-lost-mode'), T); await p.waitForSelector(tid('lost-help'), { state: 'detached', timeout: 6000 });
  });
  await step(p, 'Settings and language: switch to Hindi on the scan page, Tamil too', async () => {
    const q = await mk(''); await q.goto('http://127.0.0.1:8768/scan/' + st.qrId, { waitUntil: 'networkidle' });
    if (await q.$(tid('first-scan-other'))) await q.click(tid('first-scan-other'));
    await q.selectOption(tid('scan-lang'), 'hi'); let t1 = await q.textContent(tid('scan-choose')); if (!/[ऀ-ॿ]/.test(t1)) throw new Error('not Hindi');
    await q.selectOption(tid('scan-lang'), 'ta'); t1 = await q.textContent(tid('scan-choose')); if (!/[஀-௿]/.test(t1)) throw new Error('not Tamil');
    await q.selectOption(tid('scan-lang'), 'en'); t1 = await q.textContent(tid('scan-choose')); if (!/How can we help/.test(t1)) throw new Error('not English again');
  });
  console.log(log.join('\n')); console.log('errors:', errs.length ? [...new Set(errs)] : 'none');
  await b.close(); server.close();
});
