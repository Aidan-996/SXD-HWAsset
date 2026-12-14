'use strict';
/** 会话与权限中间件：Cookie 会话、角色/权限点校验、审计、登录限流 */
const { PERMS, ROLES, ROLE_PERMS, permsOf, hasPerm, verifyPassword } = require('../auxdata');

module.exports = function createAuth(deps) {
  const { aux, config, TRUST_PROXY } = deps;

/* ---------------------------- 会话与权限 ---------------------------- */
const SESSION_TTL = 1000 * 60 * 60 * 24 * 7;

function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i <= 0) return;
    const raw = p.slice(i + 1).trim();
    let v = raw;
    // 畸形的百分号转义（例如被中间设备改写过的 Cookie）不能让整个请求 500
    try { v = decodeURIComponent(raw); } catch (_) { v = raw; }
    out[p.slice(0, i).trim()] = v;
  });
  return out;
}

function sidOf(req) {
  return parseCookies(req.headers.cookie).hwa_sid || '';
}

function sessionOf(req) {
  return aux.getSession(sidOf(req));
}

function userOf(req) {
  const s = sessionOf(req);
  if (!s) return null;
  const u = aux.userById(s.userId);
  if (!u || u.enabled === false) return null;
  u._sid = sidOf(req);
  return u;
}

function publicUser(u) {
  if (!u) return null;
  const perms = permsOf(u);
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    role: u.role,
    roleName: (ROLES[u.role] || {}).name || u.role,
    department: u.department || '',
    enabled: u.enabled !== false,
    perms,
    grants: u.role === 'admin' ? [] : (Array.isArray(u.grants) ? u.grants.filter((k) => PERMS.some((p) => p.key === k)) : []),
    rolePerms: ROLE_PERMS[u.role] || [],
    hasSignature: !!u.signature,
    signatureUrl: u.signature ? '/api/signs/' + u.signature : '',
    createdAt: u.createdAt || 0,
    lastLoginAt: u.lastLoginAt || 0,
  };
}

function clientIp(req) {
  // 只有在明确部署在反向代理（Nginx / Caddy）后面时才采信 X-Forwarded-For，
  // 否则任何人都能伪造该头来绕过登录失败限流与审计日志。
  if (TRUST_PROXY) {
    const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xf) return xf;
  }
  return req.socket.remoteAddress || '';
}

function requireAuth(req, res, next) {
  const u = userOf(req);
  if (u) { req.user = u; return next(); }
  return res.status(401).json({ ok: false, error: '未登录或会话已过期' });
}

function requireRole(...roles) {
  return (req, res, next) => {
    const u = req.user || userOf(req);
    if (!u) return res.status(401).json({ ok: false, error: '未登录或会话已过期' });
    req.user = u;
    if (!roles.includes(u.role)) return res.status(403).json({ ok: false, error: '权限不足，请联系系统管理员' });
    next();
  };
}

/** 细粒度权限校验：拥有其中任意一个权限点即通过 */
function requirePerm(...keys) {
  return (req, res, next) => {
    const u = req.user || userOf(req);
    if (!u) return res.status(401).json({ ok: false, error: '未登录或会话已过期' });
    req.user = u;
    if (keys.some((k) => hasPerm(u, k))) return next();
    const need = keys.map((k) => ((PERMS.find((p) => p.key === k) || {}).name || k)).join(' / ');
    return res.status(403).json({ ok: false, error: '权限不足：需要「' + need + '」权限，请联系系统管理员授权' });
  };
}

/** 旧接口兼容：任意写权限即可 */
const requireWrite = requirePerm(
  'device.create', 'device.edit', 'device.delete', 'device.transfer', 'device.qr', 'device.import',
  'form.create', 'form.sign', 'form.return', 'form.void', 'form.delete',
  'printer.manage', 'settings.edit', 'user.manage'
);

/** 写操作留痕：谁在什么时间、从哪个 IP 做了什么 */
function audit(req, action, target, detail) {
  try {
    const u = req.user || {};
    aux.addLog({
      userId: u.id, username: u.username, name: u.name, role: u.role,
      action,
      targetType: (target && target.type) || '',
      targetId: (target && target.id) || '',
      targetName: (target && target.name) || '',
      detail: typeof detail === 'string' ? detail : JSON.stringify(detail || ''),
      ip: clientIp(req),
      ua: req.headers['user-agent'] || '',
    });
  } catch (e) {
    console.error('[audit] 写入日志失败:', e.message);
  }
}

// 登录失败限流：同一 IP 连续 6 次失败锁 5 分钟
const loginFails = new Map();
const LOGIN_MAX_FAIL = 6;
const LOGIN_LOCK_MS = 5 * 60 * 1000;

function loginLocked(ip) {
  const r = loginFails.get(ip);
  if (!r) return 0;
  if (r.until && r.until > Date.now()) return r.until - Date.now();
  // 锁定期已过：计数归零重新开始，否则之后再错一次会立刻又锁 5 分钟（旧计数一直留在记录里）
  if (r.until) { r.count = 0; r.until = 0; }
  return 0;
}

/* 定期清掉过期记录，避免服务长期运行后 loginFails 只增不减 */
setInterval(() => {
  const now = Date.now();
  for (const [ip, r] of loginFails) {
    if (!r || (!r.until && !r.count) || (r.until && r.until < now)) loginFails.delete(ip);
  }
}, 10 * 60 * 1000).unref?.();


  return {
    SESSION_TTL, parseCookies, sidOf, sessionOf, userOf, publicUser, clientIp,
    requireAuth, requireRole, requirePerm, requireWrite, audit, loginFails, loginLocked,
    LOGIN_MAX_FAIL, LOGIN_LOCK_MS,
  };
};
