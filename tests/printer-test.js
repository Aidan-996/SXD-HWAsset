'use strict';
/**
 * printer-test.js —— 打印机设备 / 打印计数 / 月报 / 耗材 12 件套 全链路测试
 * 启动一个模拟柯美 C368 的 SNMP agent（UDP 9161）+ 无头 Chrome UI 验证
 */
const path = require('path');
const fs = require('fs');
const dgram = require('dgram');
const http = require('http');
const puppeteer = require('puppeteer-core');
const { tlv, INT, OCT, encOid, readTLV } = require('../server/snmp');

const BASE = 'http://127.0.0.1:8899';
const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PASS = [], FAIL = [];
const ok = (name, cond, extra) => { (cond ? PASS : FAIL).push(name); console.log((cond ? '✅' : '❌') + ' ' + name + (extra ? ' —— ' + extra : '')); };

/* ---------------- 模拟柯美 C368 SNMP agent ---------------- */
const KM_OIDS = {
  total: '1.3.6.1.4.1.18334.1.1.1.5.7.2.1.1.0',
  copyBlack: '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.1.1',
  printBlack: '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.1.2',
  copyColor: '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.2.1',
  printColor: '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.2.2',
  scans: '1.3.6.1.4.1.18334.1.1.1.5.7.2.1.5.0',
  lifeCount: '1.3.6.1.2.1.43.10.2.1.4.1.1',
};
// 计数器值（bw=复印黑100+打印黑9000=9100，color=复印彩200+打印彩3000=3200，total=12300）
let COUNTERS = { total: 12300, copyBlack: 100, printBlack: 9000, copyColor: 200, printColor: 3000, scans: 500, lifeCount: 12300 };
let communityOk = 'public';

function startMockAgent(port) {
  const sock = dgram.createSocket('udp4');
  sock.on('error', (e) => {
    if (e.code === 'EADDRINUSE') { console.log('（UDP ' + port + ' 已有模拟 agent 在运行，直接复用）'); return; }
    console.log('agent 错误:', e.message);
  });
  sock.on('message', (buf, rinfo) => {
    try {
      const top = readTLV(buf, 0);
      let p = readTLV(buf, top.start);            // version
      const comm = readTLV(buf, p.next);          // community
      const pdu = readTLV(buf, comm.next);        // GetRequest a0
      const rid = readTLV(buf, pdu.start);
      if (buf.slice(comm.start, comm.end).toString() !== communityOk) return; // 团体名错误不回
      const varbinds = OID_KEYS.map((k) => tlv(0x30, Buffer.concat([encOid(KM_OIDS[k]), tlv(0x02, uintBytes(COUNTERS[k]))])));
      const resp = tlv(0x30, Buffer.concat([
        INT(1),
        OCT('public'),
        tlv(0xa2, Buffer.concat([tlv(0x02, buf.slice(rid.start, rid.end)), INT(0), INT(0), tlv(0x30, Buffer.concat(varbinds))])),
      ]));
      sock.send(resp, rinfo.port, rinfo.address);
    } catch (_) {}
  });
  sock.bind(port, '127.0.0.1');
  return sock;
}
function uintBytes(n) {
  const b = []; let v = n;
  do { b.unshift(v & 0xff); v = Math.floor(v / 256); } while (v > 0);
  return Buffer.from(b);
}

