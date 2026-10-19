/* 抓取远程协助里"双击"实际发给采集端的输入事件 */
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8899';
const HOST = process.argv[2] || 'DESKTOP-Q99SCBI';
const wait = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], defaultViewport: { width: 1440, height: 900 } });
  const p = await b.newPage();
  const payloads = [];
  p.on('request', (r) => {
    if (r.method() === 'POST' && /\/input$/.test(r.url())) {
      payloads.push(r.postData());
    }
  });
  await p.goto(BASE, { waitUntil: 'networkidle2' });
  await p.waitForSelector('#loginUser', { visible: true });
  await p.type('#loginUser', 'admin');
  await p.type('#loginPwd', 'Hh12345678.');
  await p.click('#loginForm button[type=submit]');
  await p.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await p.goto(BASE + '/#/remote', { waitUntil: 'networkidle2' });
  await wait(1500);
  const ok = await p.evaluate((host) => {
    const tr = [...document.querySelectorAll('#rdRows tr[data-rid]')].find(x => x.innerText.includes(host));
    if (!tr) return false;
    tr.querySelector('[data-rd="start"]').click();
    return true;
  }, HOST);
  if (!ok) throw new Error('找不到设备行');
  await p.waitForSelector('#rdStage', { timeout: 20000 });
  await wait(3000);
  const box = await p.evaluate(() => {
    const r = document.querySelector('#rdImg').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  payloads.length = 0;
  await p.mouse.move(box.x, box.y);
  await wait(120);
  await p.mouse.down(); await wait(40); await p.mouse.up();
  await wait(90);
  await p.mouse.down(); await wait(40); await p.mouse.up();
  await wait(800);
  console.log('=== 双击期间发出的 /input 请求 ===');
  payloads.forEach((s, i) => console.log(i, s));
  const end = await p.$('#rdEnd'); if (end) await end.click();
  await wait(500);
  await b.close();
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
