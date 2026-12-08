'use strict';
/* 安全回归：远程会话隔离 / 设备扫码令牌不外泄 / 日志导出 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:8896';
// 隔离实例建在本仓库根目录（prep-v41-build.js 生成），不再假设旧的 hwasset/ 嵌套目录结构
const ROOT = process.env.V41_ROOT || path.join(__dirname, '..', 'v41test');
const TOKEN = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')).agentToken;
const ADMIN_PWD = process.env.TEST_ADMIN_PWD || 'test1234';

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
        resolve({ status: res.statusCode, json, buf, cookie: (res.headers['set-cookie'] || [])[0] || '' });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

const out = [];
const ok = (n, c, e) => { out.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + n + (e ? '  [' + e + ']' : '')); };

(async () => {
  const a = await req('POST', '/api/login', { username: 'admin', password: ADMIN_PWD });
  ok('管理员登录', a.status === 200, 'status=' + a.status);
  const ac = a.cookie;

  // 建一个只有「查看远程协助」权限、没有控制权限的账号（用来验证会话隔离）
  await req('POST', '/api/users', { username: 'secreview2', password: 'rev12345', role: 'viewer', name: '测试只读', grants: ['remote.view'] }, ac);
  const v = await req('POST', '/api/login', { username: 'secreview2', password: 'rev12345' });
  ok('只读账号登录', v.status === 200, 'status=' + v.status);
  const vc = v.cookie;

  // 设备：取一个已上报过的
  const devs = await req('GET', '/api/devices', null, ac);
  const dev = (devs.json.devices || [])[0];
  ok('存在测试设备', !!dev, dev && dev.id);

  // 会话隔离
  const st = await req('POST', '/api/remote/start', { deviceId: dev.id, control: true }, ac);
  ok('管理员发起远程会话', st.status === 200, 'status=' + st.status + ' ' + (st.json && st.json.error));
  const sid = st.json && st.json.sid;
  const vs = await req('GET', '/api/remote/sessions', null, vc);
  ok('只有 remote.view 的账号看不到他人会话', vs.status === 200 && vs.json && vs.json.sessions.length === 0,
    'status=' + vs.status + ' n=' + (vs.json && vs.json.sessions && vs.json.sessions.length));
  if (sid) {
    const vf = await req('GET', '/api/remote/' + sid + '/frame', null, vc);
    ok('只读账号拿不到他人画面', vf.status === 403 || vf.status === 204, 'status=' + vf.status);
    const vd = await req('GET', '/api/remote/' + sid, null, vc);
    ok('只读账号查不到他人会话详情', vd.status === 403, 'status=' + vd.status);
  }
  const as = await req('GET', '/api/remote/sessions', null, ac);
  ok('管理员能看到自己的会话', as.json && as.json.sessions.length === 1, 'n=' + (as.json && as.json.sessions.length));
  if (sid) await req('POST', '/api/remote/' + sid + '/end', {}, ac);

  // 扫码令牌
  const vd1 = await req('GET', '/api/devices/' + dev.id, null, vc);
  ok('只读账号拿不到扫码令牌', vd1.json && vd1.json.raw && !('publicToken' in vd1.json.raw), 'has=' + (vd1.json && vd1.json.raw && 'publicToken' in vd1.json.raw));
  await req('GET', '/api/devices/' + dev.id + '/qr?size=120', null, ac);
  const ad1 = await req('GET', '/api/devices/' + dev.id, null, ac);
  ok('管理员可取扫码令牌（用于生成二维码）', ad1.json && ad1.json.raw && 'publicToken' in ad1.json.raw);

  // 无二维码权限不能调用生成接口
  const vq = await req('GET', '/api/devices/' + dev.id + '/qr', null, vc);
  ok('只读账号不能生成二维码', vq.status === 403, 'status=' + vq.status);

  // 清理账号
  if (v.json && v.json.user) await req('DELETE', '/api/users/' + v.json.user.id, null, ac);
  console.log('\n===== ' + out.filter(Boolean).length + '/' + out.length + ' PASS =====');
})().catch((e) => { console.error('ERR', e); process.exit(1); });
