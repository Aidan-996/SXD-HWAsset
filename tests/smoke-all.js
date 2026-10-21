/* 全页面冒烟：登录 + 逐页打开，收集 pageerror / 请求失败 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8899';
const SHOTS = path.join(__dirname, '..', 'shots');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGES = [
  ['home', '#/home'],
  ['devices', '#/devices'],
  ['devices-thermal', '#/devices?tab=thermal'],
  ['consumables', '#/consumables'],
  ['forms', '#/forms'],
  ['screens', '#/screens'],
  ['activity', '#/activity'],
  ['alerts', '#/alerts'],
  ['logs', '#/logs'],
  ['users', '#/users'],
  ['settings', '#/settings'],
];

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
  page.on('requestfailed', (r) => errs.push('REQFAIL: ' + r.url() + ' ' + ((r.failure() || {}).errorText || '')));

  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await page.waitForSelector('#loginUser', { visible: true });
  await page.type('#loginUser', 'admin');
  await page.type('#loginPwd', process.env.ADMIN_PWD || 'admin123');
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await wait(1800);

  for (const [name, hash] of PAGES) {
    errs.length = 0;
    await page.goto(BASE + '/' + hash, { waitUntil: 'networkidle2' });
    await wait(name === 'screens' ? 2200 : 1100);
    const info = await page.evaluate(() => {
      const v = document.querySelector('#view');
      return {
        len: v ? v.innerText.trim().length : 0,
        head: v ? v.innerText.trim().replace(/\s+/g, ' ').slice(0, 90) : '',
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    await page.screenshot({ path: path.join(SHOTS, 'smoke-' + name + '.png') });
    console.log(((errs.length ? 'X ' : 'OK ') + name).padEnd(20) + ' text=' + String(info.len).padEnd(6)
      + ' overflow=' + info.overflow + ' | ' + info.head);
    if (errs.length) console.log('   ' + errs.join('\n   '));
  }
  await browser.close();
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
