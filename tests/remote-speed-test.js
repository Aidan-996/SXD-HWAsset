/* 远程协助优化后的实际体验测试：统计真实到达客户端的帧数与间隔 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8899';
const HOST = process.argv[2] || 'DESKTOP-Q99SCBI';
const wait = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'], defaultViewport: { width: 1440, height: 900 } });
  const p = await b.newPage();
  const errs = [];
  const marks = [];
  p.on('pageerror', e => errs.push('PAGEERROR: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text()); });
  p.on('response', (r) => {
    if (r.url().includes('/frame') && r.status() === 200) {
      const seq = Number(r.headers()['x-frame-seq'] || 0);
      marks.push({ t: Date.now(), seq });
    }
  });
  await p.goto(BASE, { waitUntil: 'networkidle2' });
  await p.waitForSelector('#loginUser', { visible: true });
  await p.type('#loginUser', 'admin');
  await p.type('#loginPwd', 'Hh12345678.');
  await p.click('#loginForm button[type=submit]');
  await p.waitForSelector('#app:not(.hidden)', { timeout: 15000 });
  await p.goto(BASE + '/#/remote', { waitUntil: 'networkidle2' });
  await wait(1500);
  const clicked = await p.evaluate((host) => {
    const tr = [...document.querySelectorAll('#rdRows tr[data-rid]')].find(x => x.innerText.includes(host));
    if (!tr) return false;
    const btn = tr.querySelector('[data-rd="start"]');
    if (!btn) return false;
    btn.click();
    return true;
  }, HOST);
  if (!clicked) throw new Error('没找到目标机器的远程协助按钮: ' + HOST);
  await p.waitForSelector('#rdImg', { timeout: 20000 });
  await wait(2000);
  marks.length = 0;
  const t0 = Date.now();
  await wait(6000);
  const got = marks.filter(m => m.t >= t0);
  const iv = [];
  for (let i = 1; i < got.length; i++) iv.push(got[i].t - got[i - 1].t);
  const avg = iv.length ? iv.reduce((a, b) => a + b, 0) / iv.length : 0;
  const info = await p.evaluate(() => {
    const img = document.querySelector('#rdImg');
    return { nw: img.naturalWidth, nh: img.naturalHeight, fps: (document.querySelector('#rdFps') || {}).textContent, stat: (document.querySelector('#rdStat') || {}).textContent };
  });
  console.log('6 秒内到达帧:', got.length, '≈', (got.length / 6).toFixed(1), 'fps');
  console.log('平均帧间隔:', Math.round(avg), 'ms  最大:', Math.round(Math.max(...iv, 0)), 'ms');
  console.log('画面:', info.nw + 'x' + info.nh, '| 状态:', info.stat, '| UI fps:', info.fps);
  await p.screenshot({ path: path.join(__dirname, '..', 'shots', 'remote-optimized.png') });
  const end = await p.$('#rdEnd');
  if (end) await end.click();
  await wait(600);
  console.log('页面错误:', errs.length ? errs.join(' | ') : '无');
  await b.close();
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
