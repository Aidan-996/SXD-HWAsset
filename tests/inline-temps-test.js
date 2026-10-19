/* 资产列表行内硬件温度实测 */
const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = 'http://127.0.0.1:8899';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--no-sandbox', '--lang=zh-CN'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => {
    const u = document.querySelector('#loginUser, #login-user, input[type=text]');
    if (u) { u.value = 'admin'; u.dispatchEvent(new Event('input', { bubbles: true })); }
    const p = document.querySelector('input[type=password]');
    p.value = 'admin123'; p.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('button[type=submit], .login-btn, #loginBtn');
  await sleep(1800);
  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1500);

  const info = await page.evaluate(() => {
    const th = Array.from(document.querySelectorAll('thead th')).map((e) => e.textContent.trim());
    const first = document.querySelector('#deviceRows tr[data-id] .rt-temps');
    return {
      head: th,
      temps: first ? Array.from(first.querySelectorAll('.rt-t')).map((e) => e.textContent.trim()) : null,
      colors: first ? Array.from(first.querySelectorAll('.rt-t')).map((e) => e.style.color) : null,
      grids: document.querySelectorAll('#deviceRows .rt-temps').length,
    };
  });
  console.log('表头:', JSON.stringify(info.head));
  console.log('首行温度:', JSON.stringify(info.temps), JSON.stringify(info.colors));
  console.log('有温度网格的行数:', info.grids);
  await page.screenshot({ path: 'tests/shots/inline-temps.png' });

  // 手机视口
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await sleep(600);
  const mob = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
    scrollW: document.documentElement.scrollWidth,
  }));
  console.log('手机端:', JSON.stringify(mob));
  await page.screenshot({ path: 'tests/shots/inline-temps-mobile.png' });

  console.log('页面错误:', errs.length ? JSON.stringify(errs) : '无');
  await browser.close();
})();
