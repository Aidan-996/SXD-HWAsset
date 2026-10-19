/* 温度监控独立为侧栏菜单后的实测：侧栏入口、独立页面、资产管理页不再重复、权限隐藏 */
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

  const login = async (u, p) => {
    await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
    await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch (_) {} });
    await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
    await page.evaluate((uu, pp) => {
      const ui = document.querySelector('#loginUser');
      const pi = document.querySelector('#loginPwd');
      if (ui) { ui.value = uu; ui.dispatchEvent(new Event('input', { bubbles: true })); }
      if (pi) { pi.value = pp; pi.dispatchEvent(new Event('input', { bubbles: true })); }
    }, u, p);
    await page.click('#loginForm button[type=submit]');
    await sleep(1800);
  };

  await login('admin', 'Hh12345678.');

  // 1. 侧栏应有独立的温度监控入口
  const navThermal = await page.evaluate(() => {
    const a = document.querySelector('.nav a[data-nav="thermal"]');
    return a ? { href: a.getAttribute('href'), hidden: a.classList.contains('hidden'), text: a.textContent.trim().replace(/\s+/g, ' ') } : null;
  });
  console.log('[1] 侧栏温度监控入口(应存在且可见):', JSON.stringify(navThermal));

  // 2. 点击进入独立页面
  await page.evaluate(() => document.querySelector('.nav a[data-nav="thermal"]').click());
  await sleep(2000);
  const thermalInfo = await page.evaluate(() => ({
    hash: location.hash,
    title: (document.querySelector('#pageTitle') || {}).textContent,
    navActive: (document.querySelector('.nav a[data-nav="thermal"]') || { className: '' }).className.includes('active'),
    kpi: document.querySelectorAll('#thKpi .kpi').length,
    rows: document.querySelectorAll('#thRows tr[data-id]').length,
    sum: (document.querySelector('#thSum') || {}).textContent,
    hasStrip: !!document.querySelector('.temp-strip'),
    hasDevTabs: !!document.querySelector('.dev-tabs'),
  }));
  console.log('[2] 温度监控独立页(应 hash=#/thermal, 无 dev-tabs):', JSON.stringify(thermalInfo));
  await page.screenshot({ path: 'tests/shots/thermal-page.png' });

  // 3. 资产管理页：不再有温度监控标签，概览条按钮跳到 #/thermal
  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1500);
  const devInfo = await page.evaluate(() => ({
    tabs: Array.from(document.querySelectorAll('.dev-tab')).map((b) => b.textContent.trim().replace(/\s+/g, ' ')),
    thermalTab: !!document.querySelector('.dev-tab[data-devtab="thermal"]'),
    hasStrip: !!document.querySelector('.temp-strip'),
    rows: document.querySelectorAll('#deviceRows tr[data-id]').length,
  }));
  console.log('[3] 资产管理页(应无温度标签, 保留概览条):', JSON.stringify(devInfo));
  const tsClicked = await page.evaluate(() => {
    const b = document.querySelector('#tsGo');
    if (!b) return false;
    b.click(); return true;
  });
  await sleep(1800);
  const afterTs = await page.evaluate(() => ({ hash: location.hash, kpi: document.querySelectorAll('#thKpi .kpi').length }));
  console.log('[3b] 概览条「温度明细」跳转(应 #/thermal):', tsClicked, JSON.stringify(afterTs));

  // 4. 手机端：更多页含温度监控入口
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.goto(BASE + '/#/more', { waitUntil: 'networkidle2' });
  await sleep(1200);
  const mobile = await page.evaluate(() => ({
    moreHasThermal: Array.from(document.querySelectorAll('.more-row')).some((a) => a.getAttribute('href') === '#/thermal'),
    overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
  }));
  console.log('[4] 手机端更多页(应含温度监控):', JSON.stringify(mobile));

  console.log('页面错误:', errs.length ? JSON.stringify(errs) : '无');
  await browser.close();
})();