/* ---------------- HTTP 工具 ---------------- */
function req(pathname, method, body, cookie) {
  return new Promise((resolve, reject) => {
    const r = http.request(BASE + pathname, {
      method,
      headers: Object.assign({ 'Content-Type': 'application/json' }, cookie ? { Cookie: cookie } : {}),
    }, (x) => {
      let s = '';
      x.on('data', (d) => s += d);
      x.on('end', () => resolve({ status: x.statusCode, s, headers: x.headers }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

(async () => {
  const agent = startMockAgent(9161);

  /* ---- API 层 ---- */
  const login = await req('/api/login', 'POST', JSON.stringify({ username: 'admin', password: 'admin123' }));
  const cookie = (login.headers['set-cookie'] || [''])[0].split(';')[0];
  ok('登录', login.status === 200 && cookie);

  // 新增打印机（指向模拟 agent）
  const add = await req('/api/printers', 'POST', JSON.stringify({
    name: '财务部打印机', ip: '127.0.0.1', port: 9161,
    model: '柯美 bizhub C368', department: '财务部', location: '二楼财务室',
  }), cookie);
  const pr = JSON.parse(add.s);
  ok('新增打印机', add.status === 200 && pr.ok && pr.row.id, add.s.slice(0, 120));
  const pid = pr.row.id;

  // SNMP 读取
  const poll = await req('/api/printers/' + pid + '/poll', 'POST', null, cookie);
  const pd = JSON.parse(poll.s);
  ok('SNMP 读取黑白计数', pd.ok && pd.snapshot.bw === 9100, poll.s.slice(0, 200));
  ok('SNMP 读取彩色计数', pd.ok && pd.snapshot.color === 3200, 'color=' + (pd.snapshot || {}).color);
  ok('SNMP 读取总页数', pd.ok && pd.snapshot.total === 12300, 'total=' + (pd.snapshot || {}).total);
  ok('SNMP 读取扫描数', pd.ok && pd.snapshot.scans === 500);

  // 全部读取
  const pollAll = await req('/api/printers/poll-all', 'POST', null, cookie);
  ok('批量读取', pollAll.status === 200 && JSON.parse(pollAll.s).results[0].ok);

  // 手动录入
  const man = await req('/api/printers/' + pid + '/manual', 'POST', JSON.stringify({ bw: 9500, color: 3300, total: 12800 }), cookie);
  ok('手动录入计数', man.status === 200 && JSON.parse(man.s).ok);

  // 月度统计（本月实时）
  const mo = await req('/api/printers/monthly', 'GET', null, cookie);
  const mod = JSON.parse(mo.s);
  ok('月度统计有本机行', mod.ok && mod.rows.length >= 1 && mod.rows[0].name === '财务部打印机');
  ok('月度黑白=差值400', mod.rows[0].bw === 400, 'bw=' + mod.rows[0].bw + '（手动9500-SNMP9100）');
  ok('月度彩色=差值100', mod.rows[0].color === 100, 'color=' + mod.rows[0].color);

  // 耗材 12 件套
  await req('/api/consumables/preset-c368', 'POST', null, cookie);
  const cons = JSON.parse((await req('/api/consumables', 'GET', null, cookie)).s);
  const c368 = cons.rows.filter((c) => String(c.name).includes('柯美C368'));
  ok('柯美C368耗材12件套', c368.length === 12, 'c368=' + c368.length);
  const colors = new Set(c368.map((c) => c.color));
  ok('耗材类别齐全', ['碳粉', '显影仓', '套鼓'].every((c) => c368.some((x) => x.category === c)));
  ok('耗材四色齐全', ['黑', '红', '黄', '蓝'].every((c) => colors.has(c)));
  // 重复执行跳过已有
  const preset2 = await req('/api/consumables/preset-c368', 'POST', null, cookie);
  ok('重复建档自动跳过', JSON.parse(preset2.s).created.length === 0);

  /* ---- UI 层 ---- */
  const browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: 'new', args: ['--no-sandbox', '--window-size=1440,940'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 940 });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  // 用 API 登录返回的 cookie 直接注入浏览器会话（先注入再打开页面）
  const sc = (login.headers['set-cookie'] || [''])[0].split(';')[0];
  const eq = sc.indexOf('=');
  await page.setCookie({ name: sc.slice(0, eq).trim(), value: sc.slice(eq + 1), domain: '127.0.0.1', path: '/' });
  await page.goto(BASE + '/#/consumables', { waitUntil: 'networkidle2' });
  await sleep(1800);
  const loginHidden0 = await page.evaluate(() => document.querySelector('#login').classList.contains('hidden'));
  ok('浏览器登录态有效', loginHidden0, '');

  // 侧栏名
  const navText = await page.evaluate(() => {
    const a = Array.from(document.querySelectorAll('.side-nav a, nav a, a')).find((x) => x.textContent.includes('打印机设备'));
    return a ? a.textContent.trim().replace(/\s+/g, ' ') : '';
  });
  ok('侧栏显示「打印机设备」', !!navText, navText);

  // 打印计数面板
  const printerRow = await page.evaluate(() => {
    const tb = document.querySelector('#prRows');
    return tb ? tb.textContent : '';
  });
  ok('打印计数表有打印机', printerRow.includes('财务部打印机'), printerRow.slice(0, 80));
  const counterCells = await page.evaluate(() => {
    const tr = document.querySelector('#prRows tr[data-pid]');
    return tr ? tr.textContent : '';
  });
  ok('表格显示黑白/彩色计数', counterCells.includes('9,500') && counterCells.includes('3,300'), counterCells.replace(/\s+/g, ' ').slice(0, 160));

  // KPI
  const kpi = await page.evaluate(() => ({
    bw: document.querySelector('#pk-bw') && document.querySelector('#pk-bw').textContent,
    color: document.querySelector('#pk-color') && document.querySelector('#pk-color').textContent,
  }));
  ok('KPI 本月黑白 400', kpi.bw === '400', JSON.stringify(kpi));

  // 切到耗材进销存
  await page.evaluate(() => { const b = Array.from(document.querySelectorAll('[data-ctab]')).find((x) => x.dataset.ctab === 'stock'); b && b.click(); });
  await sleep(1200);
  const consText = await page.evaluate(() => (document.querySelector('#consPanel') || {}).textContent || '');
  ok('耗材页显示柯美C368条目', consText.includes('柯美C368 碳粉-黑'), '');
  ok('耗材页显示颜色与类别', consText.includes('碳粉 · ') && consText.includes('显影仓'), '');
  await page.screenshot({ path: path.join(SHOTS, 'printer-stock.png') });

  // 切回打印计数并截图
  await page.evaluate(() => { const b = Array.from(document.querySelectorAll('[data-ctab]')).find((x) => x.dataset.ctab === 'print'); b && b.click(); });
  await sleep(1500);
  await page.screenshot({ path: path.join(SHOTS, 'printer-panel.png') });

  // 手机端
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(BASE + '/#/consumables', { waitUntil: 'networkidle2' });
  await sleep(1500);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok('手机端无横向溢出', overflow <= 2, 'overflow=' + overflow + 'px');
  await page.screenshot({ path: path.join(SHOTS, 'printer-mobile.png') });

  await browser.close();
  agent.close();

  ok('0 页面报错', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 200));
  console.log('\n========== 结果: ' + PASS.length + ' 通过 / ' + FAIL.length + ' 失败 ==========');
  process.exit(FAIL.length ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(1); });
