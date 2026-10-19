'use strict';
/* 准备 v4.2 隔离测试实例：hwasset/v42test（node_modules 由上级目录解析）
 * 1) 复制 server / public / config.json / package.json
 * 2) 首次启动 → 生成 data/aux.json
 * 3) 停止 → 把 admin 密码重置为测试专用口令
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const http = require('http');

const SRC = path.resolve(__dirname, '..');
const DST = path.join(SRC, 'v42test');
const PORT = 8897;
const TEST_PWD = 'mt2026test';

function log(m) { console.log('[prep] ' + m); }

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

function get(pathname) {
  return new Promise((resolve, reject) => {
    const r = http.request({ hostname: '127.0.0.1', port: PORT, path: pathname, method: 'GET' }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    r.setTimeout(2000, () => { r.destroy(new Error('timeout')); });
    r.on('error', reject);
    r.end();
  });
}

const sleep = (ms) => new Promise((s) => setTimeout(s, ms));

(async () => {
  if (fs.existsSync(DST)) fs.rmSync(DST, { recursive: true, force: true });
  fs.mkdirSync(DST, { recursive: true });
  for (const d of ['server', 'public']) copyDir(path.join(SRC, d), path.join(DST, d));
  for (const f of ['config.json', 'package.json']) fs.copyFileSync(path.join(SRC, f), path.join(DST, f));
  log('已复制实例文件到 ' + DST);

  const child = spawn(process.execPath, [path.join(DST, 'server', 'index.js')], {
    cwd: DST, env: Object.assign({}, process.env, { PORT: String(PORT) }), stdio: 'ignore', windowsHide: true,
  });

  let up = false;
  for (let i = 0; i < 60; i++) {
    await sleep(400);
    try { const c = await get('/'); if (c === 200) { up = true; break; } } catch (_) {}
  }
  log('实例启动：' + (up ? 'OK' : '失败'));
  await sleep(600);
  try { child.kill(); } catch (_) {}
  await sleep(900);

  const auxFile = path.join(DST, 'data', 'aux.json');
  if (!fs.existsSync(auxFile)) { console.error('未生成 data/aux.json，无法重置密码'); process.exit(1); }
  const db = JSON.parse(fs.readFileSync(auxFile, 'utf8'));
  const users = db.users || [];
  log('初始账号：' + users.map((u) => u.username + '/' + u.role).join(', '));
  const admin = users.find((u) => u.username === 'admin') || users[0];
  if (!admin) { console.error('没有可用账号'); process.exit(1); }
  const salt = crypto.randomBytes(8).toString('hex');
  admin.pwd = salt + ':' + crypto.scryptSync(TEST_PWD, salt, 64).toString('hex');
  if (admin.role !== 'admin') admin.role = 'admin';
  fs.writeFileSync(auxFile, JSON.stringify(db, null, 1));
  log('admin 密码已重置（测试专用）');
  process.exit(0);
})();
