/* 验证失焦/结束时补发按键抬起：按住 Alt -> 触发 blur -> 应发出 Alt keyup */
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8899';
const HOST = process.argv[2] || 'DESKTOP-Q99SCBI';
const wait = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], defaultViewport: { width: 1440, height: 900 } });
  const p = await b.newPage();
  const payloads = [];
  p.on('request', (r) => { if (r.method() === 'POST' && /\/input$/.test(r.url())) payloads.push(r.postData()); });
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
  await wait(2500);
  await p.click('#rdStage');  // 聚焦并确保控制开启
  payloads.length = 0;

  // 1) 按下 Alt
  await p.keyboard.down('Alt');
  await wait(150);
  const downSent = payloads.some(s => s.includes('"t":"k"') && s.includes('"vk":18') && s.includes('"down":1'));
  // 2) 触发窗口失焦（真实场景：Alt+Tab 切走）
  await p.evaluate(() => window.dispatchEvent(new Event('blur')));
  await wait(400);
  const blurRelease = payloads.some(s => s.includes('"t":"k"') && s.includes('"vk":18') && s.includes('"down":0'));
  console.log('Alt 按下已发送:', downSent, ' 失焦后补发 Alt 抬起:', blurRelease);

  // 3) 再按住 Ctrl，然后点"结束协助"，验证关闭时也补发抬起
  payloads.length = 0;
  await p.keyboard.down('Control');
  await wait(150);
  payloads.length = 0; // 只看结束时的补发
  const end = await p.$('#rdEnd');
  await end.click();
  await wait(600);
  const closeRelease = payloads.some(s => s.includes('"t":"k"') && s.includes('"vk":17') && s.includes('"down":0'));
  const mouseRelease = payloads.some(s => s.includes('"t":"c"') && s.includes('"down":0'));
  console.log('结束时补发 Ctrl 抬起:', closeRelease, ' 补发鼠标抬起:', mouseRelease);
  console.log('=== 结束时的补发内容 ===');
  payloads.forEach((s, i) => console.log(i, s));
  await b.close();
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
