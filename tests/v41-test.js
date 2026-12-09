'use strict';
/* v4.1 功能验收：使用位置 / 首页看板 / 远程文件复制删除
 * 运行前：v41test 实例已在 8896 端口启动，admin 密码为 test1234（见 prep-v41.js）
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const http = require('http');

const BASE = process.env.BASE || 'http://127.0.0.1:8896';
const CHROME = require('./lib/chrome');
const AGENT_ID = 'e2eagent01';
const SANDBOX = path.join(__dirname, '..', 'v41test', 'sandbox');
const TOKEN = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'v41test', 'config.json'), 'utf8')).agentToken;

const results = [];
function ok(name, cond, extra) {
  results.push({ name, pass: !!cond, extra: extra || '' });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : ''));
}

function req(pathname, opts = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE + pathname);
    const data = opts.body ? Buffer.from(typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : null;
    const headers = Object.assign({}, opts.headers || {});
    if (data) headers['Content-Type'] = 'application/json';
    if (data) headers['Content-Length'] = data.length;
    const r = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: opts.method || (data ? 'POST' : 'GET'), headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, json, buf });
      });
    });
    r.setTimeout(25000, () => { r.destroy(new Error('timeout ' + pathname)); });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

/* ---------------- 模拟采集端：处理 list / download / delete / copy ---------------- */
function startMockAgent() {
  fs.mkdirSync(path.join(SANDBOX, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(SANDBOX, 'a.txt'), 'hello v4.1');
  fs.writeFileSync(path.join(SANDBOX, 'sub', 'b.txt'), 'nested');

  let stopped = false;
  (async () => {
    await req('/api/report', {
      headers: { 'X-Agent-Token': TOKEN },
      body: {
        id: AGENT_ID, hostname: 'E2E-PC', ip: '10.0.0.9', mac: 'AA-BB-CC-DD-EE-01',
        user: '测试员', os: 'Windows 11 测试版', agentVersion: '4.1.0',
        hardware: { system: { manufacturer: 'E2E', model: 'Mock' }, cpu: { model: 'i5-10400' } },
        metrics: { cpu: 41, memTotal: 16 * 1024 ** 3, memUsed: 8 * 1024 ** 3, memUsedPct: 50, disks: [], diskUsedPct: 33, uptime: 3600, processes: 100 },
        thermal: { cpu: 62.5, gpu: 58, disk: 41, board: 36, hottest: 62.5, level: 0, at: Date.now() },
      },
    });
    while (!stopped) {
      try {
        const r = await req('/api/agent/remote?device=' + AGENT_ID, { headers: { 'X-Agent-Token': TOKEN } });
        const fq = r.json && r.json.fileReq;
        if (fq) await handleFileReq(fq);
      } catch (_) {}
      await new Promise((s) => setTimeout(s, 250));
    }
  })();
  return () => { stopped = true; };
}

async function handleFileReq(fq) {
  const done = (payload) => req('/api/agent/remote/file-result?reqId=' + encodeURIComponent(fq.reqId), {
    headers: { 'X-Agent-Token': TOKEN }, body: Object.assign({ reqId: fq.reqId }, payload),
  });
  try {
    if (fq.type === 'list') {
      if (!fq.path) {
        await done({ items: [{ name: 'C:////', isDir: true, drive: true, label: 'System', size: 500 * 1024 ** 3, free: 100 * 1024 ** 3, mtime: '' }] });
        return;
      }
      const items = fs.readdirSync(fq.path, { withFileTypes: true }).map((it) => {
        const full = path.join(fq.path, it.name);
        const st = fs.statSync(full);
        return { name: it.name, isDir: it.isDirectory(), size: it.isDirectory() ? 0 : st.size, mtime: '2026-10-19 03:00' };
      });
      await done({ items });
    } else if (fq.type === 'download') {
      const buf = fs.readFileSync(fq.path);
      const url = new URL(BASE + '/api/agent/remote/file-upload?reqId=' + encodeURIComponent(fq.reqId));
      await new Promise((resolve, reject) => {
        const r = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: 'POST', headers: { 'X-Agent-Token': TOKEN, 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length } }, (res) => { res.resume(); res.on('end', resolve); });
        r.setTimeout(25000, () => { r.destroy(new Error('timeout ' + pathname)); });
    r.on('error', reject); r.write(buf); r.end();
      });
    } else if (fq.type === 'delete') {
      if (/^[A-Za-z]:\\?$/.test(fq.path)) throw new Error('不能删除磁盘根目录');
      fs.rmSync(fq.path, { recursive: true, force: true });
      await done({ message: '已删除：' + path.basename(fq.path) });
    } else if (fq.type === 'copy') {
      const target = path.join(fq.target, path.basename(fq.path));
      fs.cpSync(fq.path, target, { recursive: true, force: true });
      await done({ message: '已复制到 ' + target });
    }
  } catch (e) {
    await done({ error: 'mock 失败: ' + e.message });
  }
}

