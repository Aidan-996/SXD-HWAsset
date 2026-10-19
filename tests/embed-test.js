'use strict';
/* 模拟微信小程序 web-view：手机视口 + ?embed=1，检查顶栏是否隐藏、无横向溢出 */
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

  // 上报一台设备，页面有数据可看
  const cfg = JSON.parse(require('fs').readFileSync(path.join(INST, 'config.json'), 'utf8'));
  await req('/api/report', {
    headers: { 'X-Agent-Token': cfg.agentToken },
    body: {
      id: 'wxdev01', hostname: 'WX-PC-01', ip: '10.9.9.20', mac: 'AA-BB-CC-DD-EE-77', user: '王芳',
      os: 'Windows 11', agentVersion: '4.1.0',
      hardware: { system: { manufacturer: 'HP', model: 'ProDesk' }, cpu: { model: 'i5-12500' } },
      metrics: { cpu: 33, memTotal: 16 * 1024 ** 3, memUsed: 7 * 1024 ** 3, memUsedPct: 44, disks: [], diskUsedPct: 50, uptime: 1000, processes: 100 },
      thermal: { cpu: 61, gpu: 50, disk: 40, board: 35, hottest: 61, level: 0, at: Date.now() },
    },
  });

  const lg = await req('/api/login', { body: { username: 'admin', password: (String(require('fs').readFileSync(path.join(__dirname, 'v42-prep.js'), 'utf8')).match(/TEST_PWD\s*=\s*'([^']+)'/) || [])[1] } });
  const cookie = String(lg.headers['set-cookie'] || '').split(';')[0];
  const nm = cookie.split('=')[0]; const nv = cookie.slice(nm.length + 1);

  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const out = [];
  const ok = (n, c, e) => { out.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + n + (e ? '  [' + e + ']' : '')); };

  for (const [label, hash] of [['首页', '#/overview'], ['维修保养', '#/maintain'], ['资产列表', '#/devices']]) {
    const p = await b.newPage();
    await p.setViewport({ width: 390, height: 780, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await p.setCookie({ name: nm, value: nv, domain: '127.0.0.1', path: '/' });
    await p.goto(BASE + '/?embed=1' + hash, { waitUntil: 'networkidle2' });
    await sleep(1200);
    const r = await p.evaluate(() => {
      const tb = document.querySelector('.topbar');
      const sb = document.querySelector('.sidebar');
      return {
        embed: document.documentElement.classList.contains('embed'),
        topbar: tb ? getComputedStyle(tb).display : 'none',
        sidebar: sb ? getComputedStyle(sb).display : 'none',
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        hasContent: !!document.querySelector('.card'),
      };
    });
    ok(label + '：顶栏已隐藏', r.embed && r.topbar === 'none', JSON.stringify(r));
    ok(label + '：无横向溢出且有内容', r.overflow <= 1 && r.hasContent, 'overflow=' + r.overflow);
    await p.screenshot({ path: path.join(SHOTS, 'v42-embed-' + label + '.png') });
    await p.close();
  }

  await b.close();
  srv.kill();
  console.log('\n===== ' + out.filter(Boolean).length + '/' + out.length + ' PASS =====');
  process.exit(0);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
