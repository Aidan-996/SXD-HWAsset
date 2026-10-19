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

  // 取一台有画面的设备
  const id = await page.evaluate(async () => {
    const r = await api('/api/monitor/overview');
    const d = (r.devices || []).find((x) => x.shotAt) || (r.devices || [])[0];
    return d ? d.id : null;
  });
  if (!id) { console.log('no device'); await browser.close(); return; }

  await page.goto(BASE + '/#/screens/' + id, { waitUntil: 'networkidle2' });
  await sleep(2500);

  const info = await page.evaluate(() => ({
    records: MON.frames.length,
    raw: MON.allFrames.length,
    grain: MON.grain,
    clock: (document.querySelector('#monClock') || {}).textContent,
    hasGrain: !!document.querySelector('#monGrain'),
    img: (document.querySelector('#monStage img') || {}).naturalWidth || 0,
  }));
  console.log('默认粒度:', JSON.stringify(info));
  await page.screenshot({ path: 'shots/mon-record-5min.png' });

  // 切换为每 1 分钟
  await page.select('#monGrain', '60');
  await sleep(600);
  const after = await page.evaluate(() => ({ records: MON.frames.length, clock: (document.querySelector('#monClock') || {}).textContent }));
  console.log('切换 1 分钟:', JSON.stringify(after));

  await page.select('#monGrain', '300');
  await sleep(400);
  await page.click('#monFull');
  await sleep(900);
  const full = await page.evaluate(() => {
    const l = document.querySelector('#monFullLayer');
    const img = document.querySelector('#monFullImg');
    return { layer: !!l, cls: l ? l.className : '', w: img ? img.naturalWidth : 0, h: img ? img.naturalHeight : 0, clock: (document.querySelector('#monFullClock') || {}).textContent };
  });
  console.log('全屏层:', JSON.stringify(full));
  await page.screenshot({ path: 'shots/mon-fullscreen.png' });

  await page.keyboard.press('Escape');
  await sleep(500);
  const closed = await page.evaluate(() => !document.querySelector('#monFullLayer'));
  console.log('Esc 关闭 =', closed);

  console.log('pageerrors=', errs.length, errs.slice(0, 3));
  await browser.close();
})();
