// Part 8: every screen on every device size, with real data.
// One load per screen, then the window is resized through the whole device list.
// usage: node responsive.cjs [roles] [lang] [theme]     roles: web,public,customer,admin,dealer,org
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const BUILD = path.resolve(__dirname, '../../frontend/build'); const API = 'http://127.0.0.1:8765';
const st = JSON.parse(fs.readFileSync(__dirname + '/state.json', 'utf8'));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html'; const f = path.join(BUILD, p);
  if (fs.existsSync(f) && fs.statSync(f).isFile()) { res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); }
  else { res.writeHead(200, { 'Content-Type': 'text/html' }); fs.createReadStream(path.join(BUILD, 'index.html')).pipe(res); } });
const DEVICES = [
  ['fold-closed 280', 280, 653], ['small phone 320', 320, 568], ['fold cover 344', 344, 882], ['android 360', 360, 640], ['android tall 360', 360, 800], ['iphone 375', 375, 667],
  ['iphone 390', 390, 844], ['xiaomi 393', 393, 873], ['pixel 412', 412, 915], ['iphone max 430', 430, 932],
  ['phone landscape 667', 667, 375], ['phone landscape 844', 844, 390], ['phone landscape 915', 915, 412],
  ['small tablet 600', 600, 960], ['ipad 768', 768, 1024], ['ipad air 820', 820, 1180], ['fold open 884', 884, 1104], ['ipad landscape 1024', 1024, 768],
  ['laptop 1280', 1280, 720], ['laptop 1366', 1366, 768], ['desktop 1440', 1440, 900], ['desktop 1920', 1920, 1080],
];
const src = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/App.js'), 'utf8');
const routes = [...src.matchAll(/<Route path="([^"]+)" element=\{(.*?)\} \/>/g)].map((m) => ({ path: m[1], el: m[2] }));
const ids = { '/vehicle/:id': st.vehicleId, '/tag/:id': st.tagId, '/track/:id': st.vehicleId, '/orders/:id': st.orderId, '/paid/:cartId': st.cartId, '/scan/:qrId': st.qrId, '/t/:qrId': st.tagQr, '/claim/:serial': 'NS-2612-000003' };
const multi = { '/solutions/:slug': ['vehicle-safety', 'family-guardian', 'smart-qr'], '/for/:persona': ['families', 'schools'] };
const expand = (p) => multi[p] ? multi[p].map((s) => p.replace(/:[A-Za-z]+/, s)) : ids[p] ? [p.replace(/:[A-Za-z]+/, ids[p])] : (p.includes(':') || p.includes('*')) ? [] : [p];
const role = (r) => r.path.startsWith('/admin') ? 'admin' : r.path.startsWith('/dealer') ? 'dealer' : r.path.startsWith('/org') ? 'org' : /<Protected>|PayReturnGate/.test(r.el) ? 'customer' : /WebOnly|LegalPage|<Home \/>/.test(r.el) ? 'web' : 'public';
const want = (process.argv[2] || 'web,public,customer,admin,dealer,org').split(','); const lang = process.argv[3] || 'en', theme = process.argv[4] || 'light';

const CHECK = () => {
  const vw = document.documentElement.clientWidth, vh = window.innerHeight; const out = [];
  const over = document.documentElement.scrollWidth - vw; if (over > 1) out.push('SIDEWAYS SCROLL +' + over + 'px');
  const name = (el) => (el.getAttribute('data-testid') ? '[' + el.getAttribute('data-testid') + ']' : el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '')) + ' "' + (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 28) + '"';
  const clipped = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const s = getComputedStyle(a); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) return a; } return null; };
  const seen = new Set(); let cut = 0, off = 0, small = 0;
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
    if (el.closest('details:not([open])') && !el.closest('summary')) continue;      // inside a closed menu: not on screen
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
    // 1. sticks out of the screen sideways (and nothing clips or scrolls it on purpose)
    if ((r.right > vw + 2 || r.left < -2) && r.left < vw && r.right > 0 && off < 3) {
      const c = clipped(el); const fixedOff = cs.position === 'fixed' && (r.left >= vw || r.right <= 0);
      if (!c && !fixedOff && !el.closest('.leaflet-container,svg,[aria-hidden=true]')) { const k = 'OUT ' + name(el); if (!seen.has(k)) { seen.add(k); off += 1; out.push(k + ' right=' + Math.round(r.right) + '/' + vw); } }
    }
    // 2. text cut off with no "…" (a label that does not fit)
    if (cut < 3 && el.children.length === 0 && (el.innerText || '').trim().length > 2 && el.scrollWidth > el.clientWidth + 3 && cs.overflowX !== 'visible' && cs.textOverflow !== 'ellipsis' && cs.whiteSpace === 'nowrap' && !/(auto|scroll)/.test(cs.overflowX) && !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) {
      const k = 'CUT TEXT ' + name(el); if (!seen.has(k)) { seen.add(k); cut += 1; out.push(k); } }
    // 3. buttons too small to tap (phones and tablets)
    if (vw <= 1024 && small < 3 && (el.tagName === 'BUTTON' || (el.tagName === 'A' && /btn|ns-btn|big-action/.test(el.className || ''))) && r.top < vh * 3 && (r.height < 30 || r.width < 30) && !el.classList.contains('tap-area') && !el.closest('.leaflet-container,[aria-hidden=true],.cx-phone')) {
      const k = 'SMALL TAP ' + name(el) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height); if (!seen.has(k)) { seen.add(k); small += 1; out.push(k); } }
  }
  // 4. the end of the page hidden behind the bottom bar
  const nav = document.querySelector('.bottom-nav');
  if (nav && getComputedStyle(nav).display !== 'none') {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const bars = [...document.querySelectorAll('.ns-cartbar')].filter((b) => getComputedStyle(b).display !== 'none').map((b) => b.getBoundingClientRect().top);
    const limit = Math.min(nav.getBoundingClientRect().top, ...bars); let worst = null;
    document.querySelectorAll('main *, .page *, .ns-page *').forEach((el) => {
      if (el.children.length || el.closest('.bottom-nav,.ns-cartbar,.topnav,.nk-bg,.nk-grain,.ns-sos,[aria-hidden=true],[role=dialog]')) return;
      const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || getComputedStyle(el).position === 'fixed') return;
      if (r.bottom > limit + 1 && r.top < innerHeight && (!worst || r.bottom > worst.b)) worst = { b: Math.round(r.bottom), t: (el.innerText || el.tagName).trim().slice(0, 24) };
    });
    if (worst) out.push('END HIDDEN behind the bottom bar: "' + worst.t + '" ' + worst.b + '>' + Math.round(limit));
    window.scrollTo(0, 0);
  }
  return out;
};

