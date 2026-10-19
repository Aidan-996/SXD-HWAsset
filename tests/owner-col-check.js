/* 验证使用人列不再竖排换行 */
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

  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await page.waitForSelector('#loginUser', { visible: true });
  await page.type('#loginUser', 'admin');
  await page.type('#loginPwd', 'Hh12345678.');
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await wait(2000);

  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await wait(1800);
  const info = await page.evaluate(() => {
    const cells = [...document.querySelectorAll('#deviceRows td.c-user')];
    return cells.map((c) => {
      const nameDiv = c.firstElementChild;
      const r = nameDiv.getBoundingClientRect();
      const lineHeight = parseFloat(getComputedStyle(nameDiv).lineHeight) || 18;
      return { name: nameDiv.textContent, h: Math.round(r.height), lines: Math.max(1, Math.round(r.height / lineHeight)) };
    });
  });
  console.log('使用人单元格:', JSON.stringify(info, null, 1));
  await page.screenshot({ path: path.join(SHOTS, 'owner-col-fix.png') });
  console.log('=== 错误 ===\n' + (errs.length ? errs.join('\n') : '无'));
  await browser.close();
})();
