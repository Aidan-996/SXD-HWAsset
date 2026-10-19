/* 综合验证：选项管理 + 查看按钮 + 资产页下拉 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8899';
const SHOTS = path.join(__dirname, '..', 'shots');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  if (!fs.existsSync(SHOTS)) fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--window-size=1440,900'],
    defaultViewport: { width: 1440, height: 900 },
  });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(BASE, { waitUntil: 'networkidle2' });
  await page.type('#loginUser', 'admin');
  await page.type('#loginPwd', 'admin123');
  await page.click('#loginForm button[type=submit]');
  await page.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await wait(1800);

  // 1. 设置页选项管理卡片
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle2' });
  await wait(1200);
  const hasCard = await page.evaluate(() => document.body.innerText.includes('分类 / 状态 / 部门'));
  console.log('设置页含选项管理卡片:', hasCard);
  await page.screenshot({ path: path.join(SHOTS, 'settings-options.png'), fullPage: true });

  // 2. 添加自定义状态
  await page.type('[data-opt-input="status"]', '待维修');
  await page.click('[data-opt-add="status"]');
  await wait(1200);
  const added = await page.evaluate(() => {
    return [...document.querySelectorAll('.opt-tag')].some((t) => t.textContent.includes('待维修'));
  });
  console.log('添加自定义状态「待维修」:', added);

  // 3. 资产页状态下拉含新选项
  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await wait(1200);
  const opts = await page.$$eval('#fStatus option', (els) => els.map((e) => e.textContent));
  console.log('状态下拉:', opts.join('/'));
  await page.screenshot({ path: path.join(SHOTS, 'devices-final.png') });

  // 4. 点击"查看"按钮
  await page.click('.device-row [data-act="view"], tbody tr [data-act="view"]');
  await wait(1500);
  const hash = await page.evaluate(() => location.hash);
  const title = await page.evaluate(() => document.querySelector('#pageTitle') && document.querySelector('#pageTitle').textContent);
  console.log('点击查看 ->', hash, '| 页面标题:', title);

  // 5. 清理：删除测试状态
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle2' });
  await wait(1000);
  await page.evaluate(() => {
    const el = document.querySelector('[data-opt-del="status"][data-opt-val="待维修"]');
    if (el) el.click();
  });
  await wait(1000);
  console.log('清理测试状态完成');
  console.log('JS 错误:', errs.length ? errs.join(' | ') : '无');
  await browser.close();
})();
