const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] });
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
  const devId = await page.evaluate(async () => (await (await fetch('/api/devices', { credentials: 'same-origin' })).json()).devices[0].id);
  await page.goto('http://192.168.188.112:8899/#/devices/' + devId, { waitUntil: 'networkidle2' });
  await sleep(1800);
  const txt = await page.evaluate(() => document.body.innerText);
  console.log('Gbps:', txt.includes('Gbps'), '| 已连接:', txt.includes('已连接'), '| 网络区块:', txt.slice(txt.indexOf('网络'), txt.indexOf('网络') + 160).replace(/\n/g, ' | '));
  await browser.close();
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
