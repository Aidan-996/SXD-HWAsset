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
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.type('#loginUser', 'admin');
  await page.type('#loginPwd', 'admin123');
  await page.evaluate(() => document.querySelector('#loginForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await sleep(1800);
  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1500);
  await page.screenshot({ path: 'shots/dept-row-btn.png' });
  await page.click('[data-act="dept"]');
  await sleep(500);
  await page.screenshot({ path: 'shots/dept-modal.png' });
  await page.evaluate(() => closeDeptModal());
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle2' });
  await sleep(1500);
  await page.evaluate(() => {
    const hs = Array.from(document.querySelectorAll('h3'));
    const h = hs.find((x) => x.textContent.includes('部署采集端'));
    if (h) h.scrollIntoView({ block: 'center' });
  });
  await sleep(400);
  await page.screenshot({ path: 'shots/settings-deploy.png' });
  console.log('errors:', errs.length ? errs : 'none');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
