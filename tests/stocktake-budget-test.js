'use strict';
/* 扫码盘点 / 年度预算 页面回归。
 * 前置：node tests/v42-prep.js（准备 8897 隔离实例的数据）
 * 运行：node tests/stocktake-budget-test.js
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const CHROME = require('./lib/chrome');

const BASE = process.env.BASE || 'http://127.0.0.1:8897';
const PORT = new URL(BASE).port || '8897';
const INST = process.env.TEST_INSTANCE || path.join(__dirname, '..', 'v42test');
const PWD = process.env.ADMIN_PWD || 'mt2026test';
const ASSET_NO = 'UI-0001';
const DEV_ID = 'ui-test-0001';

const results = [];
const ok = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : ''));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function req(method, p, body, cookie, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE + p);
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const headers = {};
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = data.length; }
    if (cookie) headers.Cookie = cookie;
    if (token) headers['X-Agent-Token'] = token;
    const r = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(chunks), cookie: (res.headers['set-cookie'] || [])[0] || '' }));
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

(async () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(INST, 'config.json'), 'utf8'));
  const token = cfg.agentToken;

  /* v42-prep 只准备数据，不常驻服务；这里自己起一个隔离实例 */
  const server = spawn(process.execPath, [path.join(INST, 'backend', 'src', 'index.js')], {
    cwd: INST, env: Object.assign({}, process.env, { PORT }), stdio: 'ignore', windowsHide: true,
  });
  let up = false;
  for (let i = 0; i < 60; i++) {
    await sleep(300);
    try { const r = await req('GET', '/api/ping'); if (r.status === 200) { up = true; break; } } catch (_) {}
  }
  ok('隔离实例启动', up, 'port ' + PORT);
  if (!up) { try { server.kill(); } catch (_) {} process.exit(1); }

  const rep = await req('POST', '/api/report', {
    id: DEV_ID, hostname: 'UI-TEST-PC', agentVersion: '5.0.0',
    hardware: { system: { pcType: 'desktop', pcTypeText: '台式机' }, cpu: {}, memory: {}, disks: [], gpu: [], network: [], monitors: [] },
    metrics: { cpu: 1, memUsedPct: 1, ts: Date.now() },
    owner: '界面测试', department: 'IT部', assetNo: ASSET_NO,
  }, null, token);
  ok('mock 上报设备', rep.status === 200, 'status=' + rep.status);

  const login = await req('POST', '/api/login', { username: 'admin', password: PWD });
  const sid = (/hwa_sid=([^;]+)/.exec(login.cookie) || [])[1] || '';
  ok('管理员登录', login.status === 200 && !!sid, 'status=' + login.status);

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String((e && e.message) || e)));
  page.on('dialog', (d) => d.accept());
  await page.setCookie({ name: 'hwa_sid', value: sid, domain: '127.0.0.1', path: '/' });

  // 直接派发 click：页面刚重渲染时元素句柄会失效，避免 hit-test 误报
  const tap = (sel) => page.evaluate((s) => { const el = document.querySelector(s); if (el) el.click(); }, sel);
  const viewText = () => page.evaluate(() => (document.querySelector('#view') || {}).textContent || '');

  try {
    await page.setViewport({ width: 1440, height: 900 });

    /* ---------- 扫码盘点 ---------- */
    await page.goto(BASE + '/#/stocktakes', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#stNew', { timeout: 15000 });
    ok('盘点列表页渲染', true);

    await tap('#stNew');
    await page.waitForSelector('#st-name', { timeout: 5000 });
    await page.type('#st-name', '界面回归盘点');
    await page.select('#st-scope', 'all');
    await tap('#st-save');
    await page.waitForSelector('#stCode', { timeout: 10000 });
    ok('创建盘点并进入详情', page.url().indexOf('#/stocktakes/') >= 0, page.url());

    await page.type('#stCode', ASSET_NO);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /已盘/.test(document.body.textContent), { timeout: 10000 });
    const stText = await viewText();
    ok('扫码后标记为已盘', /已盘/.test(stText));

    await tap('#stFinish');
    await page.waitForFunction(() => /已完成/.test(document.body.textContent), { timeout: 10000 });
    ok('完成盘点后状态为已完成', true);
    ok('完成后扫码框禁用', await page.evaluate(() => !!(document.querySelector('#stCode') || {}).disabled));

    /* ---------- 年度预算 ---------- */
    await page.goto(BASE + '/#/budgets', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#bgNew', { timeout: 10000 });
    ok('预算页渲染', true);

    await tap('#bgNew');
    await page.waitForSelector('#bg-year', { timeout: 5000 });
    const year = await page.$eval('#bg-year', (el) => el.value);
    // 直接赋值，避免 number 输入框的三击全选在无头浏览器里不生效
    await page.evaluate(() => {
      document.querySelector('#bg-asset').value = '100000';
      document.querySelector('#bg-cons').value = '20000';
    });
    await tap('#bg-save');
    await page.waitForFunction(() => /100,000/.test(document.body.textContent), { timeout: 10000 });
    const bgText = await viewText();
    ok('保存年度预算并回显', /100,000/.test(bgText) && /20,000/.test(bgText), 'year=' + year);
    ok('预算合计与结余渲染', /合计支出/.test(bgText) && /结余/.test(bgText));

    /* ---------- 手机端：表格不再整行消失 ---------- */
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.goto(BASE + '/#/stocktakes', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#stNew', { timeout: 10000 });
    const mobileList = await viewText();
    const rowH = await page.evaluate(() => {
      const tr = document.querySelector('#view tbody tr');
      return tr ? tr.getBoundingClientRect().height : 0;
    });
    ok('手机端盘点列表可见', /应盘/.test(mobileList) && rowH > 10, 'rowH=' + Math.round(rowH));

    await page.goto(BASE + '/#/budgets', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#bgNew', { timeout: 10000 });
    const mobileBg = await viewText();
    ok('手机端预算表格可见', /100,000/.test(mobileBg));
  } catch (e) {
    ok('页面流程无异常', false, e.message);
  }

  ok('无 JS 运行时错误', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  try { server.kill(); } catch (_) {}
  console.log('\n===== ' + results.filter(Boolean).length + '/' + results.length + ' PASS =====');
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error('ERR', e); process.exit(1); });
