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
  await page.goto('http://192.168.188.112:8899/#/formlist', { waitUntil: 'networkidle2' });
  await sleep(1500);
  await page.evaluate(() => { const b = document.querySelector('#newReceive'); if (b) b.click(); });
  await sleep(800);
  // 若在领用单页有新建入口按钮
  const has = await page.evaluate(() => !!document.querySelector('#nf-reason-sel'));
  console.log('场景下拉存在:', has);
  if (has) {
    const opts = await page.$$eval('#nf-reason-sel option', (os) => os.map((o) => o.textContent));
    console.log('选项:', JSON.stringify(opts));
    await page.select('#nf-reason-sel', '__custom__');
    await sleep(300);
    const shown = await page.evaluate(() => getComputedStyle(document.querySelector('#nf-reason-custom')).display !== 'none');
    console.log('选"其他"后自定义框显示:', shown);
    await page.screenshot({ path: 'shots/purpose-sel.png' });
  }
  await browser.close();
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
