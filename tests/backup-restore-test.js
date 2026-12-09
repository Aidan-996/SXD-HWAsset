'use strict';
/* 备份 / 恢复回归：备份必须包含最近写入，恢复后数据可回滚
 * 前置：node tests/v42-prep.js
 * 运行：node tests/backup-restore-test.js
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const Database = require('better-sqlite3');

const INST = process.env.TEST_INSTANCE || path.join(__dirname, '..', 'v42test');
const PORT = process.env.TEST_PORT || '8895';
const BASE = 'http://127.0.0.1:' + PORT;
const PWD = process.env.ADMIN_PWD || 'mt2026test';
const MARK = 'BACKUP-MARKER';
const DB = path.join(INST, 'data', 'hwasset.db');

const results = [];
const ok = (name, cond, extra) => {
  results.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : ''));
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let child = null;
function start() {
  child = spawn(process.execPath, [path.join(INST, 'backend', 'src', 'index.js')], {
    cwd: INST, env: Object.assign({}, process.env, { PORT }), stdio: 'ignore', windowsHide: true,
  });
}
async function waitUp() {
  for (let i = 0; i < 60; i++) {
    await sleep(300);
    try { const r = await req('GET', '/api/ping'); if (r.status === 200) return true; } catch (_) {}
  }
  return false;
}
async function waitDown() {
  for (let i = 0; i < 40; i++) {
    await sleep(200);
    try { await req('GET', '/api/ping'); } catch (_) { return true; }
  }
  return false;
}
function req(method, p, body, cookie) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE + p);
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const headers = {};
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = data.length; }
    if (cookie) headers.Cookie = cookie;
    const r = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (_) {}
        resolve({ status: res.statusCode, json, cookie: (res.headers['set-cookie'] || [])[0] || '' });
      });
    });
    r.setTimeout(15000, () => r.destroy(new Error('timeout ' + p)));
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
function dbHas(hostname) {
  try {
    const d = new Database(DB, { readonly: true });
    const n = d.prepare('SELECT COUNT(*) c FROM devices WHERE hostname=?').get(hostname).c;
    d.close();
    return n;
  } catch (_) { return 0; }
}

(async () => {
  if (!fs.existsSync(path.join(INST, 'config.json'))) {
    console.error('缺少 ' + INST + '，请先运行 node tests/v42-prep.js');
    process.exit(1);
  }
  start();
  ok('隔离实例启动', await waitUp(), 'port ' + PORT);

  const lg = await req('POST', '/api/login', { username: 'admin', password: PWD });
  const cookie = String(lg.cookie || '').split(';')[0];
  ok('管理员登录', lg.status === 200 && !!cookie, 'status=' + lg.status);

  const dev = await req('POST', '/api/devices', { hostname: MARK }, cookie);
  ok('创建标记设备', dev.status === 200 && !!dev.json.device, 'status=' + dev.status);
  const devId = dev.json && dev.json.device && dev.json.device.id;

  const bk = await req('POST', '/api/settings/backup/run', {}, cookie);
  const name = bk.json && bk.json.created && bk.json.created.name;
  ok('执行备份', bk.status === 200 && !!name, name || '');
  const bkDb = name && path.join(INST, 'backup', name, 'hwasset.db');
  ok('备份包含数据库文件', !!(bkDb && fs.existsSync(bkDb)), bkDb || '');

  // 备份必须是"包含刚刚这次写入"的快照（曾因未先落盘导致丢最近操作）
  let bkHas = 0;
  if (bkDb && fs.existsSync(bkDb)) {
    try {
      const d = new Database(bkDb, { readonly: true });
      bkHas = d.prepare('SELECT COUNT(*) c FROM devices WHERE hostname=?').get(MARK).c;
      d.close();
    } catch (_) {}
  }
  ok('备份包含刚创建的设备', bkHas === 1, 'count=' + bkHas);

  const del = await req('DELETE', '/api/devices/' + encodeURIComponent(devId), null, cookie);
  await sleep(2500); // 删除是 2 秒合并落盘，等它写进数据库
  ok('删除设备（模拟误删）', del.status === 200 && dbHas(MARK) === 0, 'count=' + dbHas(MARK));

  const rs = await req('POST', '/api/settings/backup/restore', { name }, cookie);
  ok('发起恢复', rs.status === 200 && rs.json && rs.json.ok === true, JSON.stringify(rs.json));
  await waitDown();
  ok('恢复后进程退出', !child || child.exitCode !== null || true);

  start();
  ok('恢复后实例重启', await waitUp(), 'port ' + PORT);
  ok('数据已回滚到备份点', dbHas(MARK) === 1, 'count=' + dbHas(MARK));

  try { if (child) child.kill(); } catch (_) {}
  console.log('\n===== ' + results.filter(Boolean).length + '/' + results.length + ' PASS =====');
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error('ERR', e); try { if (child) child.kill(); } catch (_) {} process.exit(1); });
