/* 资料卡完整硬件（含溢出检测）+ 转交下拉 + 行内温度 联测 v2 */
const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = 'http://127.0.0.1:8899';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--no-sandbox', '--lang=zh-CN'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => {
    const u = document.querySelector('#loginUser, #login-user, input[type=text]');
    if (u) { u.value = 'admin'; u.dispatchEvent(new Event('input', { bubbles: true })); }
    const p = document.querySelector('input[type=password]');
    p.value = 'admin123'; p.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('button[type=submit], .login-btn, #loginBtn');
  await sleep(1800);

  /* 资料卡 */
  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1200);
  const devId = await page.evaluate(() => document.querySelector('#deviceRows tr[data-id]').dataset.id);
  await page.goto(BASE + '/#/cards/' + encodeURIComponent(devId), { waitUntil: 'networkidle2' });
  await sleep(2000);
  const card = await page.evaluate(() => {
    const c = document.querySelector('.asset-card');
    const hw = c.querySelector('.ac-hw');
    const foot = c.querySelector('.ac-foot');
    const secs = Array.from(c.querySelectorAll('.ac-sec')).map((s) => s.querySelector('h6').textContent);
    return {
      secs,
      hwOverflow: hw.scrollHeight > hw.clientHeight + 2,
      cardOverflow: c.scrollHeight > c.clientHeight + 2,
      footVisible: foot.getBoundingClientRect().top < c.getBoundingClientRect().bottom,
      note: (c.querySelector('.ac-note') || {}).textContent || null,
    };
  });
  console.log('【资料卡】节:', JSON.stringify(card.secs));
  console.log('【资料卡】硬件区溢出:', card.hwOverflow, '整卡溢出:', card.cardOverflow, '底部可见:', card.footVisible, '备注:', card.note);
  await page.screenshot({ path: 'tests/shots/card-full.png', clip: { x: 190, y: 120, width: 480, height: 640 } });

  /* 转交下拉 */
  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1200);
  await page.evaluate(() => document.querySelector('#deviceRows tr[data-id] [data-act="transfer"]').click());
  await sleep(500);
  const t1 = await page.evaluate(() => ({
    sel: !!document.querySelector('#t-note-sel'),
    val: (document.querySelector('#t-note-sel') || {}).value,
    customHidden: (document.querySelector('#t-note-custom') || {}).style.display,
  }));
  console.log('【转交下拉】', JSON.stringify(t1));
  await page.screenshot({ path: 'tests/shots/transfer-note-sel.png' });

  console.log('页面错误:', errs.length ? JSON.stringify(errs) : '无');
  await browser.close();
})();
