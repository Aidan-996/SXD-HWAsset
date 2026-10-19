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
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle2' });
  await sleep(1500);
  const box = await page.evaluateHandle(() => {
    const hs = Array.from(document.querySelectorAll('h3'));
    const h = hs.find((x) => x.textContent.includes('部署采集端'));
    return h ? h.closest('.card') : null;
  });
  const el = box.asElement();
  if (el) {
    await el.scrollIntoView();
    await sleep(400);
    await el.screenshot({ path: 'shots/settings-deploy.png' });
    const txt = await page.evaluate(() => {
      const hs = Array.from(document.querySelectorAll('h3'));
      const h = hs.find((x) => x.textContent.includes('部署采集端'));
      return h.closest('.card').innerText.replace(/\n{2,}/g, '\n');
    });
    console.log(txt);
  } else {
    console.log('card not found');
  }
  console.log('pageerrors=', errs.length, errs.slice(0, 3));
  await browser.close();
})();
