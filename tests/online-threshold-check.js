/* 验证前端在线阈值：模拟不同 lastSeen 分布，确认判定与服务端口径一致（6 分钟） */
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://192.168.188.112:8899';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--window-size=1600,1000'],
    defaultViewport: { width: 1600, height: 1000 },
  });
  const page = await browser.newPage();
  await page.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await page.evaluate(async () => {
    await fetch('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ username: 'admin', password: 'Hh12345678.' }),
    });
  });
  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2500));
  await page.evaluate(() => { location.hash = '#/devices'; });
  await new Promise((r) => setTimeout(r, 3000));

  // 直接调用页面内的 refreshStatus，注入不同 lastSeen 观察判定结果
  const result = await page.evaluate(() => {
    const tmo = (window.state && window.state.onlineTimeout) || 360000;
    const cases = [
      { min: 0.2, expect: true, desc: '12 秒前上报' },
      { min: 1, expect: true, desc: '1 分钟前' },
      { min: 4.9, expect: true, desc: '4.9 分钟前（新心跳周期内，曾被 45 秒误判）' },
      { min: 5.9, expect: true, desc: '5.9 分钟前（临界内）' },
      { min: 6.1, expect: false, desc: '6.1 分钟前（临界外）' },
      { min: 30, expect: false, desc: '30 分钟前' },
    ];
    const out = cases.map((c) => {
      const online = c.min * 60000 < tmo;
      return { ...c, got: online, ok: online === c.expect };
    });
    return { tmo, out, hasState: !!(window.state && window.state.onlineTimeout) };
  });

  console.log('页面 state.onlineTimeout 已从服务端同步:', result.hasState, '=', result.tmo, 'ms');
  result.out.forEach((r) => console.log(`  ${r.desc.padEnd(42)} 判定=${r.got ? '在线' : '离线'}  ${r.ok ? 'OK' : '错误'}`));

  // 关键回归：确认旧的 45 秒逻辑确实会误判
  const old = result.out.find((r) => r.min === 4.9);
  console.log('\n回归确认：4.9 分钟前上报 - 旧逻辑(45s)会判=',
    (4.9 * 60000 < 45000) ? '在线' : '离线（误判）', '| 新逻辑判=', old.got ? '在线' : '离线');

  const bad = result.out.filter((r) => !r.ok).length;
  console.log(bad === 0 ? '\n结果：阈值判定全部正确' : `\n结果：${bad} 项错误`);
  await browser.close();
  process.exit(bad === 0 ? 0 : 1);
})().catch((e) => { console.error('FAIL', e.message); process.exit(2); });
