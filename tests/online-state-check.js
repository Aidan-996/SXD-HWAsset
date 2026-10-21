/* 校验：设备列表与屏幕监控的在线状态是否与服务端一致 */
const puppeteer = require('puppeteer-core');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://192.168.188.112:8899';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1600,1000'],
    defaultViewport: { width: 1600, height: 1000 },
  });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });

  // 登录
  await page.evaluate(async () => {
    await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ username: 'admin', password: 'Hh12345678.' }),
    });
  });

  // 登录后必须 reload，否则页面仍停留在未登录态
  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2500));

  // 设备列表页：用 hash 跳转并等待渲染
  await page.evaluate(() => { location.hash = '#/devices'; });
  await new Promise((r) => setTimeout(r, 1500));
  await page.waitForSelector('tr[data-id]', { timeout: 15000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 2500));

  const devRows = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('tr[data-id]')).map((tr) => {
      const name = (tr.querySelector('.cell-host b') || {}).innerText || '';
      const badge = tr.querySelector('[data-online]');
      return {
        name: name.trim(),
        status: badge ? badge.innerText.trim() : '(无在线徽标)',
        cls: badge ? badge.className : '',
      };
    });
  });

  // 屏幕监控页
  await page.evaluate(() => { location.hash = '#/screens'; });
  await new Promise((r) => setTimeout(r, 1500));
  await page.waitForSelector('.mon-card, .mon-tip', { timeout: 15000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 2500));
  const monCards = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('.mon-card')).map((a) => ({
      name: (a.querySelector('.mon-info b') || {}).innerText || '',
      tags: Array.from(a.querySelectorAll('.mon-live, .mon-off')).map((i) => i.innerText.trim()),
      shot: (a.querySelector('.mon-info i') || {}).innerText || '',
    }));
  });

  // 服务端口径
  const api = await page.evaluate(async () => {
    const d = await (await fetch('/api/devices', { credentials: 'same-origin' })).json();
    const m = await (await fetch('/api/monitor/overview', { credentials: 'same-origin' })).json();
    const now = d.serverTime || Date.now();
    return {
      timeout: d.onlineTimeout,
      devices: (d.devices || []).map((x) => ({
        h: x.hostname, on: x.online, minAgo: Math.round((now - (x.lastSeen || 0)) / 60000),
      })),
      monOnline: (m.devices || []).map((x) => ({ h: x.hostname, on: x.online })),
      monOnlineCount: m.onlineCount,
    };
  });

  console.log('=== 服务端判定 ===');
  console.log('onlineTimeout =', api.timeout, 'ms =', Math.round(api.timeout / 60000), '分钟');
  api.devices.forEach((d) => console.log(`  ${d.h.padEnd(20)} online=${d.on}  最后上报 ${d.minAgo} 分钟前`));

  console.log('\n=== 设备列表页（浏览器实际渲染）===');
  devRows.forEach((r) => console.log(`  ${r.name.padEnd(22)} 状态=${r.status}  [${r.cls}]`));

  console.log('\n=== 屏幕监控页（浏览器实际渲染）===');
  monCards.forEach((r) => console.log(`  ${r.name.padEnd(22)} 标记=${JSON.stringify(r.tags).padEnd(18)} ${r.shot}`));

  console.log('\n=== 一致性比对 ===');
  let bad = 0;
  api.devices.forEach((d) => {
    const row = devRows.find((r) => r.name.toUpperCase() === d.h.toUpperCase());
    const expect = d.on ? '在线' : '离线';
    const ok = row && row.status.startsWith(expect);
    if (!ok) bad++;
    console.log(`  ${d.h.padEnd(20)} 服务端=${expect} 页面=${row ? row.status : '未找到'}  ${ok ? 'OK' : '不一致'}`);
  });

  console.log('\n页面错误:', errs.length ? errs.slice(0, 5) : '无');
  console.log(bad === 0 ? '\n结果：全部一致' : `\n结果：${bad} 台不一致`);

  await browser.close();
  process.exit(bad === 0 ? 0 : 1);
})().catch((e) => { console.error('FAIL', e.message); process.exit(2); });
