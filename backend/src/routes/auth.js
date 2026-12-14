'use strict';
/** 认证/个人中心/扫码令牌相关接口 */
const fs = require('fs');
const { PERMS, ROLES, ROLE_PERMS, verifyPassword } = require('../auxdata');
const ROUTE_PERMS = require('../lib/route-perms');

module.exports = function mount(ctx) {
  const { app, config, aux, VERSION, audit, clientIp, publicUser, userOf, sidOf,
    requireAuth, loginFails, loginLocked, LOGIN_MAX_FAIL, LOGIN_LOCK_MS, SESSION_TTL } = ctx;

app.get('/api/ping', (req, res) => res.json({
  ok: true,
  name: config.title,
  time: Date.now(),
  version: VERSION,
  multiUser: true,
  phone: config.phone || '',
}));

/* 登录（多用户：用户名 + 密码，多设备可同时在线） */
app.post('/api/login', (req, res) => {
  const b = req.body || {};
  const ip = clientIp(req);
  const wait = loginLocked(ip);
  if (wait > 0) {
    return res.status(429).json({ ok: false, error: '登录失败次数过多，请 ' + Math.ceil(wait / 60000) + ' 分钟后再试' });
  }

  const username = String(b.username || 'admin').trim();
  const password = String(b.password || '');
  const u = aux.userByName(username);

  if (!u || !verifyPassword(password, u.pwd)) {
    const rec = loginFails.get(ip) || { count: 0, until: 0 };
    rec.count += 1;
    if (rec.count >= LOGIN_MAX_FAIL) rec.until = Date.now() + LOGIN_LOCK_MS;
    loginFails.set(ip, rec);
    aux.addLog({
      username, name: (u && u.name) || '', role: (u && u.role) || '',
      action: 'login_fail', targetType: 'user', targetName: username,
      detail: '密码错误' + (rec.count >= LOGIN_MAX_FAIL ? '（已锁定 5 分钟）' : ''),
      ip, ua: req.headers['user-agent'] || '',
    });
    return res.status(401).json({ ok: false, error: '用户名或密码错误' });
  }

  if (u.enabled === false) {
    return res.status(403).json({ ok: false, error: '该账号已被停用，请联系系统管理员' });
  }

  loginFails.delete(ip);
  const sid = aux.createSession(u.id, { ip, ua: req.headers['user-agent'] || '' }, SESSION_TTL);
  u.lastLoginAt = Date.now();
  aux.save();
  // https（含反向代理终结 TLS）时给会话 Cookie 加 Secure，避免明文回传
  const isHttps = req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
  res.setHeader('Set-Cookie',
    `hwa_sid=${sid}; Path=/; HttpOnly; SameSite=Lax;${isHttps ? ' Secure;' : ''} Max-Age=${SESSION_TTL / 1000}`);
  aux.addLog({
    userId: u.id, username: u.username, name: u.name, role: u.role,
    action: 'login', targetType: 'user', targetId: u.id, targetName: u.username,
    detail: '登录成功', ip, ua: req.headers['user-agent'] || '',
  });
  res.json({ ok: true, user: publicUser(u), routePerms: ROUTE_PERMS, token: u.role === 'admin' ? config.agentToken : undefined });
});

app.post('/api/logout', (req, res) => {
  const u = userOf(req);
  const sid = sidOf(req);
  if (u) {
    audit(req, 'logout', { type: 'user', id: u.id, name: u.username }, '主动退出登录');
  }
  if (sid) aux.destroySession(sid);
  res.setHeader('Set-Cookie', 'hwa_sid=; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/session', (req, res) => {
  const u = userOf(req);
  res.json({
    ok: !!u,
    authRequired: true,
    user: publicUser(u),
    roles: Object.values(ROLES).map((r) => ({ key: r.key, name: r.name, desc: r.desc })),
    perms: PERMS,
    rolePerms: ROLE_PERMS,
    routePerms: ROUTE_PERMS,
    version: VERSION,
  });
});

/* 修改自己的密码 */
app.post('/api/me/password', requireAuth, (req, res) => {
  const b = req.body || {};
  const u = req.user;
  if (!verifyPassword(String(b.oldPassword || ''), u.pwd)) {
    return res.status(400).json({ ok: false, error: '原密码不正确' });
  }
  if (String(b.newPassword || '').length < 6) {
    return res.status(400).json({ ok: false, error: '新密码至少 6 位' });
  }
  aux.updateUser(u.id, { password: String(b.newPassword) });
  audit(req, 'password_change', { type: 'user', id: u.id, name: u.username }, '修改本人密码');
  res.json({ ok: true });
});

/* 个人常用签名档 */
app.post('/api/me/signature', requireAuth, (req, res) => {
  const dataUrl = (req.body || {}).dataUrl;
  try {
    const file = aux.saveSignature('user-' + req.user.id, dataUrl);
    aux.updateUser(req.user.id, {});
    const u = aux.userById(req.user.id);
    u.signature = file;
    aux.save();
    audit(req, 'user_update', { type: 'user', id: u.id, name: u.username }, '更新个人签名档');
    res.json({ ok: true, signatureUrl: '/api/signs/' + file });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

/* 签名单据图片（登录后可访问） */
app.get('/api/signs/:file', requireAuth, (req, res) => {
  const p = aux.signaturePath(req.params.file);
  if (!p) return res.status(404).end();
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'private, max-age=600');
  fs.createReadStream(p).pipe(res);
});


};
