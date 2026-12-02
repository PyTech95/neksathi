// Part 4: the main customer journey by hand, in the real app against the real backend:
// OTP login -> tour -> name -> Buy a QR (car) -> checkout -> pay (test mode) -> paid -> vehicle page -> stranger scans.
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const BUILD = path.resolve(__dirname, '../../frontend/build'); const API = 'http://127.0.0.1:8765'; const O = __dirname + '/';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => { let p = req.url.split('?')[0]; if (p === '/') p = '/index.html'; const f = path.join(BUILD, p);
  if (fs.existsSync(f) && fs.statSync(f).isFile()) { res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); }
  else { res.writeHead(200, { 'Content-Type': 'text/html' }); fs.createReadStream(path.join(BUILD, 'index.html')).pipe(res); } });
const PHONE = process.argv[2] || '9811100009';
server.listen(8767, async () => {
  const b = await chromium.launch(); const log = []; const apiErr = [];
  const ctx = await b.newContext({ viewport: { width: 360, height: 760 }, geolocation: { latitude: 28.4595, longitude: 77.0266 }, permissions: ['geolocation'] });
  await ctx.route('**/api/**', async (route) => { const u = new URL(route.request().url()); try { const resp = await route.fetch({ url: API + u.pathname + u.search }); await route.fulfill({ response: resp }); } catch (e) { await route.abort(); } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => apiErr.push('JS ' + e.message.slice(0, 120)));
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) apiErr.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  const ids = () => page.evaluate(() => [...document.querySelectorAll('[data-testid]')].filter((e) => e.offsetParent !== null).map((e) => e.getAttribute('data-testid')).join(' ').slice(0, 700));
  const at = () => page.evaluate(() => location.pathname + location.search);
  const step = async (name, fn) => { try { await fn(); log.push('ok   ' + name + ' @ ' + await at()); return true; } catch (e) { log.push('FAIL ' + name + ': ' + e.message.split('\n')[0].slice(0, 110) + ' @ ' + await at() + ' | ids: ' + await ids()); return false; } };
  const T = { timeout: 8000 };
  const tid = (x) => `[data-testid="${x}"]`;
  await page.goto('http://127.0.0.1:8767/otp-login', { waitUntil: 'networkidle' });
  let ok = await step('type the mobile number and ask for the code', async () => { await page.fill(tid('otp-phone'), PHONE, T); await page.click(tid('otp-request-btn'), T); await page.waitForSelector(tid('otp-code'), T); });
  ok = ok && await step('the code shows in test mode; verify', async () => { const code = ((await page.textContent(tid('otp-dev-code'), T)) || '').match(/\d{6}/)[0]; await page.fill(tid('otp-code'), code, T); await page.click(tid('otp-verify-btn'), T); await page.waitForURL('**/dashboard', T); });
  ok = ok && await step('first-time tour, then skip', async () => { await page.waitForSelector(tid('app-tour'), T); await page.click(tid('tour-next'), T); await page.click(tid('tour-skip'), T); });
  ok = ok && await step('name sheet', async () => { await page.fill(tid('welcome-name-input'), 'Meena Devi', T); await page.click(tid('welcome-name-save'), T); await page.waitForSelector(tid('welcome-name'), { state: 'detached', timeout: 8000 }); });
  await page.screenshot({ path: O + 'ui-1-home.png' });
  ok = ok && await step('Buy a QR: tick Car', async () => { await page.goto('http://127.0.0.1:8767/shop', { waitUntil: 'networkidle' }); await page.click(tid('shop-tick-car'), T); await page.waitForTimeout(500); });
  if (ok && await page.$(tid('sheet-use-plan'))) await step('plan sheet: use this plan', async () => { await page.click(tid('sheet-use-plan'), T); });
  ok = ok && await step('continue to checkout', async () => { await page.click(tid('shop-continue'), T); await page.waitForURL('**/checkout', T); await page.waitForTimeout(600); });
  ok = ok && await step('checkout: vehicle number and address', async () => {
    await page.fill(tid('co-plate-car-0'), 'UP16CD4321', T);
    for (const [k, v] of [['co-name', 'Meena Devi'], ['co-phone', PHONE], ['co-line1', 'House 7, Sector 22'], ['co-city', 'Noida'], ['co-pincode', '201301']]) { const el = await page.$(tid(k)); if (el && !(await el.inputValue())) await el.fill(v); }
  });
  await page.screenshot({ path: O + 'ui-2-checkout.png', fullPage: true });
  ok = ok && await step('pay (test mode)', async () => { await page.click(tid('co-pay'), T); await page.waitForURL('**/paid/**', { timeout: 15000 }); await page.waitForSelector(tid('paid-page'), T); });
  await page.screenshot({ path: O + 'ui-3-paid.png', fullPage: true });
  let qr = '', vid = '';
  ok = ok && await step('the car is in My vehicles with an active plan', async () => {
    const tok = await page.evaluate(() => localStorage.getItem('nk_token'));
    const v = await (await fetch(API + '/api/vehicles', { headers: { authorization: 'Bearer ' + tok } })).json();
    const car = v.find((x) => x.number_plate === 'UP16CD4321'); if (!car || car.plan_status !== 'active') throw new Error('vehicle: ' + JSON.stringify(v).slice(0, 150));
    qr = car.qr_id; vid = car.id;
    await page.goto('http://127.0.0.1:8767/vehicle/' + vid, { waitUntil: 'networkidle' }); await page.waitForSelector(tid('vehicle-extras'), T);
  });
  ok = ok && await step('save where I parked (real location) and a note for the sticker', async () => {
    await page.click(tid('vx-park'), T); await page.waitForSelector(tid('vx-way'), T);
    await page.click(tid('vx-quick-1'), T); await page.click(tid('vx-note-save'), T); await page.waitForSelector(tid('vx-note-on'), T);
  });
  // a stranger scans the sticker (no login)
  const ctx2 = await b.newContext({ viewport: { width: 360, height: 760 } });
  await ctx2.route('**/api/**', async (route) => { const u = new URL(route.request().url()); try { const resp = await route.fetch({ url: API + u.pathname + u.search }); await route.fulfill({ response: resp }); } catch (e) { await route.abort(); } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => apiErr.push('JS(scan) ' + e.message.slice(0, 120)));
  p2.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 400) apiErr.push(`(scan) ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  const ids2 = () => p2.evaluate(() => [...document.querySelectorAll('[data-testid]')].filter((e) => e.offsetParent !== null).map((e) => e.getAttribute('data-testid')).join(' ').slice(0, 600));
  const step2 = async (name, fn) => { try { await fn(); log.push('ok   ' + name); return true; } catch (e) { log.push('FAIL ' + name + ': ' + e.message.split('\n')[0].slice(0, 110) + ' | ids: ' + await ids2()); return false; } };
  ok = ok && await step2('stranger opens the scan page: first-scan question, owner note', async () => {
    await p2.goto('http://127.0.0.1:8767/scan/' + qr, { waitUntil: 'networkidle' });
    await p2.waitForSelector(tid('first-scan-sheet'), T); await p2.click(tid('first-scan-other'), T);
    const note = await p2.textContent(tid('scan-owner-note'), T); if (!/Back in 10 minutes/.test(note)) throw new Error('note: ' + note);
  });
  ok = ok && await step2('Emergency: 112 help shows, photo skipped, alert sent', async () => {
    await p2.click(tid('choose-emergency'), T); await p2.click('button:has-text("Skip photo")', T);
    await p2.waitForSelector(tid('call-112'), T);
    log.push('emergency ids: ' + await ids2());
  });
  ok = ok && await step2('send the emergency alert without a photo; the waiting screen shows', async () => {
    await p2.fill(tid('scan-note-input'), 'Accident near the main gate', T);
    const off = await p2.$eval(tid('alert-emergency-btn'), (e) => e.disabled); if (off) throw new Error('the Emergency button is disabled without a photo');
    await p2.click(tid('alert-emergency-btn'), T); await p2.waitForSelector(tid('alert-sent') + ', ' + tid('scan-waiting') + ', ' + tid('countdown-ring'), { timeout: 12000 });
  });
  await p2.screenshot({ path: O + 'ui-4-scan.png', fullPage: true });
  ok = ok && await step('the owner sees the alert in Alerts', async () => {
    await page.goto('http://127.0.0.1:8767/alerts', { waitUntil: 'networkidle' }); await page.waitForTimeout(600);
    const txt = await page.evaluate(() => document.body.innerText); if (!/Accident near the main gate|Emergency|UP16CD4321|UP 16 CD 4321/i.test(txt)) throw new Error('alert not on the page: ' + txt.slice(0, 200).replace(/\n/g, ' '));
  });
  await page.screenshot({ path: O + 'ui-5-alerts.png', fullPage: true });
  log.push('checkout done');
  await page.screenshot({ path: O + 'ui-2-checkout.png', fullPage: true });
  fs.writeFileSync(O + 'ui-state.json', JSON.stringify(await ctx.storageState()));
  console.log(log.join('\n')); console.log('errors:', apiErr.length ? [...new Set(apiErr)] : 'none');
  await b.close(); server.close();
});