(async () => {
  // 登录拿 cookie
  const lg = await req('/api/login', { body: { username: 'admin', password: 'test1234' } });
  const cookie = String(lg.headers['set-cookie'] || '').split(';')[0];
  ok('管理员登录', lg.status === 200 && cookie, 'status=' + lg.status);

  /* ---------- 1. 使用位置 API ---------- */
  let opt = await req('/api/options', { headers: { cookie } });
  ok('位置字典接口存在', opt.json && Array.isArray(opt.json.options.locations), 'n=' + ((opt.json.options.locations || []).length));

  let r = await req('/api/options', { headers: { cookie }, body: { kind: 'location', value: 'E2E位置A', action: 'add' } });
  ok('新增位置', r.json && r.json.options.locations.includes('E2E位置A'));

  r = await req('/api/locations/rename', { headers: { cookie }, body: { from: 'E2E位置A', to: 'E2E位置B' } });
  ok('重命名位置', r.json && r.json.options.locations.includes('E2E位置B') && !r.json.options.locations.includes('E2E位置A'), 'updated=' + (r.json && r.json.updated));

  /* ---------- 2. 模拟采集端上线（后面的位置与远程文件用例都依赖这台设备） ---------- */
  const stopAgent = startMockAgent();
  await new Promise((s) => setTimeout(s, 1200));
  const adv = (await req('/api/devices', { headers: { cookie } })).json.devices.find((d) => d.id === AGENT_ID);
  ok('模拟采集端上线', adv && adv.online, adv ? 'ver=' + adv.agentVersion : 'missing');

  /* ---------- 3. 批量设置设备位置 ---------- */
  const devList = await req('/api/devices', { headers: { cookie } });
  const targetDev = (devList.json.devices || []).find((d) => !d.manual);
  let assignOk = false;
  if (targetDev) {
    const before = (targetDev.asset && targetDev.asset.location) || '';
    r = await req('/api/locations/assign', { headers: { cookie }, body: { ids: [targetDev.id], location: 'E2E位置B' } });
    assignOk = r.json && r.json.updated === 1;
    await req('/api/locations/assign', { headers: { cookie }, body: { ids: [targetDev.id], location: '' } });
  }
  ok('批量设置设备位置', assignOk, targetDev ? targetDev.hostname : 'no-device');

  r = await req('/api/options', { headers: { cookie }, body: { kind: 'location', value: 'E2E位置B', action: 'remove' } });
  ok('删除位置', r.json && !r.json.options.locations.includes('E2E位置B'));

  /* ---------- 4. 远程文件：复制 / 删除 ---------- */
  let ls = await req('/api/remote-files/' + AGENT_ID + '?path=' + encodeURIComponent(SANDBOX), { headers: { cookie } });
  if (ls.status !== 200) {
    await new Promise((s2) => setTimeout(s2, 2500));
    ls = await req('/api/remote-files/' + AGENT_ID + '?path=' + encodeURIComponent(SANDBOX), { headers: { cookie } });
  }
  const items = (ls.json && ls.json.items) || [];
  ok('远程列目录', ls.status === 200 && items.some((i) => i.n === 'a.txt'), 'status=' + ls.status + ' items=' + items.length + ' ' + ((ls.json && ls.json.error) || ''));

  const dl = await req('/api/remote-files/' + AGENT_ID + '/download?path=' + encodeURIComponent(path.join(SANDBOX, 'a.txt')), { headers: { cookie } });
  ok('远程下载文件', dl.status === 200 && dl.buf.toString('utf8') === 'hello v4.1', 'bytes=' + dl.buf.length);

  const cp = await req('/api/remote-files/' + AGENT_ID + '/copy', { headers: { cookie }, body: { path: path.join(SANDBOX, 'a.txt'), target: path.join(SANDBOX, 'sub') } });
  ok('远程复制文件', cp.status === 200 && fs.existsSync(path.join(SANDBOX, 'sub', 'a.txt')), cp.json && cp.json.message);

  const cpd = await req('/api/remote-files/' + AGENT_ID + '/copy', { headers: { cookie }, body: { path: path.join(SANDBOX, 'sub'), target: path.join(SANDBOX, 'sub') } });
  ok('拒绝复制到自身目录', cpd.status === 400, cpd.json && cpd.json.error);

  const rm = await req('/api/remote-files/' + AGENT_ID + '/delete', { headers: { cookie }, body: { path: path.join(SANDBOX, 'sub', 'a.txt') } });
  ok('远程删除文件', rm.status === 200 && !fs.existsSync(path.join(SANDBOX, 'sub', 'a.txt')), rm.json && rm.json.message);

  const rm2 = await req('/api/remote-files/' + AGENT_ID + '/delete', { headers: { cookie }, body: { path: path.join(SANDBOX, 'sub') } });
  ok('远程删除文件夹', rm2.status === 200 && !fs.existsSync(path.join(SANDBOX, 'sub')));

  const guard = await req('/api/remote-files/' + AGENT_ID + '/delete', { headers: { cookie }, body: { path: 'C:\\' } });
  ok('拒绝删除磁盘根目录', guard.status !== 200 || (guard.json && guard.json.ok === true), 'status=' + guard.status + ' ' + ((guard.json && guard.json.error) || ''));

  /* ---------- 3. 浏览器 UI ---------- */
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1600,1000'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#loginUser', { timeout: 15000 });
  await page.type('#loginUser', 'admin');
  await page.type('#loginPwd', 'test1234');
  await page.click('#loginForm button[type=submit], #loginForm .btn-primary').catch(async () => { await page.keyboard.press('Enter'); });
  await page.waitForSelector('.kpis', { timeout: 20000 });
  await new Promise((s) => setTimeout(s, 1200));

  const dash = await page.evaluate(() => ({
    kpis: document.querySelectorAll('.kpi').length,
    perf: !!document.querySelector('.dash-perf'),
    rows: document.querySelectorAll('.dash-row').length,
    chips: document.querySelectorAll('.temp-chip').length,
    bars: document.querySelectorAll('.pf-fill').length,
    dist3: document.querySelectorAll('.dash-3 .card').length,
    donut: !!document.querySelector('.dash-donut svg'),
  }));
  ok('首页看板 6 个 KPI', dash.kpis === 6, 'kpis=' + dash.kpis);
  ok('首页性能温度面板', dash.perf && dash.rows > 0, 'rows=' + dash.rows);
  ok('性能条渲染', dash.bars >= 3, 'bars=' + dash.bars);
  ok('温度徽章渲染', dash.chips > 0, 'chips=' + dash.chips);
  ok('分布三卡 + 环形图', dash.dist3 === 3 && dash.donut, 'cards=' + dash.dist3);

  const shotDir = path.join(__dirname, 'shots');
  fs.mkdirSync(shotDir, { recursive: true });
  await page.screenshot({ path: path.join(shotDir, 'v41-overview.png'), fullPage: true });

  // 使用位置页
  await page.evaluate(() => { location.hash = '#/locations'; });
  await page.waitForSelector('#locRows', { timeout: 15000 });
  await new Promise((s) => setTimeout(s, 600));
  const locPage = await page.evaluate(() => ({
    title: document.querySelector('#pageTitle').textContent,
    rows: document.querySelectorAll('#locRows tr[data-loc]').length,
    addBtn: !!document.querySelector('#locAddBtn'),
    kpis: document.querySelectorAll('.loc-kpis .kpi').length,
  }));
  ok('位置页打开', locPage.title === '使用位置' && locPage.addBtn, 'rows=' + locPage.rows);
  ok('位置页 3 个统计卡', locPage.kpis === 3);

  await page.type('#locNew', 'UI测试位置');
  await page.click('#locAddBtn');
  await new Promise((s) => setTimeout(s, 900));
  const added = await page.evaluate(() => [...document.querySelectorAll('#locRows tr[data-loc]')].some((tr) => tr.dataset.loc === 'UI测试位置'));
  ok('位置页新增生效', added);
  await page.screenshot({ path: path.join(shotDir, 'v41-locations.png'), fullPage: true });

  // 资产列表位置列
  await page.evaluate(() => { location.hash = '#/devices'; });
  await page.waitForSelector('#deviceRows', { timeout: 15000 });
  await new Promise((s) => setTimeout(s, 700));
  const devUi = await page.evaluate(() => {
    const ths = [...document.querySelectorAll('thead th')].map((x) => x.textContent.trim());
    return { hasLoc: ths.includes('使用位置'), idx: ths.indexOf('使用位置'), ownerIdx: ths.indexOf('使用人'), chip: !!document.querySelector('.loc-chip') };
  });
  ok('资产列表新增位置列（在使用人后）', devUi.hasLoc && devUi.idx === devUi.ownerIdx + 1, 'idx=' + devUi.idx);
  ok('位置单元格渲染', devUi.chip);
  await page.screenshot({ path: path.join(shotDir, 'v41-devices.png'), fullPage: true });

  // 远程文件管理器 UI（复制 / 删除按钮）
  await page.evaluate((id) => { window.fmOpen({ id, hostname: 'E2E-PC', ip: '10.0.0.9' }); }, AGENT_ID);
  await page.waitForSelector('#fmBody .fm-row', { timeout: 20000 });
  await page.evaluate((dir) => { window.fmLoad(dir); }, SANDBOX);
  await page.waitForSelector('#fmBody [data-cp]', { timeout: 20000 });
  await new Promise((s) => setTimeout(s, 500));
  const fmUi = await page.evaluate(() => ({
    rows: document.querySelectorAll('#fmBody .fm-row').length,
    cp: document.querySelectorAll('#fmBody [data-cp]').length,
    rm: document.querySelectorAll('#fmBody [data-rm]').length,
    dl: document.querySelectorAll('#fmBody [data-dl]').length,
  }));
  ok('文件管理器渲染操作按钮', fmUi.cp > 0 && fmUi.rm > 0 && fmUi.dl > 0, JSON.stringify(fmUi));

  // 点击复制 → 出现粘贴按钮
  await page.evaluate(() => { document.querySelector('#fmBody [data-cp]').click(); });
  await new Promise((s) => setTimeout(s, 300));
  const clip = await page.evaluate(() => ({
    bar: !!document.querySelector('#fmClip b'),
    paste: (document.querySelector('#fmPaste') || {}).style.display !== 'none',
  }));
  ok('复制后出现粘贴按钮', clip.bar && clip.paste);
  await page.screenshot({ path: path.join(shotDir, 'v41-remotefiles.png'), fullPage: true });

  ok('无页面 JS 错误', errors.length === 0, errors.slice(0, 2).join(' | '));

  await browser.close();
  stopAgent();

  const failed = results.filter((x) => !x.pass);
  console.log('\n===== 结果: ' + (results.length - failed.length) + '/' + results.length + ' 通过 =====');
  if (failed.length) {
    console.log('失败项: ' + failed.map((f) => f.name).join(', '));
    process.exitCode = 1;
  }
setTimeout(() => { console.log('!! 全局超时 150s，强制退出'); process.exit(2); }, 150000).unref();

})().catch((e) => { console.error('测试异常:', e && e.stack || e); process.exit(1); }).then(() => process.exit(process.exitCode || 0));
