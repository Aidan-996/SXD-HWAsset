/* 温度监控页面 / 详情页温度区块 / 设置页温度阈值 浏览器实测 */
const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--no-sandbox', '--lang=zh-CN'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

  await page.goto('http://192.168.188.112:8899/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => {
    document.querySelector('#loginUser, #login-user, input[type=text]').value = 'admin';
    const p = document.querySelector('input[type=password]');
    p.value = 'admin123'; p.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('button[type=submit], .login-btn, #loginBtn');
  await sleep(1800);

  // 侧栏入口
  const nav = await page.evaluate(() => {
    const a = document.querySelector('.nav a[data-nav="thermal"]');
    return a ? a.textContent.trim() : null;
  });
  console.log('侧栏温度入口:', JSON.stringify(nav));

  // 温度监控页
  await page.goto('http://192.168.188.112:8899/#/thermal', { waitUntil: 'networkidle2' });
  await sleep(1800);
  const th = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#thRows tr[data-id]'));
    return {
      count: rows.length,
      first: rows[0] ? Array.from(rows[0].querySelectorAll('td')).map((td) => td.textContent.trim().replace(/\s+/g, ' ')) : [],
      sum: (document.querySelector('#thSum') || {}).textContent,
      legend: (document.querySelector('#thLegend') || {}).textContent.trim().slice(0, 120),
    };
  });
  console.log('温度页:', JSON.stringify(th, null, 1));
  await page.screenshot({ path: 'shots/thermal-page.png' });

  // 只看超限
  await page.click('#thOnly');
  await sleep(500);
  console.log('只看超限行数:', await page.$$eval('#thRows tr[data-id]', (t) => t.length));
  await page.screenshot({ path: 'shots/thermal-only-over.png' });

  // 详情页温度区块
  const devId = await page.evaluate(() => document.querySelector('#thRows tr[data-id]').getAttribute('data-id'));
  await page.goto('http://192.168.188.112:8899/#/devices/' + devId, { waitUntil: 'networkidle2' });
  await sleep(2000);
  const detail = await page.evaluate(() => {
    const blk = document.querySelector('.temp-block');
    if (!blk) return { has: false };
    return {
      has: true,
      head: blk.querySelector('.temp-head').textContent.trim().replace(/\s+/g, ' '),
      cards: Array.from(blk.querySelectorAll('.temp-card')).map((c) => c.textContent.trim().replace(/\s+/g, ' ')),
      lines: Array.from(blk.querySelectorAll('.temp-line')).map((l) => l.textContent.trim().replace(/\s+/g, ' ')),
      notes: Array.from(blk.querySelectorAll('.temp-note')).map((l) => l.textContent.trim().replace(/\s+/g, ' ')),
    };
  });
  console.log('详情温度区块:', JSON.stringify(detail, null, 1));
  await page.evaluate(() => { const b = document.querySelector('.temp-block'); if (b) b.scrollIntoView({ block: 'center' }); });
  await sleep(400);
  await page.screenshot({ path: 'shots/detail-thermal.png' });

  // 设置页温度阈值卡片
  await page.goto('http://192.168.188.112:8899/#/settings', { waitUntil: 'networkidle2' });
  await sleep(1800);
  const setting = await page.evaluate(() => {
    const el = document.querySelector('#th-cpu');
    if (!el) return { has: false };
    const card = el.closest('.setting-block');
    return {
      has: true,
      title: card.querySelector('h3').textContent.trim(),
      values: {
        cpu: document.querySelector('#th-cpu').value,
        gpu: document.querySelector('#th-gpu').value,
        mem: document.querySelector('#th-mem').value,
        disk: document.querySelector('#th-disk').value,
        board: document.querySelector('#th-board').value,
        cool: document.querySelector('#th-cool').value,
      },
    };
  });
  console.log('设置卡片:', JSON.stringify(setting));
  await page.evaluate(() => { const b = document.querySelector('#th-cpu'); if (b) b.closest('.setting-block').scrollIntoView({ block: 'center' }); });
  await sleep(300);
  await page.screenshot({ path: 'shots/settings-thermal.png' });

  // 列表温度徽标
  await page.goto('http://192.168.188.112:8899/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1800);
  const badges = await page.evaluate(() => {
    const tds = Array.from(document.querySelectorAll('#deviceRows tr[data-id] td'));
    const hot = tds.filter((td) => /℃/.test(td.textContent) && td.querySelector('.badge.danger'));
    return hot.map((td) => td.textContent.trim().replace(/\s+/g, ' '));
  });
  console.log('列表高温徽标:', JSON.stringify(badges));
  await page.screenshot({ path: 'shots/list-thermal-badge.png' });

  console.log('页面错误:', errs.length ? errs.slice(0, 3) : '无');
  await browser.close();
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
