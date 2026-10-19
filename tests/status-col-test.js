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
  // 检查状态列徽章不换行（单行高度 ≈ 22px）
  const r = await page.evaluate(() => {
    const td = document.querySelector('#deviceRows tr[data-id] td:nth-child(9)');
    const badge = td.querySelector('.badge');
    const rect = badge.getBoundingClientRect();
    return { h: Math.round(rect.height), w: Math.round(rect.width), text: badge.textContent };
  });
  console.log('状态徽章:', JSON.stringify(r));
  await page.screenshot({ path: 'shots/status-col.png' });
  await browser.close();
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
