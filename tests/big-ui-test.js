/* 综合验证：告警页、设置SMTP卡片、调拨按钮、回库转闲置、手机端自适应 */
const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = 'http://192.168.188.112:8899';

async function login(page) {
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.evaluate(() => {
    document.querySelector('#loginUser, #login-user, input[type=text]').value = 'admin';
    const p = document.querySelector('input[type=password]');
    p.value = 'admin123'; p.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('button[type=submit], .login-btn, #loginBtn');
  await sleep(1500);
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--no-sandbox'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await login(page);

  /* 1. 侧栏硬件告警入口 + 页面 */
  const navAlert = await page.$('a[data-nav="alerts"]');
  console.log('1. 侧栏硬件告警入口:', !!navAlert);
  await page.goto(BASE + '/#/alerts', { waitUntil: 'networkidle2' });
  await sleep(1200);
  const alertsPage = await page.evaluate(() => ({
    title: document.querySelector('#pageTitle') ? document.querySelector('#pageTitle').textContent : '',
    rows: document.querySelectorAll('#alRows tr[data-aid]').length,
    toolbar: !!document.querySelector('#alQ'),
  }));
  console.log('   告警页:', JSON.stringify(alertsPage));
  await page.screenshot({ path: 'shots/alerts-page.png' });

  /* 2. 设置页 SMTP 卡片 */
  await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle2' });
  await sleep(1200);
  const smtp = await page.evaluate(() => ({
    card: !!document.querySelector('#smtp-host'),
    fields: ['smtp-enabled', 'smtp-secure', 'smtp-host', 'smtp-port', 'smtp-user', 'smtp-pass', 'smtp-to', 'smtpSave', 'smtpTest'].filter((id) => !document.querySelector('#' + id)),
  }));
  console.log('2. SMTP 设置卡片:', JSON.stringify(smtp));
  await page.screenshot({ path: 'shots/settings-smtp.png' });

  /* 3. 资产列表调拨按钮 */
  await page.goto(BASE + '/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1500);
  const trBtn = await page.evaluate(() => {
    const tr = document.querySelector('#deviceRows tr[data-id]');
    const b = tr && tr.querySelector('[data-act="transfer"]');
    return !!b;
  });
  console.log('3. 行内调拨按钮:', trBtn);
  if (trBtn) {
    await page.click('#deviceRows tr[data-id] [data-act="transfer"]');
    await sleep(700);
    const modal = await page.evaluate(() => {
      const m = document.querySelector('#transferModal');
      return m ? (m.style.display !== 'none' && m.style.display !== '' ? m.style.display : 'visible?' + m.className) : 'none';
    });
    console.log('   调拨弹层打开:', modal);
    await page.screenshot({ path: 'shots/transfer-modal.png' });
    await page.evaluate(() => { const m = document.querySelector('#transferModal'); if (m) m.style.display = 'none'; });
  }

  /* 4. 详情页回库转闲置按钮存在（不实际点击，避免污染数据）*/
  const devId = await page.evaluate(async () => {
    const r = await fetch('/api/devices', { credentials: 'same-origin' }).then((x) => x.json());
    return r.devices[0].id;
  });
  await page.goto(BASE + '/#/devices/' + devId, { waitUntil: 'networkidle2' });
  await sleep(1500);
  const idleBtn = await page.evaluate(() => !!document.querySelector('#toIdleBtn'));
  console.log('4. 回库转闲置按钮:', idleBtn);
  await page.screenshot({ path: 'shots/detail-idle-btn.png' });

  /* 5. 手机端（375x812）*/
  await page.setViewport({ width: 375, height: 812 });
  await page.goto(BASE + '/#/more', { waitUntil: 'networkidle2' });
  await sleep(1200);
  const more = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.more-row')].map((r) => r.textContent.trim().slice(0, 12));
    return rows;
  });
  console.log('5. 手机更多页入口:', JSON.stringify(more));
  await page.screenshot({ path: 'shots/mobile-more.png' });
  await page.goto(BASE + '/#/alerts', { waitUntil: 'networkidle2' });
  await sleep(1200);
  await page.screenshot({ path: 'shots/mobile-alerts.png' });

  console.log('pageerrors:', errors.length ? errors.join(' | ') : 'none');
  await browser.close();
})().catch((e) => { console.error('TEST FAIL:', e.message); process.exit(1); });
