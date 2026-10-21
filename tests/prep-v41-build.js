'use strict';
/* 构建 v41test 隔离实例（端口 8896，admin 密码 test1234）供 security-check.js 使用 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const DST = path.resolve(SRC, '..', 'v41test');
const PORT = 8896;
const TEST_PWD = 'test1234';

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.name === 'node_modules' || e.name === 'data' || e.name === 'shots') continue;
    if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}
function get(pathname) {
  return new Promise((resolve, reject) => {
    const r = http.request({ hostname: '127.0.0.1', port: PORT, path: pathname, method: 'GET' }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    r.setTimeout(2000, () => r.destroy(new Error('timeout')));
    r.on('error', reject); r.end();
  });
}
const sleep = (ms) => new Promise((s) => setTimeout(s, ms));
const log = (m) => console.log('[prep-v41] ' + m);

(async () => {
  if (fs.existsSync(DST)) fs.rmSync(DST, { recursive: true, force: true });
  fs.mkdirSync(DST, { recursive: true });
  for (const d of ['server', 'public']) copyDir(path.join(SRC, d), path.join(DST, d));
  for (const f of ['config.json', 'package.json']) fs.copyFileSync(path.join(SRC, f), path.join(DST, f));
  log('已复制实例文件');

  const child = spawn(process.execPath, [path.join(DST, 'server', 'index.js')], {
    cwd: DST, env: Object.assign({}, process.env, { PORT: String(PORT), NODE_PATH: path.join(SRC, 'node_modules') }), stdio: 'pipe', windowsHide: true,
  });
  let up = false;
  for (let i = 0; i < 60; i++) { await sleep(400); try { if (await get('/') === 200) { up = true; break; } } catch (_) {} }
  log('实例启动：' + (up ? 'OK' : '失败'));
  if (!up) { try { child.kill(); } catch (_) {} log('启动失败，退出'); process.exit(1); }
  await sleep(600);
  try { child.kill(); } catch (_) {}
  await sleep(900);

  const auxFile = path.join(DST, 'data', 'aux.json');
  const db = JSON.parse(fs.readFileSync(auxFile, 'utf8'));
  const users = db.users || [];
  const admin = users.find((u) => u.username === 'admin') || users[0];
  const salt = crypto.randomBytes(8).toString('hex');
  admin.pwd = salt + ':' + crypto.scryptSync(TEST_PWD, salt, 64).toString('hex');
  if (admin.role !== 'admin') admin.role = 'admin';
  fs.writeFileSync(auxFile, JSON.stringify(db, null, 1));
  log('admin 密码已重置为 test1234');
  process.exit(0);
})();
