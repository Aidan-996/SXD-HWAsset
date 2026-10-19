'use strict';
/* 生产实例（8899）只读冒烟：登录 → 维修保养页截图，不写入任何数据 */
const puppeteer = require('puppeteer-core');
const path = require('path');

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = 'http://127.0.0.1:8899';
const USER = process.env.PRD_USER || 'admin';
const PWD = process.env.PRD_PWD || '';
const SHOTS = path.join(__dirname, 'shots');

(async () => {
  if (!PWD) { console.error('需要 PRD_PWD 环境变量'); process.exit(2); }
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'networkidle2' });
  await sleep(600);
  await p.type('#loginUser', USER);
  await p.type('#loginPwd', PWD);
  await p.evaluate(() => document.querySelector('#loginForm').requestSubmit());
  await sleep(2500);
  const sideNav = await p.evaluate(() => {
    const a = document.querySelector('.nav a[data-nav="maintain"]');
    return a ? { found: true, hidden: a.classList.contains('hidden'), text: a.innerText.replace(/\s+/g, '') } : { found: false };
  });
  console.log('侧栏维修保养入口:', JSON.stringify(sideNav));
  await p.goto(BASE + '/#/maintain', { waitUntil: 'networkidle2' });
  await sleep(1800);
  const info = await p.evaluate(() => ({
    title: (document.querySelector('#pageTitle') || {}).textContent || '',
    hero: !!document.querySelector('.mt-hero'),
    rows: document.querySelectorAll('#mtList .mt-row').length,
    empty: (document.querySelector('#mtList') || {}).textContent || '',
    devOpts: document.querySelectorAll('#mtDevice option').length,
  }));
  console.log('页面信息:', JSON.stringify(info).slice(0, 300));
  await p.screenshot({ path: path.join(SHOTS, 'v42-prd-maintain.png') });
  console.log('pageerror:', errs.length ? errs.join(' | ') : '无');
  await b.close();
  function sleep(ms) { return new Promise((s) => setTimeout(s, ms)); }
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
