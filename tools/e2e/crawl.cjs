// Part 3: every screen of the app in a phone-size browser, against the real backend.
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const BUILD = path.resolve(__dirname, '../../frontend/build'); const API = 'http://127.0.0.1:8765';
const st = JSON.parse(fs.readFileSync(__dirname + '/state.json', 'utf8'));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => { let p = req.url.split('?')[0]; if (p === '/') p = '/index.html'; const f = path.join(BUILD, p);
  if (fs.existsSync(f) && fs.statSync(f).isFile()) { res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); }
  else { res.writeHead(200, { 'Content-Type': 'text/html' }); fs.createReadStream(path.join(BUILD, 'index.html')).pipe(res); } });
const src = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/App.js'), 'utf8');
const routes = [...src.matchAll(/<Route path="([^"]+)" element=\{(.*?)\} \/>/g)].map((m) => ({ path: m[1], el: m[2] }));
const ids = { '/vehicle/:id': st.vehicleId, '/tag/:id': st.tagId, '/track/:id': st.vehicleId, '/orders/:id': st.orderId, '/paid/:cartId': st.cartId, '/scan/:qrId': st.qrId, '/t/:qrId': st.tagQr, '/claim/:serial': 'NS-2612-000002' };
const fill = (p) => { if (ids[p]) return p.replace(/:[A-Za-z]+/, ids[p]); return p.includes(':') || p.includes('*') ? null : p; };
const role = (r) => r.path.startsWith('/admin') ? 'admin' : r.path.startsWith('/dealer') ? 'dealer' : r.path.startsWith('/org') ? 'org' : /<Protected>|PayReturnGate/.test(r.el) ? 'customer' : 'public';
const only = process.argv[2] ? process.argv[2].split(',') : null;
const lang = process.argv[3] || 'en', theme = process.argv[4] || 'light', W = Number(process.argv[5] || 360);
server.listen(8766, async () => {
  const b = await chromium.launch(); const report = []; const counts = {};
  for (const who of ['public', 'customer', 'admin', 'dealer', 'org']) {
    if (only && !only.includes(who)) continue;
    const token = { customer: st.customer, admin: st.admin, dealer: st.dealer, org: st.org }[who];
    const ctx = await b.newContext({ viewport: { width: W, height: 760 }, geolocation: { latitude: 28.4595, longitude: 77.0266 }, permissions: ['geolocation'] });
    await ctx.addInitScript(([t, l, th]) => { try { if (t) localStorage.setItem('nk_token', t); localStorage.setItem('nk_lang', l); localStorage.setItem('nk_theme', th); localStorage.setItem('ns_tour_done', '1'); } catch (e) {} }, [token || '', lang, theme]);
    await ctx.route('**/api/**', async (route) => { const u = new URL(route.request().url()); try { const resp = await route.fetch({ url: API + u.pathname + u.search }); await route.fulfill({ response: resp }); } catch (e) { await route.abort(); } });
    const list = routes.filter((r) => role(r) === who).map((r) => ({ ...r, url: fill(r.path) })).filter((r) => r.url);
    counts[who] = list.length;
    for (const r of list) {
      const page = await ctx.newPage(); const issues = [];
      page.on('pageerror', (e) => issues.push('JS ERROR ' + e.message.slice(0, 140)));
      page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|WebSocket|favicon|net::/.test(m.text())) issues.push('console ' + m.text().slice(0, 140)); });
      page.on('response', (resp) => { const u = resp.url(); if (u.includes('/api/') && resp.status() >= 400) { const pth = new URL(u).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id'); issues.push(`API ${resp.status()} ${resp.request().method()} ${pth}`); } });
      try { await page.goto('http://127.0.0.1:8766' + r.url, { waitUntil: 'networkidle', timeout: 15000 }); } catch (e) { issues.push('LOAD ' + e.message.slice(0, 80)); }
      await page.waitForTimeout(700);
      const info = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, len: (document.body.innerText || '').trim().length,
        bad: ((document.body.innerText || '').match(/(Could not load|Something went wrong|Failed to load|\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date)[^\n]{0,40}/) || [''])[0], at: location.pathname })).catch(() => ({ len: -1 }));
      if (info.sw > info.cw + 1) issues.push(`OVERFLOW ${info.sw}>${info.cw}`);
      if (info.len >= 0 && info.len < 25) issues.push('BLANK page (' + info.len + ' chars)');
      if (info.bad) issues.push('TEXT "' + info.bad.slice(0, 60) + '"');
      if (info.at && info.at !== r.url.split('?')[0] && !/^\/(app|dashboard)$/.test(r.url)) issues.push('WENT TO ' + info.at);
      const uniq = [...new Set(issues)];
      if (uniq.length) report.push(`[${who}] ${r.url}: ${uniq.join(' | ')}`);
      await page.close();
    }
    await ctx.close();
  }
  console.log('screens:', JSON.stringify(counts), `lang=${lang} theme=${theme} width=${W}`); console.log(report.length ? report.join('\n') : 'NO ISSUES');
  await b.close(); server.close();
});
