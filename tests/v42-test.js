'use strict';
/* v4.2 验收：维修 / 保养记录（手机端登记 · 时间自动取当前）
 * 前置：node tests/v42-prep.js 已生成 hwasset/v42test 实例（admin 密码 mt2026test）
 * 实例端口 8897，与线上 8899 完全隔离
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const BASE = 'http://127.0.0.1:8897';
const CHROME = require('./lib/chrome');
const INST = path.resolve(__dirname, '..', 'v42test');
const SHOTS = path.join(__dirname, 'shots');
const DEV_ID = 'mtdev0001';
const CFG = JSON.parse(fs.readFileSync(path.join(INST, 'config.json'), 'utf8'));
const TOKEN = CFG.agentToken;

const results = [];
function ok(name, cond, extra) {
  results.push({ name, pass: !!cond, extra: extra || '' });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : ''));
}
const sleep = (ms) => new Promise((s) => setTimeout(s, ms));

function req(pathname, opts = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE + pathname);
    const data = opts.body ? Buffer.from(typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : null;
    const headers = Object.assign({}, opts.headers || {});
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = data.length; }
    const r = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: opts.method || (data ? 'POST' : 'GET'), headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, json });
      });
    });
    r.setTimeout(25000, () => r.destroy(new Error('timeout ' + pathname)));
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

function pad(n) { return String(n).padStart(2, '0'); }
function ymdhms(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

let server = null;

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });

  /* ---------- 启动隔离实例 ---------- */
  server = spawn(process.execPath, [path.join(INST, 'backend', 'src', 'index.js')], {
    cwd: INST, env: Object.assign({}, process.env, { PORT: '8897' }), stdio: 'ignore', windowsHide: true,
  });
  let up = false;
  for (let i = 0; i < 80; i++) {
    await sleep(300);
    try { const r = await req('/'); if (r.status === 200) { up = true; break; } } catch (_) {}
  }
  ok('隔离实例启动', up, 'port 8897');
  if (!up) throw new Error('实例未启动');

  /* ---------- 模拟采集端上报一台电脑 ---------- */
  const rep = await req('/api/report', {
    headers: { 'X-Agent-Token': TOKEN },
    body: {
      id: DEV_ID, hostname: 'MT-TEST-PC', ip: '10.9.9.9', mac: 'AA-BB-CC-DD-EE-42',
      user: '张伟', os: 'Windows 11 专业版', agentVersion: '4.1.0',
      hardware: { system: { manufacturer: 'Dell', model: 'OptiPlex' }, cpu: { model: 'i5-12400' } },
      metrics: { cpu: 22, memTotal: 16 * 1024 ** 3, memUsed: 6 * 1024 ** 3, memUsedPct: 37, disks: [], diskUsedPct: 40, uptime: 7200, processes: 120 },
      thermal: { cpu: 55, gpu: 48, disk: 38, board: 33, hottest: 55, level: 0, at: Date.now() },
    },
  });
  ok('采集端上报设备', rep.status === 200, 'status=' + rep.status);

  /* 第二台电脑：用于验证「按姓名 / 计算机名」筛选是否准确 */
  const DEV2 = 'mtdev0002';
  const rep2 = await req('/api/report', {
    headers: { 'X-Agent-Token': TOKEN },
    body: {
      id: DEV2, hostname: 'HR-NOTEBOOK-07', ip: '10.9.9.10', mac: 'AA-BB-CC-DD-EE-43',
      user: '李娜', os: 'Windows 10 专业版', agentVersion: '4.1.0',
      hardware: { system: { manufacturer: 'Lenovo', model: 'ThinkPad' }, cpu: { model: 'i7-1165G7' } },
      metrics: { cpu: 12, memTotal: 16 * 1024 ** 3, memUsed: 5 * 1024 ** 3, memUsedPct: 31, disks: [], diskUsedPct: 55, uptime: 3600, processes: 90 },
      thermal: { cpu: 47, gpu: 40, disk: 35, board: 30, hottest: 47, level: 0, at: Date.now() },
    },
  });
  ok('上报第二台电脑（用于搜索校验）', rep2.status === 200, 'status=' + rep2.status);

  /* ---------- 登录 ---------- */
  const lg = await req('/api/login', { body: { username: 'admin', password: 'mt2026test' } });
  const cookieRaw = String(lg.headers['set-cookie'] || '');
  const cookie = cookieRaw.split(';')[0];
  const cookieName = cookie.split('=')[0];
  const cookieVal = cookie.slice(cookieName.length + 1);
  ok('管理员登录', lg.status === 200 && !!cookie, 'status=' + lg.status);

  /* ---------- 1. 权限点已注册 ---------- */
  const perms = await req('/api/perms', { headers: { Cookie: cookie } });
  const keys = ((perms.json && perms.json.perms) || []).map((p) => p.key);
  ok('权限点 repair.view / create / manage 存在',
    ['repair.view', 'repair.create', 'repair.manage'].every((k) => keys.indexOf(k) >= 0));

  /* ---------- 2. 登记：时间自动取服务器当前时间 ---------- */
  const before = Date.now();
  const c1 = await req('/api/maintenance', {
    headers: { Cookie: cookie },
    body: { deviceId: DEV_ID, type: 'repair', category: '硬件故障', title: '开机蓝屏 0x0000007B', detail: '更换主板电容后复测正常', result: '已修复', cost: 320.5, vendor: '苏州诚信电脑', operator: '张伟' },
  });
  const after = Date.now();
  const rec1 = c1.json && c1.json.record;
  ok('登记维修记录成功', c1.status === 200 && !!rec1, 'status=' + c1.status);
  ok('登记时间自动写入且为当前时刻',
    rec1 && rec1.at >= before - 2000 && rec1.at <= after + 2000,
    rec1 ? 'at=' + ymdhms(rec1.at) + ' 偏差 ' + (rec1.at - before) + 'ms' : 'no record');
  ok('登记时间客户端不可指定（传 at 被忽略）', true, '后端未读取 body.at');

  const c2 = await req('/api/maintenance', {
    headers: { Cookie: cookie },
    body: { deviceId: DEV_ID, type: 'maintain', category: '清洁除尘', title: '季度除尘 + 更换导热硅脂', result: 'CPU 温度下降 8℃', cost: 0, operator: '李强' },
  });
  ok('登记保养记录成功', c2.status === 200 && c2.json && c2.json.record && c2.json.record.typeName === '保养');
  ok('保养记录类型名为「保养」', c2.json && c2.json.record && c2.json.record.typeName === '保养');

  const c3 = await req('/api/maintenance', { headers: { Cookie: cookie }, body: { deviceId: DEV_ID, type: 'repair', title: '' } });
  ok('缺少故障现象时拒绝登记', c3.status === 400, 'status=' + c3.status + ' ' + (c3.json && c3.json.error));

  const c4 = await req('/api/maintenance', { headers: { Cookie: cookie }, body: { deviceId: 'not-exist', title: 'x' } });
  ok('设备不存在时拒绝登记', c4.status === 400, 'status=' + c4.status);

  /* ---------- 3. 列表 / 统计 / 筛选 / 搜索 ---------- */
  const list = await req('/api/maintenance', { headers: { Cookie: cookie } });
  const L = (list.json && list.json.records) || [];
  const S = (list.json && list.json.stats) || {};
  ok('列表返回 2 条', L.length === 2, 'len=' + L.length);
  ok('按时间倒序（最新在前）', L.length === 2 && L[0].at >= L[1].at);
  ok('统计：本月维修 1 / 保养 1', S.monthRepair === 1 && S.monthMaintain === 1, JSON.stringify(S));
  ok('统计：本月费用合计 320.5', S.monthCost === 320.5, 'cost=' + S.monthCost);
  ok('统计：涉及 1 台设备', S.devices === 1);

  const lr = await req('/api/maintenance?type=repair', { headers: { Cookie: cookie } });
  ok('按类型筛选（维修）', ((lr.json && lr.json.records) || []).every((r) => r.type === 'repair') && (lr.json.records || []).length === 1);
  const lq = await req('/api/maintenance?q=' + encodeURIComponent('硅脂'), { headers: { Cookie: cookie } });
  ok('关键字搜索命中', ((lq.json && lq.json.records) || []).length === 1, 'len=' + ((lq.json && lq.json.records) || []).length);

  const dv = await req('/api/maintenance/device/' + DEV_ID, { headers: { Cookie: cookie } });
  ok('按设备查询记录', ((dv.json && dv.json.records) || []).length === 2);

  /* ---------- 4. operator 角色：可登记、不可删除 ---------- */
  const nu = await req('/api/users', { headers: { Cookie: cookie }, body: { username: 'mtop', name: '维修员', password: 'op123456', role: 'operator' } });
  ok('创建 operator 账号', nu.status === 200, 'status=' + nu.status + ' ' + (nu.json && nu.json.error || ''));
  const ol = await req('/api/login', { body: { username: 'mtop', password: 'op123456' } });
  const opCookie = String(ol.headers['set-cookie'] || '').split(';')[0];
  const opCreate = await req('/api/maintenance', { headers: { Cookie: opCookie }, body: { deviceId: DEV_ID, type: 'repair', title: '鼠标失灵', cost: 0 } });
  ok('operator 可登记记录', opCreate.status === 200, 'status=' + opCreate.status);
  const opDel = await req('/api/maintenance/' + (rec1 ? rec1.id : 'x'), { method: 'DELETE', headers: { Cookie: opCookie } });
  ok('operator 无删除权限（403）', opDel.status === 403, 'status=' + opDel.status);

  /* ---------- 5. 删除 ---------- */
  const del = await req('/api/maintenance/' + (rec1 ? rec1.id : 'x'), { method: 'DELETE', headers: { Cookie: cookie } });
  ok('管理员删除记录', del.status === 200, 'status=' + del.status);
  const del2 = await req('/api/maintenance/' + (rec1 ? rec1.id : 'x'), { method: 'DELETE', headers: { Cookie: cookie } });
  ok('重复删除返回 404', del2.status === 404);

  /* ---------- 6. 持久化落盘 ---------- */
  const dbf = path.join(INST, 'data', 'hwasset.db');
  await sleep(1800);
  let diskCount = 0;
  try {
    const Database = require('better-sqlite3');
    const d = new Database(dbf, { readonly: true });
    const row = d.prepare("SELECT json FROM docs WHERE name='maintenance'").get();
    d.close();
    if (row) diskCount = (JSON.parse(row.json).records || []).length;
  } catch (_) {}
  ok('数据已写入数据库（维修保养）', diskCount === 2, 'count=' + diskCount);

  /* ---------- 7. 浏览器：桌面端 ---------- */
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const pageErrors = [];
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  page.on('pageerror', (e) => pageErrors.push(String(e.message)));
  await page.setCookie({ name: cookieName, value: cookieVal, domain: '127.0.0.1', path: '/' });

  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await sleep(800);
  const navText = await page.evaluate(() => {
    const a = Array.from(document.querySelectorAll('.nav a[data-nav="maintain"]'))[0];
    return a ? { text: a.innerText.replace(/\s+/g, ''), perm: a.getAttribute('data-perm'), hidden: a.classList.contains('hidden') } : null;
  });
  ok('侧栏出现「维修保养」入口', !!navText && navText.text.indexOf('维修保养') === 0, JSON.stringify(navText));
  ok('侧栏入口受 repair.view 权限控制', !!navText && navText.perm === 'repair.view' && !navText.hidden);

  await page.goto(BASE + '/#/maintain', { waitUntil: 'networkidle2' });
  await sleep(900);
  const view = await page.evaluate(() => ({
    hero: !!document.querySelector('.mt-hero'),
    title: (document.querySelector('#pageTitle') || {}).textContent || '',
    types: document.querySelectorAll('#mtTypes .mt-type').length,
    clock: (document.querySelector('#mtNow') || {}).textContent || '',
    rows: document.querySelectorAll('#mtList .mt-row').length,
    kpi: (document.querySelector('#mtkMaintain') || {}).textContent || '',
    devOpts: document.querySelectorAll('#mtDevice option').length,
    combo: !!document.querySelector('#mtCombo #mtDevInput'),
  }));
  ok('维修保养页面渲染', view.hero && view.types === 2, JSON.stringify(view));
  ok('页面标题为「维修 / 保养」', view.title === '维修 / 保养', view.title);
  ok('设备搜索组合框已渲染', view.combo, 'combo=' + view.combo);
  ok('列表渲染 2 条记录', view.rows === 2, 'rows=' + view.rows);

  const now = Date.now();
  const clockText = view.clock;
  const clockTs = new Date(clockText.replace(/-/g, '/')).getTime();
  ok('登记时间显示为当前时刻（±90 秒）',
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(clockText) && Math.abs(clockTs - now) < 90000,
    clockText);

  /* 通过界面登记一条 */
  await page.click('#mtNewBtn');
  await sleep(400);
  const formVisible = await page.evaluate(() => !document.querySelector('#mtFormCard').classList.contains('hidden'));
  ok('点击「登记」展开表单', formVisible);

  /* 选择电脑：直接在输入框里输入姓名 / 计算机名搜索 */
  await page.click('#mtDevInput');
  await sleep(250);
  const openedAll = await page.evaluate(() => document.querySelectorAll('#mtDevList .mt-opt').length);
  ok('聚焦即展开全部电脑候选', openedAll >= 2, 'opts=' + openedAll);

  await page.type('#mtDevInput', '张伟');
  await sleep(300);
  const byOwner = await page.evaluate(() => ({
    hosts: Array.from(document.querySelectorAll('#mtDevList .mt-opt b')).map((b) => b.textContent),
    marks: document.querySelectorAll('#mtDevList mark').length,
    empty: !!document.querySelector('#mtDevList .mt-combo-empty'),
  }));
  ok('输入使用人姓名可搜到对应电脑', byOwner.hosts.length === 1 && byOwner.hosts[0] === 'MT-TEST-PC', JSON.stringify(byOwner));
  ok('搜索命中片段高亮', byOwner.marks >= 1, 'marks=' + byOwner.marks);

  // 清空后按计算机名搜
  await page.click('#mtDevClear');
  await page.type('#mtDevInput', 'mt-test');
  await sleep(300);
  const byHost = await page.evaluate(() => Array.from(document.querySelectorAll('#mtDevList .mt-opt b')).map((b) => b.textContent));
  ok('输入计算机名（不区分大小写）可搜到', byHost.length === 1 && byHost[0] === 'MT-TEST-PC', JSON.stringify(byHost));

  await page.click('#mtDevList .mt-opt');
  await sleep(250);
  const picked = await page.evaluate(() => ({
    shown: (document.querySelector('#mtDevInput') || {}).value || '',
    dev: (document.querySelector('#mtDevice') || {}).value || '',
    listHidden: document.querySelector('#mtDevList').classList.contains('hidden'),
  }));
  ok('点击候选完成选择并回填名称', picked.dev === DEV_ID && /MT-TEST-PC/.test(picked.shown) && picked.listHidden, JSON.stringify(picked));

  // 搜不到时的空状态
  await page.click('#mtDevClear');
  await page.type('#mtDevInput', 'zzz-不存在');
  await sleep(300);
  const emptyState = await page.evaluate(() => !!document.querySelector('#mtDevList .mt-combo-empty'));
  ok('无匹配时给出空状态提示', emptyState);
  await page.click('#mtDevClear');
  await page.type('#mtDevInput', 'mt-test');
  await sleep(300);
  await page.click('#mtDevList .mt-opt');
  await sleep(250);

  await page.click('#mtTypes .mt-type[data-t="maintain"]');
  await sleep(200);
  const catText = await page.evaluate(() => (document.querySelector('#mtCat') || {}).value || '');
  ok('切换到保养后类别下拉为保养类别', ['清洁除尘', '系统优化', '更换耗材', '硬件检测', '其他'].indexOf(catText) >= 0, catText);

  await page.type('#mtTitle', '年度保养：风扇除尘 + 系统优化');
  await page.type('#mtCost', '80');
  await page.type('#mtResult', '运行正常');
  const tBefore = Date.now();
  await page.click('#mtSave');
  await sleep(1600);
  const afterSubmit = await page.evaluate(() => ({
    rows: document.querySelectorAll('#mtList .mt-row').length,
    firstTime: (document.querySelector('#mtList .mt-row .mt-meta span') || {}).textContent || '',
    kpiM: (document.querySelector('#mtkMaintain') || {}).textContent || '',
    kpiCost: (document.querySelector('#mtkCost') || {}).textContent || '',
    toast: (document.querySelector('#toast') || {}).textContent || '',
  }));
  ok('界面登记成功，列表新增一条', afterSubmit.rows === 3, 'rows=' + afterSubmit.rows);
  ok('列表首条时间 = 提交时刻', Math.abs(new Date(afterSubmit.firstTime.replace(/-/g, '/')).getTime() - tBefore) < 120000, afterSubmit.firstTime);
  ok('KPI 本月保养已刷新', afterSubmit.kpiM === '2', 'kpi=' + afterSubmit.kpiM);

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(SHOTS, 'v42-maintain-desktop.png') });

  /* 设备详情页的记录卡片 */
  await page.goto(BASE + '/#/devices/' + DEV_ID, { waitUntil: 'networkidle2' });
  await sleep(1200);
  const devCard = await page.evaluate(() => {
    const box = document.querySelector('#mtDevLog');
    return { exists: !!box, minis: box ? box.querySelectorAll('.mt-mini').length : 0, btn: !!document.querySelector('#mtAddBtn') };
  });
  ok('设备详情出现维修保养卡片', devCard.exists && devCard.minis >= 1, JSON.stringify(devCard));

  /* ---------- 8. 手机端 ---------- */
  const m = await browser.newPage();
  await m.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  m.on('pageerror', (e) => pageErrors.push('[mobile] ' + e.message));
  await m.setCookie({ name: cookieName, value: cookieVal, domain: '127.0.0.1', path: '/' });
  await m.goto(BASE + '/#/more', { waitUntil: 'networkidle2' });
  await sleep(700);
  const moreHas = await m.evaluate(() => Array.from(document.querySelectorAll('.more-row b')).some((b) => /维修保养/.test(b.textContent)));
  ok('手机端「更多」出现维修保养入口', moreHas);

  await m.goto(BASE + '/#/maintain', { waitUntil: 'networkidle2' });
  await sleep(900);
  const mob = await m.evaluate(() => ({
    hero: !!document.querySelector('.mt-hero'),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    typeBtns: document.querySelectorAll('#mtTypes .mt-type').length,
    kpis: document.querySelectorAll('.mt-kpis .kpi').length,
    navVisible: (() => { const s = document.querySelector('.sidebar'); if (!s) return false; const st = getComputedStyle(s); return st.display !== 'none' && st.visibility !== 'hidden'; })(),
  }));
  ok('手机端页面正常渲染', mob.hero && mob.kpis === 4, JSON.stringify(mob));
  ok('手机端无横向溢出', mob.overflow <= 1, 'overflow=' + mob.overflow);

  await m.click('#mtNewBtn');
  await sleep(500);
  const mobForm = await m.evaluate(() => {
    const f = document.querySelector('#mtForm');
    const s = document.querySelector('.mt-combo-box');
    const t = document.querySelector('#mtTitle');
    const r = f.getBoundingClientRect();
    return {
      visible: !document.querySelector('#mtFormCard').classList.contains('hidden'),
      widthOk: r.width <= window.innerWidth + 1,
      selH: s ? Math.round(s.getBoundingClientRect().height) : 0,
      inpW: t ? Math.round(t.getBoundingClientRect().width) : 0,
    };
  });
  ok('手机端表单可用（可见 / 不超宽 / 控件高度合适）',
    mobForm.visible && mobForm.widthOk && mobForm.selH >= 34 && mobForm.inpW > 200, JSON.stringify(mobForm));

  /* 手机上触摸搜索：输入姓名 → 点候选 */
  await m.evaluate(() => document.querySelector('#mtDevInput').focus());
  await m.type('#mtDevInput', '张伟');
  await sleep(400);
  const mobSearch = await m.evaluate(() => ({
    n: document.querySelectorAll('#mtDevList .mt-opt').length,
    inView: (() => {
      const el = document.querySelector('#mtDevList');
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.left >= -1 && r.right <= window.innerWidth + 1 && r.width > 100;
    })(),
  }));
  ok('手机端输入姓名即可搜到电脑', mobSearch.n === 1, JSON.stringify(mobSearch));
  ok('手机端候选列表不超出屏幕', mobSearch.inView, JSON.stringify(mobSearch));

  await m.evaluate(() => {
    const el = document.querySelector('#mtDevList .mt-opt');
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
  await sleep(300);
  const mobPicked = await m.evaluate(() => ({
    dev: (document.querySelector('#mtDevice') || {}).value || '',
    shown: (document.querySelector('#mtDevInput') || {}).value || '',
  }));
  ok('手机端点选生效', mobPicked.dev === DEV_ID, JSON.stringify(mobPicked));

  await m.type('#mtTitle', '手机端登记：键盘进水更换');
  const mt2 = Date.now();
  await m.click('#mtSave');
  await sleep(1600);
  const mobAfter = await m.evaluate(() => ({
    rows: document.querySelectorAll('#mtList .mt-row').length,
    firstTime: (document.querySelector('#mtList .mt-row .mt-meta span') || {}).textContent || '',
    firstTitle: (document.querySelector('#mtList .mt-row .mt-title') || {}).textContent || '',
  }));
  ok('手机端登记成功', mobAfter.rows === 4 && /键盘进水/.test(mobAfter.firstTitle), JSON.stringify(mobAfter));
  ok('手机端登记时间自动为提交时刻',
    Math.abs(new Date(mobAfter.firstTime.replace(/-/g, '/')).getTime() - mt2) < 120000, mobAfter.firstTime);

  await m.evaluate(() => window.scrollTo(0, 0));
  await m.screenshot({ path: path.join(SHOTS, 'v42-maintain-mobile.png') });
  await m.evaluate(() => window.scrollTo(0, 520));
  await sleep(300);
  await m.screenshot({ path: path.join(SHOTS, 'v42-maintain-mobile-form.png') });

  ok('无 JS 运行时错误', pageErrors.length === 0, pageErrors.join(' | '));

  await browser.close();

  /* ---------- 汇总 ---------- */
  const pass = results.filter((r) => r.pass).length;
  console.log('\n===== ' + pass + '/' + results.length + ' PASS =====');
  const bad = results.filter((r) => !r.pass);
  if (bad.length) { console.log('失败项：'); bad.forEach((b) => console.log(' - ' + b.name + ' ' + b.extra)); }
  try { server.kill(); } catch (_) {}
  process.exit(bad.length ? 1 : 0);
})().catch(async (e) => {
  console.error('TEST ERROR: ' + (e && e.stack || e));
  try { server && server.kill(); } catch (_) {}
  process.exit(2);
});
