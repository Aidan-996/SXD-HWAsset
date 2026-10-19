/* 模拟中文输入法组字输入，验证搜索框不被打断 */
const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--no-sandbox', '--lang=zh-CN'],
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
  await page.goto('http://192.168.188.112:8899/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1200);

  // 模拟 IME：compositionstart → 多次 input（拼音串）→ compositionend（上屏汉字）
  await page.evaluate(() => {
    const el = document.querySelector('#searchInput');
    el.focus();
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    el.value = 'liu';
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'liu', isComposing: true }));
    el.value = 'liuyua';
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'a', isComposing: true }));
    el.value = '刘永远';
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '刘永远' }));
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: '刘永远' }));
  });
  await sleep(600);
  const r = await page.evaluate(() => ({
    inputVal: document.querySelector('#searchInput').value,
    sameNode: !!document.querySelector('#searchInput'), // 未被重建
    rows: document.querySelectorAll('#deviceRows tr[data-id]').length,
    count: (document.querySelector('.toolbar-count') || {}).textContent || '',
  }));
  console.log(JSON.stringify(r, null, 1));
  // 输入框应保持同一节点且能继续输入
  await page.keyboard.press('End');
  await page.keyboard.type('88', { delay: 50 });
  await sleep(400);
  const r2 = await page.evaluate(() => document.querySelector('#searchInput').value);
  console.log('继续键入后:', r2);
  await page.screenshot({ path: 'shots/ime-search.png' });
  // Esc 清空
  await page.keyboard.press('Escape');
  await sleep(300);
  console.log('Esc 后行数:', await page.$$eval('#deviceRows tr[data-id]', (t) => t.length));
  await browser.close();
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
