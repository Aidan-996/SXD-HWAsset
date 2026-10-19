/* 快速截图：资产列表是否横向溢出 + 屏幕监控页状态 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8899';
const SHOTS = path.join(__dirname, '..', 'shots');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  if (!fs.existsSync(SHOTS)) fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--window-size=1440,900'],
    defaultViewport: { width: 1440, height: 900 },
  });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGEERROR: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text()); });
  page.on('requestfailed', (r) => errs.push('REQFAIL: ' + r.url() + ' ' + (r.failure() || {}).errorText));

  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await page.waitForSelector('#loginUser', { visible: true });
  await page.type('#loginUser', 'admin');
  await page.type('#loginPwd', 'admin123');
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await wait(2000);

  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await wait(1500);
  const ov = await page.evaluate(() => {
    const wrap = document.querySelector('.table-scroll');
    const tb = document.querySelector('.table-card table');
    return wrap ? { scrollW: wrap.scrollWidth, clientW: wrap.clientWidth, overflow: wrap.scrollWidth - wrap.clientWidth, tableW: tb ? tb.getBoundingClientRect().width : 0 } : null;
  });
  console.log('资产表格宽度:', JSON.stringify(ov));
  await page.screenshot({ path: path.join(SHOTS, 'devices-fit.png') });

  await page.goto(BASE + '/#/screens', { waitUntil: 'networkidle2' });
  await wait(2500);
  const txt = await page.evaluate(() => (document.querySelector('#view') || {}).innerText || '');
  console.log('=== 屏幕监控页文本 ===\n' + txt.slice(0, 700));
  await page.screenshot({ path: path.join(SHOTS, 'screens-state.png') });

  console.log('=== 错误 ===\n' + (errs.length ? errs.join('\n') : '无'));
  await browser.close();
})();
