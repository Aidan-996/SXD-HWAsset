'use strict';
const puppeteer = require('puppeteer-core');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const BASE = 'http://127.0.0.1:8897';
const INST = path.resolve(__dirname, '..', 'v42test');
const SHOTS = path.join(__dirname, 'shots');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const sleep = (ms) => new Promise((s) => setTimeout(s, ms));
function req(p, opts = {}) {
  return new Promise((res, rej) => {
    const u = new URL(BASE + p);
    const body = opts.body ? Buffer.from(JSON.stringify(opts.body)) : null;
    const h = Object.assign({}, opts.headers || {});
    if (body) { h['Content-Type'] = 'application/json'; h['Content-Length'] = body.length; }
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: opts.method || (body ? 'POST' : 'GET'), headers: h }, (rs) => {
      const c = []; rs.on('data', (x) => c.push(x)); rs.on('end', () => { let j = null; try { j = JSON.parse(Buffer.concat(c).toString()); } catch (_) {} res({ status: rs.statusCode, headers: rs.headers, json: j }); });
    });
    r.on('error', rej); if (body) r.write(body); r.end();
  });
}

(async () => {
  const srv = spawn(process.execPath, [path.join(INST, 'server', 'index.js')], { cwd: INST, env: Object.assign({}, process.env, { PORT: '8897' }), stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 60; i++) { await sleep(300); try { if ((await req('/')).status === 200) break; } catch (_) {} }
  const lg = await req('/api/login', { body: { username: 'admin', password: 'mt2026test' } });
  const cookie = String(lg.headers['set-cookie'] || '').split(';')[0];
  const nm = cookie.split('=')[0]; const nv = cookie.slice(nm.length + 1);

  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });

  // 桌面：下拉展开
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  await p.setCookie({ name: nm, value: nv, domain: '127.0.0.1', path: '/' });
  await p.goto(BASE + '/#/maintain', { waitUntil: 'networkidle2' });
  await sleep(1000);
  await p.click('#mtNewBtn');
  await sleep(400);
  await p.click('#mtDevInput');
  await sleep(300);
  await p.type('#mtDevInput', 'mt');
  await sleep(400);
  await p.screenshot({ path: path.join(SHOTS, 'v42-search-desktop.png') });

  // 手机：下拉展开
  const m = await b.newPage();
  await m.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await m.setCookie({ name: nm, value: nv, domain: '127.0.0.1', path: '/' });
  await m.goto(BASE + '/#/maintain', { waitUntil: 'networkidle2' });
  await sleep(900);
  await m.click('#mtNewBtn');
  await sleep(400);
  await m.evaluate(() => document.querySelector('#mtDevInput').focus());
  await sleep(300);
  const box = await m.evaluate(() => { const r = document.querySelector('.mt-combo').getBoundingClientRect(); window.scrollTo(0, window.scrollY + r.top - 140); return true; });
  await sleep(200);
  await m.screenshot({ path: path.join(SHOTS, 'v42-search-mobile.png') });

  await b.close();
  srv.kill();
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
