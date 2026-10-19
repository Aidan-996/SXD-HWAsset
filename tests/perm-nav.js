/* 侧栏权限可见性测试：无权限的菜单项必须完全不可见，直接改 hash 也进不去 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8899';
const SHOTS = path.join(__dirname, '..', 'shots');
const user = process.argv[2] || 'sbx1';
const pass = process.argv[3] || 'Sb123456';
const tag = process.argv[4] || 'restricted';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(page, u, p) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await page.waitForSelector('#loginUser', { visible: true });
  await page.$eval('#loginUser', (el) => { el.value = ''; });
  await page.$eval('#loginPwd', (el) => { el.value = ''; });
  await page.type('#loginUser', u);
  await page.type('#loginPwd', p);
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await wait(1500);
}

async function navItems(page) {
  return page.$$eval('#app .sidebar .nav a', (els) => els.map((e) => ({
    text: (e.querySelector('.nav-t') ? e.querySelector('.nav-t').childNodes[0].textContent : e.textContent).trim(),
    hidden: e.classList.contains('hidden') || getComputedStyle(e).display === 'none',
  })));
}

async function tabItems(page) {
  return page.$$eval('#app .tabbar a', (els) => els.map((e) => ({
    text: e.textContent.trim(),
    hidden: e.classList.contains('hidden') || getComputedStyle(e).display === 'none',
  })));
}

async function probe(page, hash) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await wait(600);
  return page.evaluate(() => location.hash);
}

(async () => {
  if (!fs.existsSync(SHOTS)) fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--force-device-scale-factor=1', '--window-size=1440,960'],
    defaultViewport: { width: 1440, height: 960 },
  });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await login(page, user, pass);

  const nav = await navItems(page);
  const tabs = await tabItems(page);
  console.log('=== 侧栏项（' + tag + ' / ' + user + '）===');
  nav.forEach((n) => console.log((n.hidden ? '  [隐藏] ' : '  [显示] ') + n.text));
  console.log('=== 手机底栏 ===');
  tabs.forEach((n) => console.log((n.hidden ? '  [隐藏] ' : '  [显示] ') + n.text));

  const routes = ['#/screens', '#/activity', '#/logs', '#/users', '#/settings'];
  console.log('=== 直接访问受限路由 ===');
  for (const r of routes) {
    const final = await probe(page, r);
    console.log('  ' + r + '  ->  ' + final + (final === '#/overview' ? '  (已退回首页)' : '  ⚠ 仍停留在受限页'));
    await page.goto(BASE + '/#/overview', { waitUntil: 'domcontentloaded' });
    await wait(400);
  }

  await page.goto(BASE + '/#/overview', { waitUntil: 'networkidle2' });
  await wait(1200);
  await page.screenshot({ path: path.join(SHOTS, 'nav-' + tag + '-desktop.png') });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(BASE + '/#/more', { waitUntil: 'networkidle2' });
  await wait(1200);
  const moreItems = await page.$$eval('.more-row b', (els) => els.map((e) => e.textContent.trim()));
  console.log('=== 更多页可见入口 ===\n  ' + moreItems.join(' / '));
  await page.screenshot({ path: path.join(SHOTS, 'nav-' + tag + '-mobile-more.png'), fullPage: true });

  console.log('JS 错误: ' + (errs.length ? errs.join(' | ') : '无'));
  await browser.close();
})();
