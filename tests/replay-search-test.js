/* 验证：姓名搜索 + 回放页下载按钮 + 全屏播放控制条 */
const puppeteer = require('puppeteer-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--window-size=1440,900', '--lang=zh-CN', '--no-sandbox'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

  await page.goto('http://192.168.188.112:8899/', { waitUntil: 'networkidle2' });
  // 登录
  const needLogin = await page.$('#loginUser, #login-user, input[type=password]');
  if (needLogin) {
    await page.evaluate(() => {
      const u = document.querySelector('#loginUser, #login-user, input[type=text]');
      const p = document.querySelector('input[type=password]');
      if (u) {
        u.value = 'admin'; u.dispatchEvent(new Event('input', { bubbles: true }));
        p.value = 'admin123'; p.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    const btn = await page.$('button[type=submit], .login-btn, #loginBtn');
    if (btn) await btn.click();
    await sleep(1500);
  }

  /* 1. 姓名搜索 */
  await page.goto('http://192.168.188.112:8899/#/devices', { waitUntil: 'networkidle2' });
  await sleep(1200);
  const ph = await page.$eval('#searchInput', (el) => el.placeholder).catch(() => null);
  console.log('search placeholder:', ph);
  await page.$eval('#searchInput', (el) => {
    el.value = '刘永远';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(600);
  const rows1 = await page.$$eval('#view tbody tr', (trs) => trs.length).catch(() => -1);
  console.log('搜"刘永远"结果行数:', rows1);
  const cnt1 = await page.evaluate(() => (document.querySelector('.toolbar-count') || {}).textContent || '');
  console.log('计数:', cnt1.trim());
  await page.screenshot({ path: 'shots/search-name.png' });
  await page.$eval('#searchInput', (el) => {
    el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(500);

  /* 2. 回放页按钮 */
  const devId = await page.evaluate(async () => {
    const r = await fetch('/api/devices', { credentials: 'same-origin' }).then((x) => x.json());
    return r.devices[0].id;
  });
  await page.goto('http://192.168.188.112:8899/#/screens/' + devId, { waitUntil: 'networkidle2' });
  await sleep(2500);
  const btns = await page.$$eval('.mon-dhead .btn', (bs) => bs.map((b) => b.textContent.trim()));
  console.log('回放页按钮:', JSON.stringify(btns));
  await page.screenshot({ path: 'shots/replay-btns.png' });

  /* 3. 全屏层控制条 */
  await page.click('#monFull');
  await sleep(1200);
  const full = await page.evaluate(() => {
    const l = document.querySelector('#monFullLayer');
    if (!l) return null;
    return {
      hasCtrl: !!l.querySelector('.mon-full-ctrl'),
      play: (l.querySelector('#monFullPlay') || {}).textContent,
      sliderMax: (l.querySelector('#monFullSlider') || {}).max,
      pos: (l.querySelector('#monFullPos') || {}).textContent,
      isFs: !!document.fullscreenElement,
    };
  });
  console.log('全屏层:', JSON.stringify(full));
  // 在全屏里点播放
  await page.click('#monFullPlay');
  await sleep(1600);
  const playing = await page.evaluate(() => ({
    playBtn: (document.querySelector('#monFullPlay') || {}).textContent,
    pos: (document.querySelector('#monFullPos') || {}).textContent,
  }));
  console.log('全屏播放中:', JSON.stringify(playing));
  await page.screenshot({ path: 'shots/full-ctrl.png' });
  await page.click('#monFullPlay'); // 暂停
  await sleep(300);
  // Esc 退出
  await page.keyboard.press('Escape');
  await sleep(400);
  const closed = await page.evaluate(() => !document.querySelector('#monFullLayer'));
  console.log('Esc 退出全屏:', closed);

  /* 4. 下载本帧 / ZIP 下载（触发下载事件） */
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: 'C:/Users/Administrator/WorkBuddy/2026-10-18-16-01-34/hwasset/tests/shots' });
  await page.click('#monSaveFrame');
  await sleep(1200);
  await page.click('#monExport');
  await sleep(3500);

  console.log('pageerrors:', errors.length ? errors.join(' | ') : 'none');
  await browser.close();
})().catch((e) => { console.error('TEST FAIL:', e.message); process.exit(1); });
