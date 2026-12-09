'use strict';
/* 反向代理适配验证：TRUST_PROXY 开关对「真实 IP」与「Secure Cookie」的影响
 * 用法：node tests/proxy-test.js
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const INST = path.resolve(__dirname, '..', 'v42test');
const BASE = 'http://127.0.0.1:8897';
/* 测试口令直接从 prep 脚本读取，保持两边一致 */
const USER_PWD = process.env.TEST_PWD
  || (String(fs.readFileSync(path.join(__dirname, 'v42-prep.js'), 'utf8')).match(/TEST_PWD\s*=\s*'([^']+)'/) || [])[1]
  || '';
const sleep = (ms) => new Promise((s) => setTimeout(s, ms));

function req(pathname, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(BASE + pathname);
    const body = opts.body ? Buffer.from(JSON.stringify(opts.body)) : null;
    const h = Object.assign({}, opts.headers || {});
    if (body) { h['Content-Type'] = 'application/json'; h['Content-Length'] = body.length; }
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: opts.method || (body ? 'POST' : 'GET'), headers: h }, (res) => {
      const c = []; res.on('data', (x) => c.push(x));
      res.on('end', () => { let j = null; try { j = JSON.parse(Buffer.concat(c).toString()); } catch (_) {} resolve({ status: res.statusCode, headers: res.headers, json: j }); });
    });
    r.setTimeout(20000, () => r.destroy(new Error('timeout')));
    r.on('error', reject); if (body) r.write(body); r.end();
  });
}

async function boot(env) {
  const srv = spawn(process.execPath, [path.join(INST, 'backend', 'src', 'index.js')], {
    cwd: INST, env: Object.assign({}, process.env, { PORT: '8897' }, env), stdio: 'ignore', windowsHide: true,
  });
  for (let i = 0; i < 60; i++) { await sleep(300); try { if ((await req('/')).status === 200) return srv; } catch (_) {} }
  throw new Error('实例启动失败');
}

(async () => {
  if (!USER_PWD) { console.error('需要 TEST_PWD 环境变量'); process.exit(2); }
  const out = [];
  const ok = (n, c, e) => { out.push({ n, c: !!c, e: e || '' }); console.log((c ? 'PASS ' : 'FAIL ') + n + (e ? '  [' + e + ']' : '')); };

  /* --- 1. 未开代理：XFF 不可信，IP 取 socket --- */
  let srv = await boot({});
  let lg = await req('/api/login', { headers: { 'X-Forwarded-For': '203.0.113.9' }, body: { username: 'admin', password: USER_PWD } });
  ok('未开 TRUST_PROXY 时登录成功', lg.status === 200, 'status=' + lg.status);
  ok('未开 TRUST_PROXY 时 Cookie 不加 Secure', !/Secure/i.test(String(lg.headers['set-cookie'] || '')), String(lg.headers['set-cookie'] || '').slice(0, 60));
  let ck = String(lg.headers['set-cookie'] || '').split(';')[0];
  let logs = await req('/api/logs?size=10', { headers: { Cookie: ck } });
  const rows = (logs.json && logs.json.rows) || [];
  const lastLogin = rows.find((r) => r.action === 'login');
  ok('未开代理时伪造 XFF 不生效（记的是真实来源）',
    lastLogin && /127\.0\.0\.1|::1/.test(String(lastLogin.ip)), lastLogin ? 'ip=' + lastLogin.ip : 'no row');
  srv.kill();
  await sleep(800);

  /* --- 2. 开启代理：XFF 生效 + https 时 Cookie 带 Secure --- */
  srv = await boot({ TRUST_PROXY: '1' });
  lg = await req('/api/login', {
    headers: { 'X-Forwarded-For': '203.0.113.9', 'X-Forwarded-Proto': 'https' },
    body: { username: 'admin', password: USER_PWD },
  });
  ok('开启 TRUST_PROXY 后登录成功', lg.status === 200, 'status=' + lg.status);
  ok('https 终结时代理下 Cookie 带 Secure', /Secure/i.test(String(lg.headers['set-cookie'] || '')));
  ck = String(lg.headers['set-cookie'] || '').split(';')[0];
  logs = await req('/api/logs?size=10', { headers: { Cookie: ck } });
  const rows2 = (logs.json && logs.json.rows) || [];
  const last2 = rows2.find((r) => r.action === 'login');
  ok('开启代理后审计日志记录真实客户端 IP',
    last2 && last2.ip === '203.0.113.9', last2 ? 'ip=' + last2.ip : 'no row');
  srv.kill();

  const bad = out.filter((r) => !r.c);
  console.log('\n===== ' + (out.length - bad.length) + '/' + out.length + ' PASS =====');
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error('ERR', e.message); process.exit(2); });
