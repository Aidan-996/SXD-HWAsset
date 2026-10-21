/* 调试：截图查看设备列表页实际渲染 */
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://192.168.188.112:8899';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--window-size=1600,1000'],
    defaultViewport: { width: 1600, height: 1000 },
  });
  const page = await browser.newPage();
  page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 200)));
  page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 200)));

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  const login = await page.evaluate(async () => {
    const r = await fetch('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ username: 'admin', password: 'Hh12345678.' }),
    });
    return { status: r.status, body: (await r.text()).slice(0, 200) };
  });
  console.log('login:', JSON.stringify(login));

  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 3000));
  await page.evaluate(() => { location.hash = '#/devices'; });
  await new Promise((r) => setTimeout(r, 3000));

  const info = await page.evaluate(() => ({
    hash: location.hash,
    viewHtmlLen: (document.querySelector('#view') || {}).innerHTML?.length || 0,
    rows: document.querySelectorAll('tr[data-id]').length,
    anyTr: document.querySelectorAll('tr').length,
    text: (document.querySelector('#view') || {}).innerText?.slice(0, 300) || '',
  }));
  console.log(JSON.stringify(info, null, 2));

  await page.screenshot({ path: 'tests/shot-devices.png' });
  await browser.close();
})().catch((e) => { console.error('FAIL', e); process.exit(2); });
