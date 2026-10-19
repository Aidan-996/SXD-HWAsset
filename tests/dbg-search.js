'use strict';
const puppeteer = require('puppeteer-core');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const BASE = 'http://127.0.0.1:8897';
const INST = path.resolve(__dirname, '..', 'v42test');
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
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  await p.setCookie({ name: nm, value: nv, domain: '127.0.0.1', path: '/' });
  await p.goto(BASE + '/#/maintain', { waitUntil: 'networkidle2' });
  await sleep(1200);
  const devInfo = await p.evaluate(() => (typeof state !== 'undefined' ? state.devices : []).map((d) => ({ h: d.hostname, u: d.user, o: d.asset && d.asset.owner })));
  console.log('state.devices =', JSON.stringify(devInfo));
  await p.click('#mtNewBtn'); await sleep(400);
  await p.click('#mtDevInput'); await sleep(300);
  await p.type('#mtDevInput', '张伟');
  await sleep(400);
  const r1 = await p.evaluate(() => ({
    val: document.querySelector('#mtDevInput').value,
    len: [...document.querySelector('#mtDevInput').value].map((c) => c.charCodeAt(0).toString(16)),
    opts: document.querySelectorAll('#mtDevList .mt-opt').length,
    txt: document.querySelector('#mtDevList').textContent.trim().slice(0, 80),
  }));
  console.log('typed 张伟 =>', JSON.stringify(r1));
  await b.close();
  srv.kill();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
