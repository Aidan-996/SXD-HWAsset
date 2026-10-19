/* 权限授予闭环：管理员在用户权限里勾选「查看打印机设备」→ 普通账号可见 */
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
  await wait(1400);
}
const navOf = (page) => page.evaluate(() => Array.from(document.querySelectorAll('.nav a'))
  .filter((a) => a.offsetParent !== null)
  .map((a) => a.querySelector('.nav-t').textContent.replace(/\s+/g, ' ').trim()));

async function setPrinterPerm(browser, checked) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await login(page, 'admin', 'admin123');
  await page.goto(BASE + '/#/users', { waitUntil: 'networkidle2' });
  await wait(1200);
  const ok = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('tr'));
    const row = rows.find((r) => r.innerText.indexOf('张三') >= 0 || r.innerText.indexOf('zhangsan') >= 0);
    const btn = row && row.querySelector('[data-userperm]');
    if (!btn) return false;
    btn.click();
    return true;
  });
  if (!ok) throw new Error('没找到张三这行的「权限」按钮');
  await page.waitForSelector('#p-box', { timeout: 5000 });
  await wait(400);
  await page.screenshot({ path: path.join(SHOTS, 'perm-dialog.png') });
  const res = await page.evaluate((want) => {
    const el = document.querySelector('#p-box input[data-perm-key="printer.view"]');
    if (!el) return { found: false };
    if (el.checked !== want) el.click();
    const group = el.closest('.perm-group');
    return { found: true, group: group ? group.querySelector('.perm-group-head').textContent : '' };
  }, checked);
  console.log('权限弹窗中包含 printer.view: ' + (res.found ? '是（分组：' + res.group + '）' : '否'));
  await page.click('#p-save');
  await wait(1500);
  await ctx.close();
  return res.found;
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--window-size=1440,900'],
    defaultViewport: { width: 1440, height: 900 },
  });

  // 1) 授予
  await setPrinterPerm(browser, true);
  let ctx = await browser.createBrowserContext();
  let page = await ctx.newPage();
  await login(page, 'zhangsan', '123456');
  let nav = await navOf(page);
  console.log('授权后 zhangsan 可见侧栏(' + nav.length + '): ' + nav.join(' | '));
  const shown = nav.some((t) => t.indexOf('打印机') >= 0);
  console.log('授权后能看到打印机设备: ' + (shown ? 'OK' : 'X 仍未显示'));
  await page.screenshot({ path: path.join(SHOTS, 'perm-granted.png') });
  await ctx.close();

  // 2) 收回，恢复默认
  await setPrinterPerm(browser, false);
  ctx = await browser.createBrowserContext();
  page = await ctx.newPage();
  await login(page, 'zhangsan', '123456');
  nav = await navOf(page);
  console.log('收回后 zhangsan 可见侧栏(' + nav.length + '): ' + nav.join(' | '));
  await ctx.close();

  await browser.close();
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
