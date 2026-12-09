'use strict';
/* 准备 v4.2 隔离测试实例：hwasset/v42test（node_modules 由上级目录解析）
 * 1) 复制 server / public / config.json / package.json
 * 2) 首次启动 → 建 data/hwasset.db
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
  // 仓库里 config.json 是 gitignore 的；缺失时生成一份测试用最小配置，保证 prep 可重复执行
  const cfgSrc = path.join(SRC, 'config.json');
  if (!fs.existsSync(cfgSrc)) {
    fs.writeFileSync(cfgSrc, JSON.stringify({ port: 8899, password: 'admin123', title: 'IT资产管理系统' }, null, 2));
  }
  for (const d of ['backend', 'frontend']) copyDir(path.join(SRC, d), path.join(DST, d));
  for (const f of ['config.json', 'package.json']) fs.copyFileSync(path.join(SRC, f), path.join(DST, f));
  log('已复制实例文件到 ' + DST);

  const child = spawn(process.execPath, [path.join(DST, 'backend', 'src', 'index.js')], {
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

  const instDb = path.join(DST, 'data', 'hwasset.db');
  if (!fs.existsSync(instDb)) { console.error('未生成 data/hwasset.db，无法重置密码'); process.exit(1); }
  require('./lib/set-admin-pwd')(DST, TEST_PWD);
  log('初始账号：admin（密码已重置为测试专用）');
  process.exit(0);
})();
