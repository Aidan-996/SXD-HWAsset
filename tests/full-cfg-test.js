const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--no-sandbox'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto('http://192.168.188.112:8899/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => {
    document.querySelector('#loginUser, #login-user, input[type=text]').value = 'admin';
    const p = document.querySelector('input[type=password]');
    p.value = 'admin123'; p.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('button[type=submit], .login-btn, #loginBtn');
  await sleep(1600);
  await page.goto('http://192.168.188.112:8899/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1500);
  const r = await page.evaluate(() => {
    const tr = document.querySelector('#deviceRows tr[data-id]');
    const tds = tr.querySelectorAll('td');
    const cfg = tds[6], brand = tds[3];
    return {
      brandText: brand.textContent.trim(),
      brandClipped: brand.scrollWidth > brand.clientWidth + 2,
      cfgText: cfg.textContent.trim(),
      cfgClipped: cfg.scrollWidth > cfg.clientWidth + 2,
      tableW: document.querySelector('table').scrollWidth,
      vw: window.innerWidth,
    };
  });
  console.log(JSON.stringify(r, null, 1));
  await page.screenshot({ path: 'shots/full-cfg.png' });
  await browser.close();
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
