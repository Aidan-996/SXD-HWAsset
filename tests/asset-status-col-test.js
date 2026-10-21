'use strict';
/* 验证：设备列表新增「使用状态」列 + 操作列「状态」按钮可直接改使用状态 */
const puppeteer = require('puppeteer-core');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://192.168.188.112:8899';
const PWD = process.env.ADMIN_PWD || 'Hh12345678.';
const results = [];
const ok = (n, c, e) => { results.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + n + (e ? '  [' + e + ']' : '')); };
const sleep = (ms) => new Promise((s) => setTimeout(s, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1720,1000'],
    defaultViewport: { width: 1720, height: 1000 },
  });
  const page = await browser.newPage();
  await page.setCacheEnabled(false);
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.evaluate(async (pwd) => {
    await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ username: 'admin', password: pwd }) });
  }, PWD);
  await page.reload({ waitUntil: 'networkidle2' });
  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await sleep(2000);

  // 1) 表头有「使用状态」列，且在「使用位置」之后
  const head = await page.evaluate(() => {
    const ths = [...document.querySelectorAll('#deviceRows')][0];
    const heads = [...document.querySelectorAll('table thead th')].map((t) => t.textContent.trim());
    const i = heads.indexOf('使用位置'), j = heads.indexOf('使用状态');
    return { heads, i, j };
  });
  ok('表头含「使用状态」列', head.j > 0, head.heads.join('|'));
  ok('位置在使用位置之后', head.j === head.i + 1, `使用位置=${head.i} 使用状态=${head.j}`);

  // 2) 行内状态徽标渲染
  const row1 = await page.evaluate(() => {
    const tr = document.querySelector('#deviceRows tr[data-id]');
    if (!tr) return null;
    const tds = [...tr.children];
    const heads = [...document.querySelectorAll('table thead th')].map((t) => t.textContent.trim());
    const idx = heads.indexOf('使用状态');
    const badge = tds[idx] && tds[idx].querySelector('.badge');
    const ops = tr.querySelector('.c-ops');
    const stBtn = ops && ops.querySelector('[data-act="status"]');
    return { badgeText: badge ? badge.textContent.trim() : null, hasStBtn: !!stBtn, host: tr.querySelector('.c-host b').textContent };
  });
  ok('行内使用状态徽标渲染', row1 && row1.badgeText, JSON.stringify(row1));
  ok('操作列有「状态」按钮', row1 && row1.hasStBtn);
  const HOST = row1 && row1.host;
  const before = row1 && row1.badgeText;

  // 3) 点击「状态」→ 弹窗出现，选项齐全
  await page.click('#deviceRows tr[data-id] [data-act="status"]');
  await sleep(400);
  const modal = await page.evaluate(() => {
    const m = document.querySelector('#statusModal');
    if (!m || m.classList.contains('hidden')) return null;
    return { visible: true, opts: [...m.querySelectorAll('#st-sel option')].map((o) => o.value), sub: m.querySelector('#stSub').textContent };
  });
  ok('状态弹窗打开', modal && modal.visible, modal && modal.sub);
  ok('弹窗选项齐全（在用/借用中/闲置/备用/维修中/已报废）',
    modal && ['在用', '借用中', '闲置', '备用', '维修中', '已报废'].every((v) => modal.opts.includes(v)), modal && modal.opts.join(','));

  // 4) 改成「闲置」并保存
  const target = before === '闲置' ? '备用' : '闲置';
  await page.select('#st-sel', target);
  await page.click('#stSave');
  await sleep(1800);

  // 5) 页面徽标更新 + 服务端持久化
  const after = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('#deviceRows tr[data-id]')]
      .find((t) => t.querySelector('.c-host b') && t.querySelector('.c-host b').textContent === document.querySelector('#deviceRows tr[data-id] .c-host b').textContent);
    const heads = [...document.querySelectorAll('table thead th')].map((t) => t.textContent.trim());
    const idx = heads.indexOf('使用状态');
    const badge = tr.children[idx].querySelector('.badge');
    return badge ? badge.textContent.trim() : null;
  });
  ok('页面徽标已更新为 ' + target, after === target, 'before=' + before + ' after=' + after);
  const srv = await page.evaluate(async (host) => {
    const r = await fetch('/api/devices', { credentials: 'same-origin' });
    const j = await r.json();
    const d = (j.devices || []).find((x) => x.hostname === host);
    return d && d.asset ? d.asset.status : null;
  }, HOST);
  ok('服务端已持久化 ' + target, srv === target, 'srv=' + srv);

  // 6) 改回原状态
  await page.click('#deviceRows tr[data-id] [data-act="status"]');
  await sleep(400);
  await page.select('#st-sel', before);
  await page.click('#stSave');
  await sleep(1500);
  const reverted = await page.evaluate(async (host) => {
    const r = await fetch('/api/devices', { credentials: 'same-origin' });
    const j = await r.json();
    const d = (j.devices || []).find((x) => x.hostname === host);
    return d && d.asset ? d.asset.status : null;
  }, HOST);
  ok('已还原为原状态', reverted === before, reverted);

  await page.screenshot({ path: 'tests/shot-status-col-new.png' });
  ok('无 JS 运行时错误', errs.length === 0, errs.join(' | '));
  await browser.close();
  console.log(`\n===== ${results.filter(Boolean).length}/${results.length} PASS =====`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error('ERR', e); process.exit(1); });
