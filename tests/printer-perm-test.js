/* 打印机设备栏目权限验证：普通账号看不到，管理员正常 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8899';
const SHOTS = path.join(__dirname, '..', 'shots');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(page, user, pwd) {
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await page.waitForSelector('#loginUser', { visible: true });
  await page.type('#loginUser', user);
  await page.type('#loginPwd', pwd);
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await wait(1500);
}

const visibleNav = (page) => page.evaluate(() => Array.from(document.querySelectorAll('.nav a'))
  .filter((a) => a.offsetParent !== null)
  .map((a) => a.querySelector('.nav-t').textContent.replace(/\s+/g, ' ').trim()));

(async () => {
  if (!fs.existsSync(SHOTS)) fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--window-size=1440,900'],
    defaultViewport: { width: 1440, height: 900 },
  });

  for (const role of [{ u: 'zhangsan', p: '123456', tag: 'operator' }, { u: 'admin', p: 'admin123', tag: 'admin' }]) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push('PAGEERROR: ' + e.message));
    await login(page, role.u, role.p);

    const nav = await visibleNav(page);
    console.log('[' + role.tag + '] 可见侧栏(' + nav.length + '项): ' + nav.join(' | '));

    await page.goto(BASE + '/#/consumables', { waitUntil: 'networkidle2' });
    await wait(1500);
    const st = await page.evaluate(() => ({ hash: location.hash, head: (document.querySelector('#view') || {}).innerText.replace(/\s+/g, ' ').slice(0, 60) }));
    console.log('[' + role.tag + '] 直接访问 #/consumables → ' + st.hash + ' | ' + st.head);
    await page.screenshot({ path: path.join(SHOTS, 'perm-' + role.tag + '.png') });
    console.log('[' + role.tag + '] 错误: ' + (errs.length ? errs.join('; ') : '无'));
    await ctx.close();
  }
  await browser.close();
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
