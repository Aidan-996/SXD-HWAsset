'use strict';
/* 启动 v41test 实例 → mock 一次采集端上报 → 跑 security-check */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');

// 隔离实例在仓库根目录（prep-v41-build.js 生成），不是上一级
const DST = path.join(__dirname, '..', 'v41test');
const TOKEN = JSON.parse(fs.readFileSync(path.join(DST, 'config.json'), 'utf8')).agentToken;

function post(p, body, token) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const headers = { 'Content-Type': 'application/json', 'Content-Length': data.length };
    if (token) headers['X-Agent-Token'] = token;
    const r = http.request({ hostname: '127.0.0.1', port: 8896, path: p, method: 'POST', headers }, (res) => {
      const c = []; res.on('data', (x) => c.push(x));
      res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(c) }));
    });
    r.on('error', reject); r.write(data); r.end();
  });
}
const get = (p) => new Promise((resolve, reject) => {
  http.get({ hostname: '127.0.0.1', port: 8896, path: p }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
});
const sleep = (ms) => new Promise((s) => setTimeout(s, ms));

(async () => {
  const child = spawn(process.execPath, [path.join(DST, 'backend', 'src', 'index.js')], {
    cwd: DST, env: Object.assign({}, process.env, { PORT: '8896', NODE_PATH: path.join(__dirname, '..', 'node_modules') }), stdio: 'ignore', windowsHide: true,
  });
  let up = false;
  for (let i = 0; i < 50; i++) { await sleep(400); try { if (await get('/') === 200) { up = true; break; } } catch (_) {} }
  if (!up) { console.error('实例未启动'); process.exit(1); }
  console.log('[run] 实例已启动');

  const r = await post('/api/report', {
    id: 'secdev0001', hostname: 'SEC-TEST-PC', ip: '10.0.0.9', mac: 'AA-BB-CC-DD-EE-01',
    user: '测试', department: 'IT部', os: 'Windows 10', agentVersion: '5.0.0',
    hardware: { cpu: { name: 'Test CPU' }, memory: [{ capacity: 8589934592, speed: 3200, manufacturer: 'Test', typeDetail: 'DDR4' }], disks: [], net: [] },
    metrics: { cpu: 10, memTotal: 8589934592, memUsed: 4294967296, memUsedPct: 50, uptime: 1000 },
  }, TOKEN);
  console.log('[run] mock 上报: ' + r.status);
  if (r.status !== 200) { console.error(r.buf.toString()); try { child.kill(); } catch (_) {} process.exit(1); }

  const t = spawn(process.execPath, [path.join(__dirname, 'security-check.js')], { stdio: 'inherit', windowsHide: true });
  t.on('exit', (code) => { try { child.kill(); } catch (_) {} process.exit(code || 0); });
})();
