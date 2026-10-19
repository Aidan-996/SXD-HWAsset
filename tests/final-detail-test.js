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
  await sleep(1500);
  const devId = await page.evaluate(async () => {
    const r = await fetch('/api/devices', { credentials: 'same-origin' }).then((x) => x.json());
    return r.devices[0].id;
  });
  await page.goto('http://192.168.188.112:8899/#/devices/' + devId, { waitUntil: 'networkidle2' });
  await sleep(1800);
  const txt = await page.evaluate(() => document.body.innerText);
  const checks = {
    内存SN: txt.includes('9D2C7AD5'),
    硬盘SMART健康: txt.includes('SMART 健康'),
    硬盘温度: txt.includes('℃'),
    网卡速率: txt.includes('1000') || txt.includes('1000M'),
  };
  console.log(JSON.stringify(checks));
  await page.screenshot({ path: 'shots/detail-fullhw.png', fullPage: false });
  // 滚动到硬件区
  await page.evaluate(() => { const el = [...document.querySelectorAll('div')].find((d) => d.textContent.trim() === '存储'); if (el) el.scrollIntoView(); });
  await sleep(300);
  await page.screenshot({ path: 'shots/detail-hw-section.png' });
  await browser.close();
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