server.listen(8769, async () => {
  const b = await chromium.launch(); const found = {}; const counts = {};
  for (const who of want) {
    const token = { customer: st.customer, admin: st.admin, dealer: st.dealer, org: st.org }[who];
    const ctx = await b.newContext({ viewport: { width: 360, height: 760 }, geolocation: { latitude: 28.4595, longitude: 77.0266 }, permissions: ['geolocation'] });
    await ctx.addInitScript(([t, l, th]) => { try { if (t) localStorage.setItem('nk_token', t); localStorage.setItem('nk_lang', l); localStorage.setItem('nk_theme', th); localStorage.setItem('ns_tour_done', '1'); } catch (e) {} }, [token || '', lang, theme]);
    await ctx.route('**/api/**', async (route) => { const u = new URL(route.request().url()); try { const resp = await route.fetch({ url: API + u.pathname + u.search }); await route.fulfill({ response: resp }); } catch (e) { await route.abort(); } });
    const list = routes.filter((r) => role(r) === who).flatMap((r) => expand(r.path)); counts[who] = list.length;
    const queue = [...list];
    const worker = async () => { const page = await ctx.newPage();
      for (let url = queue.shift(); url; url = queue.shift()) {
        try { await page.setViewportSize({ width: 360, height: 760 }); await page.goto('http://127.0.0.1:8769' + url, { waitUntil: 'networkidle', timeout: 20000 }); } catch (e) { (found[`[${who}] ${url}`] ||= {})['LOAD ' + e.message.slice(0, 50)] = ['-']; continue; }
        await page.waitForTimeout(400);
        for (const [dn, w, h] of DEVICES) {
          await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(170);
          const issues = await page.evaluate(CHECK).catch(() => []);
          for (const i of issues) { const key = i.replace(/ right=\d+\/\d+| \d+x\d+$| \d+>\d+$|\+\d+px/g, ''); ((found[`[${who}] ${url}`] ||= {})[key] ||= []).push(w + (i.match(/\+\d+px/) || [''])[0]); }
        }
      }
      await page.close(); };
    await Promise.all([worker(), worker(), worker(), worker()]);
    await ctx.close();
  }
  const pages = Object.keys(found); let lines = 0;
  console.log(`screens: ${JSON.stringify(counts)} x ${DEVICES.length} device sizes, lang=${lang} theme=${theme}`);
  const agg = {};
  for (const p of pages) for (const [k, ws] of Object.entries(found[p])) { const kind = k.split(' ')[0] + (k.startsWith('SMALL') || k.startsWith('CUT') || k.startsWith('END') || k.startsWith('SIDEWAYS') ? ' ' + k.split(' ')[1] : ''); (agg[k] ||= { pages: new Set(), ws: new Set() }); agg[k].pages.add(p); ws.forEach((w) => agg[k].ws.add(String(w))); }
  const rows = Object.entries(agg).sort((a, c) => c[1].pages.size - a[1].pages.size);
  for (const [k, v] of rows.slice(0, 60)) { const ps = [...v.pages]; console.log(`${k}  | widths: ${[...v.ws].slice(0, 12).join(',')}  | on ${ps.length} screen(s): ${ps.slice(0, 3).join(' ; ')}${ps.length > 3 ? ' …' : ''}`); lines += 1; }
  if (!lines) console.log('NO RESPONSIVE PROBLEMS FOUND');
  await b.close(); server.close();
});
