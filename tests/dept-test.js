/* 划分部门功能 E2E 测试 */
const puppeteer = require('puppeteer-core');
const BASE = 'http://127.0.0.1:8899';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: 'new',
    args: ['--no-sandbox', '--window-size=1500,950', '--force-device-scale-factor=1'],
    defaultViewport: { width: 1500, height: 950 },
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  // 登录
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => { localStorage.clear(); });
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.type('#loginUser', 'admin');
  await page.type('#loginPwd', 'admin123');
  await page.evaluate(() => document.querySelector('#loginForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await sleep(2000);

  const out = {};
  out.who = await page.evaluate(() => (window.state && state.user && state.user.username) || '?');

  // 1. 资产列表：筛选下拉含"＋ 新增部门…"
  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1500);
  out.filterHasAdd = await page.evaluate(() => {
    const s = document.querySelector('#fDept');
    return s ? Array.from(s.options).map((o) => o.textContent).filter((t) => t.includes('新增')) : [];
  });
  out.statusHasAdd = await page.evaluate(() => {
    const s = document.querySelector('#fStatus');
    return s ? Array.from(s.options).map((o) => o.textContent).filter((t) => t.includes('新增')) : [];
  });
  out.typeHasAdd = await page.evaluate(() => {
    const s = document.querySelector('#fType');
    return s ? Array.from(s.options).map((o) => o.textContent).filter((t) => t.includes('新增')) : [];
  });

  // 2. 行内有"部门"按钮，点击打开弹层，且弹层只有下拉没有输入框
  out.rowHasDeptBtn = await page.evaluate(() => !!document.querySelector('[data-act="dept"]'));
  await page.click('[data-act="dept"]');
  await sleep(600);
  out.modalShown = await page.evaluate(() => !document.querySelector('#deptModal').classList.contains('hidden'));
  out.modalOptions = await page.evaluate(() => Array.from(document.querySelectorAll('#dp-sel option')).map((o) => o.textContent));
  out.modalHasTextInput = await page.evaluate(() => !!document.querySelector('#dp-new'));
  out.batchRowShown = await page.evaluate(() => !document.querySelector('#dp-batch-row').classList.contains('hidden'));

  // 3. 选择部门保存
  const beforeDept = await page.evaluate(() => {
    const tr = document.querySelector('[data-act="dept"]').closest('tr');
    return tr.children[7].textContent.trim();
  });
  await page.select('#dp-sel', '技术部');
  await page.click('#dpSave');
  await sleep(1500);
  const afterDept = await page.evaluate(() => {
    const tr = document.querySelector('[data-act="dept"]').closest('tr');
    return tr.children[7].textContent.trim();
  });
  out.deptChange = beforeDept + ' -> ' + afterDept;

  // 4. 详情页部门为下拉
  await page.evaluate(() => { location.hash = '#/devices'; });
  await sleep(800);
  await page.click('[data-act="view"]');
  await sleep(1500);
  out.detailIsSelect = await page.evaluate(() => {
    const el = document.querySelector('#f-department');
    return el ? el.tagName : 'missing';
  });
  out.detailValue = await page.evaluate(() => document.querySelector('#f-department') && document.querySelector('#f-department').value);

  // 5. 筛选下拉直接新增部门（stub prompt）
  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1500);
  await page.evaluate(() => { window.prompt = () => '研发一部'; });
  await page.evaluate(() => {
    const s = document.querySelector('#fDept');
    s.value = '__add__';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(1800);
  out.afterAddOptions = await page.evaluate(() => {
    const s = document.querySelector('#fDept');
    return s ? Array.from(s.options).map((o) => o.textContent) : [];
  });

  // 截图
  await page.screenshot({ path: 'shots/dept-filter-add.png' });

  // 清理测试部门
  await page.evaluate(async () => {
    const t = document.cookie.match(/(?:^|;\s*)hw_token=([^;]+)/);
    await fetch('/api/options', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'dept', value: '研发一部', action: 'remove' }) });
  });

  console.log(JSON.stringify(out, null, 2));
  console.log('JS_ERRORS:', errors.length ? errors : 'none');
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
