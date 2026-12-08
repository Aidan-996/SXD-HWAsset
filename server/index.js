'use strict';
/**
 * 电脑硬件资产管理系统 · 服务端
 * - HTTP API：采集端上报 / Web 端查询与编辑
 * - WebSocket：实时指标推送（Web 与手机端同一套接口）
 * - 静态托管：自带管理页面，手机浏览器直接访问即可
 */
const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { WebSocketServer } = require('ws');
const { Store, ONLINE_TIMEOUT_MS } = require('./store');
const { Aux, ROLES, ACTIONS, PERMS, ROLE_PERMS, permsOf, hasPerm, verifyPassword, hashPassword } = require('./auxdata');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

/* ---------------------------- 配置 ---------------------------- */
const CONFIG_FILE = path.join(ROOT, 'config.json');
const config = { port: 8899, password: 'admin123', agentToken: '', title: '苏州首鑫达网络科技有限公司IT电脑硬件资产管理系统' };

/* 配置文件统一走这里写：临时文件 + rename 原子落盘，并保留上一份 .bak。
 * 以前是直接 writeFileSync，断电/强杀正好落在写一半时会留下半个 JSON；
 * 下次启动解析失败就静默回落到默认密码并重新生成 agentToken，导致全公司采集端 403。 */
function saveConfigFile() {
  const tmp = CONFIG_FILE + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2), 'utf8');
    try { if (fs.existsSync(CONFIG_FILE)) fs.copyFileSync(CONFIG_FILE, CONFIG_FILE + '.bak'); } catch (_) {}
    fs.renameSync(tmp, CONFIG_FILE);
    return true;
  } catch (e) {
    console.error('[config] 写入 config.json 失败：' + e.message);
    return false;
  }
}

if (fs.existsSync(CONFIG_FILE)) {
  try {
    Object.assign(config, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')));
  } catch (e) {
    console.error('[config] config.json 解析失败：' + e.message + '，尝试从 .bak 恢复');
    try { fs.copyFileSync(CONFIG_FILE, CONFIG_FILE + '.broken-' + Date.now()); } catch (_) {}
    try {
      Object.assign(config, JSON.parse(fs.readFileSync(CONFIG_FILE + '.bak', 'utf8')));
      console.error('[config] 已从 config.json.bak 恢复配置');
    } catch (_) {
      console.error('[config] .bak 也不可用，本次使用默认配置；采集端密钥会重新生成，需同步更新采集端');
    }
  }
}

/* ---------------------- 存储路径（可在设置里自定义） ----------------------
 * config.storage 里留空 = 用程序目录下的默认位置；
 * 支持绝对路径（D:\HwAsset\data）或相对程序目录的路径（storage\data）。 */
function resolveDir(value, fallback) {
  const s = String(value || '').trim();
  if (!s) return fallback;
  if (/^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('\\\\')) return path.normalize(s);
  return path.join(ROOT, s);
}
const STORAGE = config.storage || {};
const DATA_DIR = resolveDir(STORAGE.dataDir, path.join(ROOT, 'data'));
const LOGS_DIR = resolveDir(STORAGE.logsDir, path.join(ROOT, 'logs'));
const SCREENS_DIR = resolveDir(STORAGE.screensDir, path.join(DATA_DIR, 'screens'));
const ACTIVITY_DIR = resolveDir(STORAGE.activityDir, path.join(DATA_DIR, 'activity'));
const DIRS = { data: DATA_DIR, logs: LOGS_DIR, screens: SCREENS_DIR, activity: ACTIVITY_DIR };
for (const d of [DATA_DIR, LOGS_DIR, SCREENS_DIR, ACTIVITY_DIR]) {
  try { fs.mkdirSync(d, { recursive: true }); } catch (e) { console.error('无法创建目录 ' + d + '：' + e.message); }
}
let configDirty = false;
if (!config.agentToken) { config.agentToken = crypto.randomBytes(16).toString('hex'); configDirty = true; }
if (configDirty || !fs.existsSync(CONFIG_FILE)) {
  saveConfigFile();
}

const store = new Store(DATA_DIR);
const aux = new Aux(DATA_DIR);
aux.ensureBootstrap(config.password);
const VERSION = '5.0.0';

/* 反向代理（Nginx / Caddy）支持：部署在 HTTPS 反代后面时用环境变量 TRUST_PROXY=1 开启，
   开启后真实客户端 IP 从 X-Forwarded-For 读取，审计日志与登录失败限流才准确；
   未开启时一律不采信该头，避免有人伪造 IP 绕过登录限流。 */
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';

/* ------------------- 二维码 / 扫码页 / 流转记录 ------------------- */
// 取本机局域网 IPv4，用于把 localhost 形式的访问地址换成手机能连的地址
function lanAddress() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) return ni.address;
    }
  }
  return '';
}

// 二维码里要用「手机能访问到」的地址，回环地址会被替换成局域网 IP
function publicBase(req) {
  const proto = req.headers['x-forwarded-proto'] || 'http';
  let host = req.headers['x-forwarded-host'] || req.headers.host || '';
  if (!host) host = lanAddress() + ':' + config.port;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) {
    const ip = lanAddress();
    if (ip) {
      const port = host.indexOf(':') > 0 ? host.split(':')[1] : config.port;
      host = ip + ':' + port;
    }
  }
  return proto + '://' + host;
}

function ensurePublicToken(dev) {
  if (!dev.publicToken) dev.publicToken = crypto.randomBytes(8).toString('hex');
  return dev.publicToken;
}

// 使用记录：谁用过、何时转交给谁
function pushUsage(dev, entry) {
  if (!Array.isArray(dev.usageHistory)) dev.usageHistory = [];
  dev.usageHistory.push(Object.assign({ at: Date.now() }, entry));
  if (dev.usageHistory.length > 200) dev.usageHistory = dev.usageHistory.slice(-200);
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}


/* ---------------------------- 会话与权限 ---------------------------- */
const SESSION_TTL = 1000 * 60 * 60 * 24 * 7;

/* 前端路由 → 权限点的唯一映射：前端不再自己硬编码权限键，统一从 /api/session 下发。
   新增页面时只改这里（以及 auxdata.js 的 PERMS），前端无需同步改字符串。 */
const ROUTE_PERMS = {
  stockin: 'device.import',
  stocktakes: 'stocktake.manage',
  stocktake: 'stocktake.manage',
  consumables: 'printer.view',
  forms: 'form.create', form: 'form.create', formlist: 'form.create',
  logs: 'log.view',
  users: 'user.manage',
  screens: 'monitor.view', screen: 'monitor.view',
  remote: 'remote.view',
  activity: 'monitor.activity',
  alerts: 'alert.view', thermal: 'alert.view',
  settings: 'settings.edit',
  locations: 'settings.edit',
  maintain: 'repair.view',
  cards: 'device.qr',
  budgets: 'budget.edit',
};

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

/* ---------------------------- 应用 ---------------------------- */
const app = express();
app.disable('x-powered-by');
if (TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS) || 1);
app.use(express.json({ limit: '4mb' }));

/* 采集端上报 */
app.post('/api/report', (req, res) => {
  const token = req.headers['x-agent-token'] || req.query.token;
  if (!config.agentToken || token !== config.agentToken) {
    return res.status(403).json({ ok: false, error: '采集端密钥无效' });
  }
  try {
    const body = req.body || {};
    const reportId = String(body.id || '').trim();
    // 设备 ID 会直接当对象键用，必须限定字符集与长度（心跳接口本来就有同样的校验）
    if (!/^[A-Za-z0-9_\-]{1,64}$/.test(reportId)) {
      return res.status(400).json({ ok: false, error: '设备标识不合法' });
    }
    const { device, isNew } = store.upsert(body);

    // 采集端安装时录入的部门与使用人：仅在资料为空时写入，绝不覆盖管理员手工修改
    const dept = String(body.department || '').trim().slice(0, 40);
    const owner = String(body.owner || '').trim().slice(0, 40);
    const assetNo = String(body.assetNo || '').trim().slice(0, 40);
    const location = String(body.location || '').trim().slice(0, 80);
    let touched = false;
    if (dept && !String((device.asset && device.asset.department) || '').trim()) {
      device.asset.department = dept;
      touched = true;
    }
    if (owner && !String((device.asset && device.asset.owner) || '').trim()) {
      device.asset.owner = owner;
      pushUsage(device, {
        action: 'assign',
        to: owner,
        department: (device.asset && device.asset.department) || '',
        note: '采集端安装时录入',
        by: '采集端安装',
      });
      touched = true;
    }
    if (assetNo && !String((device.asset && device.asset.assetNo) || '').trim()) {
      device.asset.assetNo = assetNo;
      touched = true;
    }
    if (location && !String((device.asset && device.asset.location) || '').trim()) {
      device.asset.location = location;
      touched = true;
    }

    /* 闲置登记关联：agent.json 里填了资产编号，且台账里有同编号的手动登记电脑 → 自动合并 */
    if (assetNo) {
      const manual = Object.values(store.devices).find((d) =>
        d.manual && d.id !== device.id &&
        String((d.asset && d.asset.assetNo) || '').trim() === assetNo);
      if (manual) {
        // 把人工登记的资产信息合并到真实设备
        for (const k of ['owner', 'department', 'assetNo', 'location', 'phone', 'notes', 'type', 'price', 'purchaseDate']) {
          const v = manual.asset && manual.asset[k];
          if (v && !String((device.asset && device.asset[k]) || '').trim()) device.asset[k] = v;
        }
        if (!device.asset.status || device.asset.status === '在用') {
          // 已在用的真实设备保持"在用"，否则继承台账状态
          device.asset.status = (manual.asset && manual.asset.status) || '在用';
        }
        pushUsage(device, {
          action: 'assign',
          to: (device.asset && device.asset.owner) || '',
          department: (device.asset && device.asset.department) || '',
          note: '采集端上线，自动关联闲置台账（资产编号 ' + assetNo + '）',
          by: '系统自动',
        });
        store.remove(manual.id);
        broadcast({ type: 'removed', id: manual.id });
        addLogSys('device_link', '设备关联', device.hostname,
          '采集端上线自动关联闲置台账：' + (manual.hostname || manual.id) + ' → ' + device.hostname);
        touched = true;
      }
    }
    if (touched) store.save();

    /* 硬件变更比对（防资产流失） */
    alertMod.checkHardware(device);
    /* 温度阈值检查（CPU / 显卡 / 内存 / 硬盘 / 主板） */
    alertMod.checkThermal(device);

    const summary = summarize(device);
    broadcast({ type: 'update', device: summary });
    if (isNew) broadcast({ type: 'new-device', device: summary });
    /* 离线恢复在线提示 */
    if (!isNew && devOnline.get(device.id) === false) markOnline(device);
    res.json({ ok: true, id: device.id, online: true, serverTime: Date.now() });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

/* 采集端轻量心跳：远程协助等长时间任务期间只刷新在线状态，不做全量上报 */
app.post('/api/agent/heartbeat', (req, res) => {
  const token = req.headers['x-agent-token'] || req.query.token;
  if (!config.agentToken || token !== config.agentToken) {
    return res.status(403).json({ ok: false, error: '采集端密钥无效' });
  }
  const id = String((req.body || {}).id || req.query.id || '').slice(0, 64);
  if (!/^[A-Za-z0-9_\-]{1,64}$/.test(id)) return res.status(400).json({ ok: false, error: '缺少设备标识' });
  const dev = store.get(id);
  if (dev) {
    dev.lastSeen = Date.now();
    store.save();
    if (devOnline.get(dev.id) === false) markOnline(dev);
    else devOnline.set(dev.id, true);
  }
  res.json({ ok: true, serverTime: Date.now() });
});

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

/* 数据接口 */
app.get('/api/devices', requireAuth, (req, res) => {
  const list = Object.values(store.devices).map(summarize);
  list.sort((a, b) => (a.online === b.online ? b.lastSeen - a.lastSeen : a.online ? -1 : 1));
  res.json({ ok: true, devices: list, onlineTimeout: ONLINE_TIMEOUT_MS, serverTime: Date.now() });
});

app.get('/api/devices/:id', requireAuth, (req, res, next) => {
  // /api/devices/export 在 extras.js 里注册得比这里晚，会被 :id 抢先匹配成"设备不存在"。
  // 这里显式放行，交给后面的导出路由处理。
  if (req.params.id === 'export') return next();
  const dev = store.get(req.params.id);
  if (!dev) return res.status(404).json({ ok: false, error: '设备不存在' });
  // 扫码免登录令牌等同于该设备资料卡的查看密码，只给有二维码权限的人
  const raw = Object.assign({}, dev);
  if (!hasPerm(req.user, 'device.qr')) delete raw.publicToken;
  res.json({ ok: true, device: summarize(dev), raw, history: store.getHistory(dev.id) });
});

/* 手动录入设备（闲置 / 未开机 / 没装采集端的电脑） */
app.post('/api/devices', requirePerm('device.create'), (req, res) => {
  const b = req.body || {};
  const hostname = String(b.hostname || '').trim().slice(0, 60);
  if (!hostname) return res.status(400).json({ ok: false, error: '请填写设备名称' });

  const id = 'manual-' + crypto.randomBytes(6).toString('hex');
  const now = Date.now();
  const dev = {
    id,
    hostname,
    manual: true,
    createdAt: now,
    lastSeen: 0,
    hardware: buildManualHardware(b),
    metrics: {},
    asset: buildManualAsset(b),
    reportCount: 0,
  };
  store.devices[id] = dev;
  store.save();
  const summary = summarize(dev);
  broadcast({ type: 'update', device: summary });
  audit(req, 'device_create', { type: 'device', id, name: hostname }, '手动登记设备');
  res.json({ ok: true, device: summary });
});

/* 编辑手动录入设备的配置信息 */
app.patch('/api/devices/:id/manual', requirePerm('device.edit'), (req, res) => {
  const dev = store.get(req.params.id);
  if (!dev) return res.status(404).json({ ok: false, error: '设备不存在' });
  if (!dev.manual) return res.status(400).json({ ok: false, error: '仅手动录入的设备支持修改配置' });

  const b = req.body || {};
  const hostname = String(b.hostname || '').trim().slice(0, 60);
  if (hostname) dev.hostname = hostname;
  dev.hardware = buildManualHardware(b);
  dev.asset = Object.assign({}, dev.asset, buildManualAsset(b));
  dev.assetUpdatedAt = Date.now();
  store.save();
  const summary = summarize(dev);
  broadcast({ type: 'update', device: summary });
  audit(req, 'device_update', { type: 'device', id: dev.id, name: dev.hostname }, '修改手动登记设备的配置与资产信息');
  res.json({ ok: true, device: summary });
});

const GB = 1073741824;
function toGB(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * GB) : 0;
}
function txt(v, len) {
  return String(v == null ? '' : v).trim().slice(0, len || 120);
}
function buildManualHardware(b) {
  const memGB = Number(b.memGB) || 0;
  const diskGB = Number(b.diskGB) || 0;
  return {
    system: { manufacturer: '', model: txt(b.model, 80), serial: '', uuid: '' },
    cpu: { model: txt(b.cpu), cores: 0, threads: 0, mhz: 0, socket: '' },
    memory: { total: toGB(memGB), slots: [], type: txt(b.memType, 20), speed: 0 },
    disks: diskGB > 0 ? [{ model: '', size: toGB(diskGB), serial: '', interface: '', media: txt(b.diskType, 20) }] : [],
    volumes: [],
    gpu: [],
    motherboard: {},
    bios: {},
    network: [],
    monitors: [],
  };
}
function buildManualAsset(b) {
  return {
    owner: txt(b.owner, 40),
    department: txt(b.department, 40),
    assetNo: txt(b.assetNo, 40),
    status: txt(b.status, 20) || '闲置',
    location: txt(b.location, 80),
    phone: txt(b.phone, 30),
    type: txt(b.type, 20),
    notes: txt(b.notes, 500),
  };
}

app.patch('/api/devices/:id', requirePerm('device.edit'), (req, res) => {
  const allow = ['owner', 'department', 'location', 'assetNo', 'phone', 'notes', 'status', 'type', 'price', 'purchaseDate'];
  // 每个字段按实际用途限长，避免超长内容写进数据文件（也避免与选项字典对不上）
  const LIMITS = { owner: 40, department: 40, location: 80, assetNo: 40, phone: 30, notes: 500, status: 20, type: 20, price: 20, purchaseDate: 20 };
  const patch = {};
  for (const k of allow) if (k in (req.body || {})) patch[k] = String(req.body[k] ?? '').trim().slice(0, LIMITS[k] || 200);
  const before = store.get(req.params.id);
  const oldOwner = (before && before.asset && before.asset.owner) || '';
  const dev = store.updateAsset(req.params.id, patch);
  if (!dev) return res.status(404).json({ ok: false, error: '设备不存在' });
  // 使用人发生变化时自动写入使用记录，保证"谁用过、转交给谁"可追溯
  if ('owner' in patch && patch.owner !== oldOwner) {
    pushUsage(dev, {
      action: oldOwner ? 'transfer' : 'assign',
      from: oldOwner,
      to: patch.owner,
      department: (dev.asset && dev.asset.department) || '',
      location: (dev.asset && dev.asset.location) || '',
      by: (req.user && req.user.name) || '管理员（网页编辑）',
      note: '',
    });
    store.save();
  }
  const summary = summarize(dev);
  broadcast({ type: 'update', device: summary });
  const LABELS = { owner: '使用人', department: '部门', location: '位置', assetNo: '资产编号', phone: '电话', notes: '备注', status: '状态', type: '设备类型', price: '采购价', purchaseDate: '入账日期' };
  const changed = Object.keys(patch).filter((k) => String((before && before.asset && before.asset[k]) || '') !== String(patch[k] || ''));
  audit(req, 'device_update', { type: 'device', id: dev.id, name: dev.hostname },
    '修改 ' + (changed.map((k) => LABELS[k] || k).join('、') || '资产信息') +
    ('owner' in patch && patch.owner !== oldOwner ? '：使用人 ' + (oldOwner || '空') + ' → ' + patch.owner : ''));
  res.json({ ok: true, device: summary });
});

/* ---------------------- 二维码 / 免登录扫码页 ---------------------- */

// 返回二维码 SVG 与扫码链接（地址自动使用手机可访问的局域网 IP）
app.get('/api/devices/:id/qr', requirePerm('device.qr'), (req, res) => {
  const dev = store.get(req.params.id);
  if (!dev) return res.status(404).json({ ok: false, error: '设备不存在' });
  const token = ensurePublicToken(dev);
  store.save();
  const base = String(req.query.base || publicBase(req)).replace(/\/+$/, '');
  const url = base + '/s/' + encodeURIComponent(dev.id) + '?k=' + token;
  const size = Math.min(800, Math.max(120, parseInt(req.query.size, 10) || 240));
  QRCode.toString(url, { type: 'svg', margin: 1, width: size, errorCorrectionLevel: 'M' }, (err, svg) => {
    if (err) return res.status(500).json({ ok: false, error: '二维码生成失败' });
    res.json({ ok: true, url, svg });
  });
});

// 重置扫码链接：旧标签上的二维码立即失效
app.post('/api/devices/:id/qr/reset', requirePerm('device.qr'), (req, res) => {
  const dev = store.get(req.params.id);
  if (!dev) return res.status(404).json({ ok: false, error: '设备不存在' });
  dev.publicToken = crypto.randomBytes(8).toString('hex');
  store.save();
  audit(req, 'qr_reset', { type: 'device', id: dev.id, name: dev.hostname }, '重置二维码，旧标签作废');
  res.json({ ok: true });
});

// 转交设备：更新使用人并留下流转记录
app.post('/api/devices/:id/transfer', requirePerm('device.transfer'), (req, res) => {
  const dev = store.get(req.params.id);
  if (!dev) return res.status(404).json({ ok: false, error: '设备不存在' });
  const b = req.body || {};
  const to = String(b.to || '').trim().slice(0, 40);
  if (!to) return res.status(400).json({ ok: false, error: '请填写接收人' });
  dev.asset = dev.asset || {};
  const from = dev.asset.owner || '';
  dev.asset.owner = to;
  if (b.department) dev.asset.department = String(b.department).trim().slice(0, 40);
  if (b.location) dev.asset.location = String(b.location).trim().slice(0, 80);
  pushUsage(dev, {
    action: from ? 'transfer' : 'assign',
    from,
    to,
    department: dev.asset.department || '',
    location: dev.asset.location || '',
    by: String(b.by || '管理员').slice(0, 30),
    note: String(b.note || '').slice(0, 200),
  });
  store.save();
  const summary = summarize(dev);
  broadcast({ type: 'update', device: summary });
  audit(req, 'device_transfer', { type: 'device', id: dev.id, name: dev.hostname },
    '转交：' + (from || '空') + ' → ' + to + (b.department ? '，部门 ' + b.department : ''));
  res.json({ ok: true, device: summary });
});

function renderNotice(title, msg) {
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + esc(title) + '</title><style>body{margin:0;background:#f6f8fb;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;'
    + 'display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px}'
    + '.box{background:#fff;border-radius:16px;padding:32px 24px;max-width:360px;text-align:center;box-shadow:0 8px 30px -12px rgba(15,23,42,.18)}'
    + 'h1{font-size:17px;margin:0 0 10px;color:#0f172a}p{margin:0;font-size:13.5px;color:#64748b;line-height:1.7}</style></head>'
    + '<body><div class="box"><h1>' + esc(title) + '</h1><p>' + esc(msg) + '</p></div></body></html>';
}

// 扫码公开页：只读、免登录，展示完整资产与硬件信息、运行状态、使用记录
function renderPublicPage(dev) {
  const hw = dev.hardware || {};
  const cpu = hw.cpu || {};
  const mem = hw.memory || {};
  const sys = hw.system || {};
  const mb = hw.motherboard || {};
  const bios = hw.bios || {};
  const asset = dev.asset || {};
  const m = dev.metrics || {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  const disks = arr(hw.disks);
  const vols = arr(hw.volumes);
  const gpus = arr(hw.gpu);
  const nics = arr(hw.network);
  const mons = arr(hw.monitors);
  const slots = arr(mem.slots);
  const online = store.isOnline(dev);
  const typeText = dev.manual ? (asset.type || '手动登记') : (sys.pcTypeText || '');

  const gb = (v) => {
    const n = Number(v) || 0;
    if (!n) return '';
    return n >= 1073741824 ? Math.round(n / 1073741824) + ' GB' : Math.round(n / 1048576) + ' MB';
  };
  const rate = (v) => {
    const n = Number(v) || 0;
    return n >= 1024 ? (n / 1024).toFixed(1) + ' MB/s' : n.toFixed(1) + ' KB/s';
  };
  const upText = (s) => {
    const n = Number(s) || 0;
    if (!n) return '';
    const d = Math.floor(n / 86400);
    const h = Math.floor((n % 86400) / 3600);
    const mi = Math.floor((n % 3600) / 60);
    return (d ? d + ' 天 ' : '') + (h ? h + ' 小时 ' : '') + mi + ' 分钟';
  };
  const CHASSIS = {
    3: '台式机', 4: '低矮台式机', 5: '披萨盒式', 6: '迷你主机', 7: '立式机箱',
    8: '便携式', 9: '笔记本', 10: '笔记本', 14: '笔记本', 30: '平板', 31: '可拆卸', 32: '一体机',
    13: '一体机', 23: '机架式服务器', 28: '刀片服务器', 29: '塔式服务器', 17: '大型主机',
  };

  const kv = (k, v) => '<div class="row"><span class="k">' + esc(k) + '</span><span class="v">' + esc(String(v)) + '</span></div>';
  const rows = (pairs) => pairs
    .filter((p) => p[1] !== undefined && p[1] !== null && String(p[1]).trim() !== '' && String(p[1]).trim() !== '—')
    .map((p) => kv(p[0], p[1])).join('');
  const card = (title, body) => (body ? '<div class="card"><h2>' + esc(title) + '</h2>' + body + '</div>' : '');
  const item = (title, body) => '<div class="item"><div class="it">' + esc(title) + '</div>' + body + '</div>';
  const bar = (label, val, extra) => {
    const p = Math.max(0, Math.min(100, Number(val) || 0));
    const cls = p >= 85 ? 'hi' : p >= 60 ? 'md' : '';
    return '<div class="mrow"><span class="mk">' + esc(label) + '</span>'
      + '<span class="mb"><i class="' + cls + '" style="width:' + p.toFixed(1) + '%"></i></span>'
      + '<span class="mv">' + Math.round(p) + '%</span></div>'
      + (extra ? '<div class="mex">' + esc(extra) + '</div>' : '');
  };

  const out = [];

  /* 资产信息 */
  out.push(card('资产信息', rows([
    ['资产编号', asset.assetNo],
    ['使用部门', asset.department],
    ['存放位置', asset.location],
    ['设备类型', typeText],
    ['品牌型号', [sys.manufacturer, sys.model].filter(Boolean).join(' ')],
    ['资产状态', asset.status || '在用'],
    ['整机序列号', sys.serial],
    ['联系电话', asset.phone],
    ['备注', asset.notes],
  ])));

  /* 运行状态（仅自动采集设备） */
  if (!dev.manual && m && m.ts) {
    let body = '';
    if (typeof m.cpu === 'number') body += bar('CPU', m.cpu);
    if (typeof m.memUsedPct === 'number') body += bar('内存', m.memUsedPct, gb(m.memUsed) + ' / ' + gb(m.memTotal));
    if (typeof m.diskUsedPct === 'number') body += bar('磁盘占用', m.diskUsedPct, '取占用最高的分区');
    if (m.gpuOk) body += bar('显卡', m.gpu, m.gpuMem ? '显存占用 ' + gb(m.gpuMem) : '');
    body += rows([
      ['网络收发', ('↓ ' + rate(m.netRx) + '  ↑ ' + rate(m.netTx))],
      ['运行时长', upText(m.uptime)],
      ['进程数', m.processes ? m.processes + ' 个' : ''],
      ['最后上报', dev.lastSeen ? fmtTime(dev.lastSeen) : ''],
    ]);
    out.push(card('当前运行状态', body));
  }

  /* 处理器 */
  if (!dev.manual) {
    out.push(card('处理器 CPU', rows([
      ['型号', cpu.model],
      ['核心 / 线程', cpu.cores ? cpu.cores + ' 核 / ' + cpu.threads + ' 线程' : ''],
      ['主频', cpu.mhz ? cpu.mhz + ' MHz' : ''],
      ['插槽', cpu.socket],
    ])));
  }

  /* 内存 */
  let memBody = rows([
    ['总容量', gb(mem.total)],
    ['内存类型', mem.type],
    ['频率', mem.speed ? mem.speed + ' MHz' : ''],
    ['插槽数', slots.length ? slots.length + ' 条' : ''],
  ]);
  if (slots.length) {
    memBody += '<div class="sub">内存条明细</div>' + slots.map((s, i) => item(
      s.slot || '插槽 ' + (i + 1),
      rows([
        ['容量', gb(s.size)],
        ['类型', s.type],
        ['频率', s.speed ? s.speed + ' MHz' : ''],
        ['厂商', s.manufacturer],
        ['型号', s.partNumber],
      ])
    )).join('');
  }
  out.push(card('内存 RAM', memBody));

  /* 存储 */
  let stBody = '';
  if (disks.length) {
    stBody += '<div class="sub">物理硬盘 · ' + disks.length + ' 块</div>' + disks.map((d, i) => item(
      d.model || '磁盘 ' + (i + 1),
      rows([
        ['容量', gb(d.size)],
        ['介质类型', d.media],
        ['接口', d.interface],
        ['序列号', d.serial],
      ])
    )).join('');
  }
  if (vols.length) {
    stBody += '<div class="sub">分区使用情况</div>' + vols.map((v) => {
      const total = Number(v.total) || 0;
      const free = Number(v.free) || 0;
      const used = Math.max(0, total - free);
      const p = total ? (used / total) * 100 : 0;
      const cls = p >= 85 ? 'hi' : p >= 60 ? 'md' : '';
      return '<div class="vol"><div class="vol-top"><b>' + esc(v.drive || '') + '</b>'
        + '<span>' + esc([v.label, v.fs].filter(Boolean).join(' · ')) + '</span>'
        + '<em>' + esc(gb(used) + ' / ' + gb(total)) + '（余 ' + gb(free) + '）</em></div>'
        + '<span class="mb"><i class="' + cls + '" style="width:' + p.toFixed(1) + '%"></i></span></div>';
    }).join('');
  }
  out.push(card('存储设备', stBody));

  /* 显卡 */
  if (gpus.length) {
    out.push(card('显卡 GPU', gpus.map((g, i) => item(
      g.name || '显卡 ' + (i + 1),
      rows([
        ['显存', gb(g.vram)],
        ['驱动版本', g.driver],
        ['当前分辨率', g.resolution],
      ])
    )).join('')));
  }

  /* 主板与 BIOS */
  out.push(card('主板与 BIOS', rows([
    ['主板厂商', mb.manufacturer],
    ['主板型号', mb.product],
    ['主板版本', mb.version],
    ['主板序列号', mb.serial],
    ['BIOS 厂商', bios.vendor],
    ['BIOS 版本', bios.version],
    ['BIOS 日期', bios.date],
  ])));

  /* 网络 */
  if (nics.length) {
    out.push(card('网络适配器 · ' + nics.length + ' 个', nics.map((n, i) => item(
      n.name || '网卡 ' + (i + 1),
      rows([
        ['IP 地址', n.ip],
        ['MAC 地址', n.mac],
        ['默认网关', n.gateway],
        ['获取方式', n.dhcp === true ? 'DHCP 自动获取' : n.dhcp === false ? '手动指定' : ''],
      ])
    )).join('')));
  }

  /* 显示器 */
  if (mons.length) {
    out.push(card('显示器 · ' + mons.length + ' 台', mons.map((mo, i) => item(
      [mo.manufacturer, mo.name].filter(Boolean).join(' ') || '显示器 ' + (i + 1),
      rows([
        ['型号', mo.name],
        ['厂商', mo.manufacturer],
        ['生产年份', mo.year],
        ['序列号', mo.serial],
      ])
    )).join('')));
  }

  /* 系统信息 */
  out.push(card('系统与主机信息', rows([
    ['计算机名', dev.hostname],
    ['操作系统', dev.os],
    ['系统版本', dev.osVersion],
    ['系统架构', dev.arch],
    ['域 / 工作组', dev.domain],
    ['当前登录用户', dev.user],
    ['机型判定', sys.pcTypeText],
    ['机箱类型', sys.chassisType !== undefined && sys.chassisType !== '' ? (CHASSIS[sys.chassisType] || '类型码 ' + sys.chassisType) : ''],
    ['电池', sys.hasBattery === true ? '有（便携设备）' : sys.hasBattery === false ? '无（台式/服务器）' : ''],
    ['整机 UUID', sys.uuid],
    ['设备 ID', dev.id],
    ['采集端版本', dev.agentVersion],
  ])));

  /* 使用与流转记录 */
  const list = (dev.usageHistory || []).slice().reverse().slice(0, 40);
  const timeline = list.length ? list.map((u) => {
    const label = u.action === 'transfer' ? '转交' : u.action === 'assign' ? '分配' : u.action === 'return' ? '归还' : '记录';
    const flow = u.from
      ? esc(u.from) + ' <span class="ar">→</span> <b>' + esc(u.to || '') + '</b>'
      : '<b>' + esc(u.to || '') + '</b>';
    const extra = [u.department, u.location].filter(Boolean).join(' · ');
    return '<li><div class="t">' + esc(fmtTime(u.at)) + '</div>'
      + '<div class="b"><span class="act ' + esc(u.action || '') + '">' + label + '</span>' + flow
      + (extra ? '<i>' + esc(extra) + '</i>' : '')
      + (u.note ? '<em>' + esc(u.note) + '</em>' : '')
      + (u.by ? '<u>操作人：' + esc(u.by) + '</u>' : '')
      + '</div></li>';
  }).join('') : '<li class="none">暂无使用记录</li>';

  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
    + '<title>' + esc(dev.hostname || '设备信息') + ' · IT资产</title>'
    + '<style>'
    + '*{box-sizing:border-box}'
    + 'body{margin:0;background:#eef2f8;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#0f172a;padding:0 0 28px;-webkit-text-size-adjust:100%}'
    + '.wrap{max-width:640px;margin:0 auto}'
    + '.hero{background:linear-gradient(150deg,#1d4ed8,#2563eb 55%,#3b82f6);color:#fff;padding:22px 18px 26px;border-radius:0 0 22px 22px}'
    + '.brand{font-size:11.5px;opacity:.85;letter-spacing:.3px;line-height:1.5}'
    + '.hero h1{margin:10px 0 8px;font-size:22px;line-height:1.25;word-break:break-all}'
    + '.tags{display:flex;gap:6px;flex-wrap:wrap}'
    + '.tag{font-size:11px;padding:3px 8px;border-radius:6px;background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.22)}'
    + '.tag.on{background:rgba(34,197,94,.28);border-color:rgba(134,239,172,.5)}'
    + '.tag.off{background:rgba(15,23,42,.18)}'
    + '.card{background:#fff;margin:12px;border-radius:16px;padding:16px 16px 6px;box-shadow:0 6px 24px -16px rgba(15,23,42,.28)}'
    + '.owner{margin:-14px 12px 0;background:#fff;border-radius:16px;padding:16px;box-shadow:0 8px 28px -14px rgba(37,99,235,.5);border:1px solid #dbeafe}'
    + '.owner .lb{font-size:11.5px;color:#64748b;letter-spacing:.4px}'
    + '.owner .nm{font-size:26px;font-weight:700;margin:6px 0 4px;color:#0f172a}'
    + '.owner .sub{font-size:12.5px;color:#64748b}'
    + 'h2{font-size:13px;margin:0 0 10px;color:#334155;letter-spacing:.3px;display:flex;align-items:center;gap:6px}'
    + 'h2:before{content:"";width:3px;height:13px;border-radius:2px;background:#2563eb;display:inline-block}'
    + '.row{display:flex;gap:12px;padding:9px 0;border-bottom:1px dashed #eef2f8;font-size:13px}'
    + '.row:last-child{border-bottom:0}'
    + '.row .k{color:#7c8798;flex:0 0 82px}'
    + '.row .v{color:#1e293b;flex:1;word-break:break-all;line-height:1.55}'
    + '.sub{font-size:11.5px;color:#94a3b8;margin:0 0 8px;letter-spacing:.3px;padding-top:12px;border-top:1px solid #f1f5f9}'
    + '.sub:first-child{padding-top:2px;border-top:0}'
    + '.item{background:#f8fafc;border-radius:10px;padding:2px 10px 2px;margin-bottom:9px}'
    + '.it{font-size:12.5px;font-weight:600;color:#334155;padding:8px 0 2px;word-break:break-all;line-height:1.45}'
    + '.item .row{border-bottom:1px dashed #e8eef7;font-size:12.5px;padding:7px 0}'
    + '.item .row .k{flex:0 0 66px;font-size:12px}'
    + '.mrow{display:flex;align-items:center;gap:10px;padding:9px 0 2px}'
    + '.mk{flex:0 0 66px;font-size:12.5px;color:#7c8798}'
    + '.mb{flex:1;height:6px;background:#eef2f8;border-radius:99px;overflow:hidden;display:block}'
    + '.mb i{display:block;height:100%;background:#2563eb;border-radius:99px}'
    + '.mb i.md{background:#f59e0b}'
    + '.mb i.hi{background:#ef4444}'
    + '.mv{flex:0 0 38px;text-align:right;font-size:12.5px;color:#334155;font-variant-numeric:tabular-nums}'
    + '.mex{font-size:11px;color:#94a3b8;padding:0 0 8px 76px;margin-top:-2px}'
    + '.vol{padding:9px 0;border-bottom:1px dashed #eef2f8}'
    + '.vol:last-child{border-bottom:0}'
    + '.vol-top{display:flex;align-items:baseline;gap:8px;font-size:12.5px;margin-bottom:6px}'
    + '.vol-top b{color:#1e293b;flex:0 0 auto}'
    + '.vol-top span{color:#94a3b8;font-size:11.5px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
    + '.vol-top em{font-style:normal;color:#64748b;font-size:11px;font-variant-numeric:tabular-nums;flex:0 0 auto}'
    + 'ul.tl{list-style:none;margin:0;padding:0 0 8px}'
    + 'ul.tl li{display:flex;gap:10px;padding:9px 0;border-bottom:1px dashed #eef2f8}'
    + 'ul.tl li:last-child{border-bottom:0}'
    + 'ul.tl .t{flex:0 0 92px;font-size:11.5px;color:#94a3b8;padding-top:2px;font-variant-numeric:tabular-nums}'
    + 'ul.tl .b{flex:1;font-size:13px;line-height:1.6}'
    + 'ul.tl .act{display:inline-block;font-size:10.5px;padding:1px 6px;border-radius:4px;margin-right:7px;background:#eef2ff;color:#2563eb;vertical-align:1px}'
    + 'ul.tl .act.assign{background:#ecfdf5;color:#059669}'
    + 'ul.tl .act.return{background:#fef3c7;color:#b45309}'
    + 'ul.tl .ar{color:#94a3b8;margin:0 3px}'
    + 'ul.tl i{display:block;font-style:normal;font-size:11.5px;color:#94a3b8;margin-top:2px}'
    + 'ul.tl em{display:block;font-style:normal;font-size:12px;color:#64748b;margin-top:3px;background:#f8fafc;border-radius:6px;padding:5px 8px}'
    + 'ul.tl u{display:block;text-decoration:none;font-size:11px;color:#b6c0cd;margin-top:3px}'
    + 'ul.tl li.none{justify-content:center;color:#9aa6b6;font-size:12.5px;padding:18px 0}'
    + '.foot{text-align:center;font-size:11px;color:#94a3b8;padding:14px 16px 0;line-height:1.8}'
    + '</style></head><body><div class="wrap">'
    + '<div class="hero"><div class="brand">' + esc(config.title) + '</div>'
    + '<h1>' + esc(dev.hostname || '未命名设备') + '</h1>'
    + '<div class="tags"><span class="tag">' + esc(typeText || '设备') + '</span>'
    + '<span class="tag ' + (online ? 'on' : 'off') + '">' + (dev.manual ? '台账登记' : (online ? '在线' : '离线')) + '</span>'
    + '<span class="tag">' + esc(asset.status || '在用') + '</span>'
    + (asset.assetNo ? '<span class="tag">' + esc(asset.assetNo) + '</span>' : '') + '</div></div>'
    + '<div class="owner"><div class="lb">当前使用人</div>'
    + '<div class="nm">' + esc(asset.owner || '未分配') + '</div>'
    + '<div class="sub">' + esc([asset.department, asset.location].filter(Boolean).join(' · ') || '部门 / 位置未填写') + '</div></div>'
    + out.join('')
    + '<div class="card"><h2>使用与流转记录</h2><ul class="tl">' + timeline + '</ul></div>'
    + '<div class="foot">数据来自 ' + esc(config.title) + '<br>硬件信息更新于 ' + esc(fmtTime(dev.hardwareUpdatedAt || dev.lastSeen || dev.createdAt)) + '</div>'
    + '</div></body></html>';
}

// 扫码访问入口
app.get('/s/:id', (req, res) => {
  const dev = store.get(req.params.id);
  if (!dev) {
    return res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8')
      .send(renderNotice('设备不存在', '该二维码可能已失效，或设备已从台账中删除。'));
  }
  if (!dev.publicToken || String(req.query.k || '') !== dev.publicToken) {
    return res.status(403).setHeader('Content-Type', 'text/html; charset=utf-8')
      .send(renderNotice('链接已失效', '请扫描设备上最新的资产标签二维码。'));
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(renderPublicPage(dev));
});

app.delete('/api/devices/:id', requirePerm('device.delete'), (req, res) => {
  const dev = store.get(req.params.id);
  const ok = store.remove(req.params.id);
  if (ok) broadcast({ type: 'removed', id: req.params.id });
  if (ok) audit(req, 'device_delete', { type: 'device', id: req.params.id, name: (dev && dev.hostname) || '' }, '删除设备档案');
  res.json({ ok });
});

app.get('/api/stats', requireAuth, (req, res) => res.json({ ok: true, stats: buildStats() }));

/* ---------------- 自定义分类 / 状态 / 部门（管理员维护） ---------------- */
const DEFAULT_TYPES = ['台式机', '笔记本', '一体机', '服务器', '手动录入'];
const DEFAULT_STATUSES = ['在用', '借用中', '闲置', '备用', '维修中', '已报废'];
function deviceDepartments() {
  const set = new Set();
  for (const d of Object.values(store.devices)) {
    const v = d.asset && d.asset.department;
    if (v) set.add(String(v));
  }
  return [...set].sort();
}
function deviceLocations() {
  const set = new Set();
  for (const d of Object.values(store.devices)) {
    const v = d.asset && d.asset.location;
    if (v) set.add(String(v).trim());
  }
  return [...set].filter(Boolean).sort();
}
function mergedOptions() {
  const clean = (a) => (Array.isArray(a) ? a.map((s) => String(s).trim()).filter(Boolean) : []);
  const cTypes = clean(config.optionTypes);
  const cStatuses = clean(config.optionStatuses);
  const cDepts = clean(config.optionDepts);
  const cLocs = clean(config.optionLocations);
  const depts = deviceDepartments();
  const locs = deviceLocations();
  return {
    types: DEFAULT_TYPES.concat(cTypes),
    statuses: DEFAULT_STATUSES.concat(cStatuses),
    departments: depts.concat(cDepts.filter((x) => !depts.includes(x))),
    locations: locs.concat(cLocs.filter((x) => !locs.includes(x))),
    custom: { types: cTypes, statuses: cStatuses, departments: cDepts, locations: cLocs },
  };
}

app.get('/api/options', requireAuth, (req, res) => {
  res.json({ ok: true, options: mergedOptions() });
});

app.post('/api/options', requirePerm('settings.edit'), (req, res) => {
  const b = req.body || {};
  const kindMap = { type: 'optionTypes', status: 'optionStatuses', dept: 'optionDepts', location: 'optionLocations' };
  const key = kindMap[b.kind];
  // 位置允许更长（与设备资料的 location 字段保持一致），否则重命名 / 删除时会对不上
  const maxLen = b.kind === 'location' ? 80 : b.kind === 'dept' ? 40 : 30;
  const value = String(b.value || '').trim().slice(0, maxLen);
  if (!key) return res.status(400).json({ ok: false, error: '类型错误' });
  if (!value) return res.status(400).json({ ok: false, error: '内容不能为空' });
  if (!Array.isArray(config[key])) config[key] = [];
  const defaults = b.kind === 'type' ? DEFAULT_TYPES : b.kind === 'status' ? DEFAULT_STATUSES : [];
  if (b.action === 'remove') {
    if (b.kind === 'dept' && deviceDepartments().includes(value) && config[key].indexOf(value) < 0) {
      return res.status(400).json({ ok: false, error: '该部门来自现有设备资料，请先修改或清空设备的部门' });
    }
    if (b.kind === 'location' && deviceLocations().includes(value) && config[key].indexOf(value) < 0) {
      return res.status(400).json({ ok: false, error: '该位置已被设备使用，请先修改这些设备的位置' });
    }
    config[key] = config[key].filter((s) => s !== value);
  } else {
    if (defaults.includes(value) || config[key].includes(value)) return res.json({ ok: true, options: mergedOptions() });
    if (config[key].length >= 60) return res.status(400).json({ ok: false, error: '自定义选项最多 60 个' });
    config[key].push(value);
  }
  saveConfigFile();
  audit(req, 'settings_update', { type: 'settings', name: '选项管理' },
    (b.action === 'remove' ? '删除' : '新增') + ({ type: '分类', status: '状态', dept: '部门', location: '使用位置' }[b.kind]) + '：' + value);
  res.json({ ok: true, options: mergedOptions() });
});

/* 使用位置重命名：同步更新所有已标注该位置的设备，避免出现两个相近的位置名 */
app.post('/api/locations/rename', requirePerm('settings.edit'), (req, res) => {
  const b = req.body || {};
  const from = String(b.from || '').trim();
  const to = String(b.to || '').trim().slice(0, 30);
  if (!from || !to) return res.status(400).json({ ok: false, error: '原位置与新位置都不能为空' });
  if (from === to) return res.json({ ok: true, updated: 0, options: mergedOptions() });
  let n = 0;
  for (const d of Object.values(store.devices)) {
    if (String((d.asset && d.asset.location) || '').trim() === from) {
      d.asset.location = to;
      n++;
    }
  }
  const list = Array.isArray(config.optionLocations) ? config.optionLocations : [];
  config.optionLocations = list.map((x) => (String(x).trim() === from ? to : x)).filter((x, i, a) => a.indexOf(x) === i);
  if (!config.optionLocations.includes(to)) config.optionLocations.push(to);
  if (n) store.save();
  saveConfigFile();
  audit(req, 'settings_update', { type: 'settings', name: '使用位置' }, '重命名位置：' + from + ' → ' + to + '（' + n + ' 台设备）');
  res.json({ ok: true, updated: n, options: mergedOptions() });
});

/* 使用位置改名 / 删除后，允许把设备批量划到某个位置 */
app.post('/api/locations/assign', requirePerm('device.edit'), (req, res) => {
  const b = req.body || {};
  const ids = Array.isArray(b.ids) ? b.ids.map((x) => String(x)) : [];
  const to = String(b.location || '').trim().slice(0, 80);
  if (!ids.length) return res.status(400).json({ ok: false, error: '没有要修改的设备' });
  let n = 0;
  ids.forEach((id) => {
    const d = store.devices[id];
    if (!d) return;
    if (!d.asset) d.asset = {};
    d.asset.location = to;
    n++;
  });
  if (n) store.save();
  audit(req, 'device_update', { type: 'device', id: ids.join(','), name: n + ' 台设备' }, '设置使用位置：' + (to || '未设置'));
  broadcast({ type: 'devices' });
  res.json({ ok: true, updated: n });
});

app.get('/api/settings', requireAuth, (req, res) => {
  const isAdmin = req.user && req.user.role === 'admin';
  const smtp = config.smtp || {};
  res.json({
    ok: true,
    user: publicUser(req.user),
    settings: {
      title: config.title,
      org: config.org || '苏州首鑫达网络科技有限公司',
      phone: config.phone || '',
      cardNote: config.cardNote || '',
      agentToken: isAdmin ? config.agentToken : '',
      agentServer: config.agentServer || '',
      port: config.port,
      onlineTimeout: ONLINE_TIMEOUT_MS,
      version: VERSION,
      hasPassword: !!config.password,
      options: mergedOptions(),
      roles: Object.values(ROLES).map((r) => ({ key: r.key, name: r.name, desc: r.desc })),
      smtp: isAdmin ? {
        enabled: !!smtp.enabled, host: smtp.host || '', port: smtp.port || (smtp.secure ? 465 : 25),
        secure: !!smtp.secure, user: smtp.user || '', hasPass: !!smtp.pass,
        from: smtp.from || '', fromName: smtp.fromName || '', to: smtp.to || [],
        alertMail: smtp.alertMail !== false,
      } : null,
      thermal: alertMod.thermalCfg(),
      storage: isAdmin ? {
        config: config.storage || {},
        effective: DIRS,
      } : null,
      backup: isAdmin ? {
        enabled: (config.backup || {}).enabled !== false,
        dir: (config.backup || {}).dir || '',
        time: (config.backup || {}).time || '02:00',
        keep: Number((config.backup || {}).keep) || 14,
      } : null,
    },
  });
});

app.post('/api/settings', requirePerm('settings.edit'), (req, res) => {
  const b = req.body || {};
  const changed = [];
  if (b.title !== undefined) {
    const t = String(b.title).trim().slice(0, 60);
    if (t) { config.title = t; changed.push('系统名称'); }
  }
  if (b.org !== undefined) { config.org = String(b.org).trim().slice(0, 60); changed.push('单位名称'); }
  if (b.phone !== undefined) { config.phone = String(b.phone).trim().slice(0, 40); changed.push('报修电话'); }
  if (b.cardNote !== undefined) { config.cardNote = String(b.cardNote).trim().slice(0, 120); changed.push('资料卡备注'); }
  if (b.smtp && req.user && req.user.role === 'admin') {
    const s = b.smtp;
    const old = config.smtp || (config.smtp = {});
    if (s.enabled !== undefined) old.enabled = !!s.enabled;
    if (s.host !== undefined) old.host = String(s.host).trim().slice(0, 120);
    if (s.port !== undefined) old.port = Number(s.port) || 25;
    if (s.secure !== undefined) old.secure = !!s.secure;
    if (s.user !== undefined) old.user = String(s.user).trim().slice(0, 120);
    if (s.pass) old.pass = String(s.pass).slice(0, 120); // 留空表示不修改
    if (s.from !== undefined) old.from = String(s.from).trim().slice(0, 120);
    if (s.fromName !== undefined) old.fromName = String(s.fromName).trim().slice(0, 60);
    if (s.to !== undefined) old.to = (Array.isArray(s.to) ? s.to : String(s.to).split(/[,;，；\s]+/))
      .map((x) => String(x).trim()).filter((x) => /.+@.+\..+/.test(x)).slice(0, 10);
    if (s.alertMail !== undefined) old.alertMail = !!s.alertMail;
    changed.push('邮件推送设置');
  }
  if (b.thermal !== undefined) {
    const t = b.thermal || {};
    const old = config.thermal || (config.thermal = {});
    if (t.enabled !== undefined) old.enabled = !!t.enabled;
    if (t.mail !== undefined) old.mail = !!t.mail;
    for (const k of ['cpu', 'gpu', 'mem', 'disk', 'board', 'cooldownMin']) {
      if (t[k] !== undefined) {
        const n = Number(t[k]);
        if (Number.isFinite(n)) old[k] = n;
      }
    }
    changed.push('硬件温度告警阈值');
  }
  saveConfigFile();
  audit(req, 'settings_update', { type: 'settings', name: '系统设置' }, '更新：' + (changed.join('、') || '无变更'));
  res.json({ ok: true, title: config.title });
});

/* 兼容旧接口 */
app.post('/api/settings/title', requirePerm('settings.edit'), (req, res) => {
  const title = String((req.body || {}).title || '').trim().slice(0, 60);
  if (title) { config.title = title; saveConfigFile(); }
  audit(req, 'settings_update', { type: 'settings', name: '系统名称' }, '改为：' + title);
  res.json({ ok: true, title: config.title });});

/* ---------------------------- 扩展功能路由 ---------------------------- */
// 多用户 / 操作日志 / 扫码入库 / 领用借用单 / 扫码盘点
require('./extras')({
  app, fs, crypto, config, store, aux, ROLES, ACTIONS,
  requireAuth, requireWrite, requireRole, requirePerm, audit,
  PERMS, ROLE_PERMS, permsOf, hasPerm,
  summarize, txt, toGB, fmtTime, publicUser, broadcast, pushUsage,
});

/* 屏幕监控与行为审计（monitor.view 权限控制，默认仅管理员） */
require('./monitor')({
  app, fs, path, crypto, config, store, aux, ROLES, ACTIONS,
  requireAuth, requireWrite, requireRole, requirePerm, audit, broadcast, dirs: DIRS,
});

/* ---------------------- 邮件推送 + 硬件变更告警 ---------------------- */
const mailer = require('./mailer');
const alertMod = require('./alerts')({
  app, fs, path, crypto, config, store, aux, ROLES, ACTIONS,
  requireAuth, requireWrite, requireRole, requirePerm, audit, broadcast, mailer,
  summarize, txt, toGB, fmtTime, publicUser, dirs: DIRS,
});

/* ---------------------- 打印机设备（C368 打印计数 / 月报） ---------------------- */
require('./printers')({
  app, fs, path, crypto, config, store, aux,
  requireAuth, requirePerm, audit, broadcast, mailer, dirs: DIRS,
});

/* ---------------------- 数据备份与恢复（每日自动 + 手动 + 一键恢复） ---------------------- */
require('./backup')({
  app, config, requirePerm, audit, ROOT, dirs: DIRS, saveConfig: saveConfigFile,
});

/* ---------------------- 远程协助（实时桌面 + 远程控制） ---------------------- */
require('./remote')({
  app, config, store, requirePerm, audit, broadcast, hasPerm, ROOT, dirs: DIRS, saveConfig: saveConfigFile,
});

/* ---------------------- 维修 / 保养记录（手机端登记，时间自动取服务器当前时间） ---------------------- */
require('./maintenance')({
  app, store, requireAuth, requirePerm, audit, broadcast, dirs: DIRS,
});

/* ---------------------- 存储路径（数据 / 日志 / 截图 / 行为记录） ---------------------- */
async function copyTree(src, dst) {
  if (path.resolve(src) === path.resolve(dst)) return;
  try { await fs.promises.mkdir(dst, { recursive: true }); } catch (_) { return; }
  let list = [];
  try { list = await fs.promises.readdir(src, { withFileTypes: true }); } catch (_) { return; }
  for (const e of list) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) { await copyTree(s, d); }
    else if (e.isFile()) {
      try { await fs.promises.copyFile(s, d, fs.constants.COPYFILE_EXCL); } catch (_) {}
    }
  }
}

app.get('/api/settings/storage', requirePerm('settings.edit'), (req, res) => {
  res.json({ ok: true, config: config.storage || {}, effective: DIRS, root: ROOT });
});

app.post('/api/settings/storage', requirePerm('settings.edit'), async (req, res) => {
  const b = req.body || {};
  const pick = (v) => String(v === undefined || v === null ? '' : v).trim().slice(0, 240);
  const next = {
    dataDir: pick(b.dataDir),
    logsDir: pick(b.logsDir),
    screensDir: pick(b.screensDir),
    activityDir: pick(b.activityDir),
  };
  const effData = next.dataDir ? resolveDir(next.dataDir, path.join(ROOT, 'data')) : path.join(ROOT, 'data');
  const effLogs = next.logsDir ? resolveDir(next.logsDir, path.join(ROOT, 'logs')) : path.join(ROOT, 'logs');
  const effScreens = next.screensDir ? resolveDir(next.screensDir, path.join(effData, 'screens')) : path.join(effData, 'screens');
  const effAct = next.activityDir ? resolveDir(next.activityDir, path.join(effData, 'activity')) : path.join(effData, 'activity');

  for (const [label, p] of [['数据目录', effData], ['日志目录', effLogs], ['屏幕截图目录', effScreens], ['行为记录目录', effAct]]) {
    if (path.resolve(p) === path.resolve(ROOT)) {
      return res.status(400).json({ ok: false, error: label + '不能设为程序根目录' });
    }
    try {
      fs.mkdirSync(p, { recursive: true });
      fs.writeFileSync(path.join(p, '.wtest'), 'ok');
      fs.unlinkSync(path.join(p, '.wtest'));
    } catch (e) {
      return res.status(400).json({ ok: false, error: label + '不可写：' + e.message });
    }
  }

  if (b.migrate) {
    await copyTree(DATA_DIR, effData);
    await copyTree(LOGS_DIR, effLogs);
    await copyTree(SCREENS_DIR, effScreens);
    await copyTree(ACTIVITY_DIR, effAct);
  }

  config.storage = next;
  try { saveConfigFile(); }
  catch (e) { return res.status(500).json({ ok: false, error: '保存配置失败：' + e.message }); }
  audit(req, 'storage_update', { type: 'settings', name: '存储路径' },
    '数据=' + effData + '；日志=' + effLogs + '；截图=' + effScreens + (b.migrate ? '（已迁移）' : ''));
  res.json({ ok: true, needRestart: true, effective: { data: effData, logs: effLogs, screens: effScreens, activity: effAct } });
});

/* 重启服务（改完存储路径等配置后立即生效；由计划任务自动拉起） */
app.post('/api/restart', requirePerm('settings.edit'), (req, res) => {
  audit(req, 'service_restart', { type: 'settings', name: '服务端' }, '通过设置页重启服务');
  res.json({ ok: true, message: '服务正在重启，约 10 秒后自动恢复' });
  setTimeout(() => { try { process.exit(1); } catch (_) {} }, 800);
});

/* ---------------------- 在线 / 离线状态事件 ----------------------
 * 5 分钟心跳，超时自动判离线；恢复上报时广播"已恢复在线"。
 * 状态落库（dev.onlineState），重启服务不会重复刷屏。 */
const devOnline = new Map();
for (const d of Object.values(store.devices)) devOnline.set(d.id, store.isOnline(d));

function markOnline(dev) {
  const was = devOnline.get(dev.id);
  if (was === false) {
    devOnline.set(dev.id, true);
    broadcast({ type: 'device-online', id: dev.id, hostname: dev.hostname, at: Date.now() });
    try {
      aux.addLog({ userId: 'system', username: 'system', name: '系统', role: 'admin',
        action: 'device_online', targetType: 'device', targetId: dev.id, targetName: dev.hostname,
        detail: '设备恢复在线', ip: '' });
    } catch (_) {}
  } else {
    devOnline.set(dev.id, true);
  }
}

setInterval(() => {
  for (const d of Object.values(store.devices)) {
    const on = store.isOnline(d);
    const was = devOnline.get(d.id);
    if (was === true && !on) {
      devOnline.set(d.id, false);
      broadcast({ type: 'device-offline', id: d.id, hostname: d.hostname, at: Date.now() });
      try {
        aux.addLog({ userId: 'system', username: 'system', name: '系统', role: 'admin',
          action: 'device_offline', targetType: 'device', targetId: d.id, targetName: d.hostname,
          detail: '设备超过 5 分钟未上报，已判离线', ip: '' });
      } catch (_) {}
    } else if (was === undefined) {
      devOnline.set(d.id, on);
    }
  }
}, 30000);

/* ---------------------- 一键回库转闲置 ---------------------- */
app.post('/api/devices/:id/to-idle', requirePerm('device.edit'), (req, res) => {
  const dev = store.get(req.params.id);
  if (!dev) return res.status(404).json({ ok: false, error: '设备不存在' });
  const b = req.body || {};
  const from = (dev.asset && dev.asset.owner) || '';
  dev.asset = dev.asset || {};
  dev.asset.status = txt(b.status, 20) || '闲置';
  dev.asset.owner = '';
  dev.asset.location = txt(b.location, 80) || 'IT仓库';
  pushUsage(dev, {
    action: 'return',
    from,
    to: '',
    department: dev.asset.department || '',
    location: dev.asset.location || '',
    by: (req.user && req.user.name) || '管理员',
    note: txt(b.note, 200) || '设备回库转闲置',
  });
  store.save();
  const summary = summarize(dev);
  broadcast({ type: 'update', device: summary });
  audit(req, 'device_idle', { type: 'device', id: dev.id, name: dev.hostname },
    '回库转闲置：使用人 ' + (from || '空') + ' → 退回' + dev.asset.location);
  res.json({ ok: true, device: summary });
});

/* ---------------------- SMTP 邮件设置 ---------------------- */
app.post('/api/mail/test', requirePerm('settings.edit'), async (req, res) => {
  const b = req.body || {};
  /* 以已保存配置为底，表单值覆盖；授权码留空则沿用已保存的 */
  const saved = config.smtp || {};
  const cfg = Object.assign({}, saved, b.smtp || {});
  if (!cfg.pass) cfg.pass = saved.pass || '';
  if (!cfg.pass) {
    return res.status(400).json({ ok: false, error: '请填写 SMTP 授权码（留空时请先在设置里保存过授权码）' });
  }
  /* to 既可能是数组也可能是「a@x.com, b@y.com」这样的字符串，统一成数组 */
  const rawTo = b.to || cfg.to || [];
  const to = (Array.isArray(rawTo) ? rawTo : String(rawTo).split(/[,;、\s]+/))
    .map((x) => String(x).trim()).filter(Boolean);
  if (!cfg.host || !cfg.from || !to.length) {
    return res.status(400).json({ ok: false, error: '请先填写 SMTP 服务器、发件人和收件人' });
  }
  try {
    await mailer.sendOnce(cfg, {
      to,
      subject: '【测试邮件】' + (config.title || 'IT资产管理系统'),
      html: '<div style="font-family:Microsoft YaHei,sans-serif"><h2 style="color:#0f172a">✉️ 邮件推送配置成功</h2>'
        + '<p style="color:#475569">这是 ' + (config.title || 'IT资产管理系统') + ' 发出的测试邮件。</p>'
        + '<p style="color:#94a3b8;font-size:12px">' + new Date().toLocaleString('zh-CN') + '</p></div>',
    });
    audit(req, 'mail_test', { type: 'settings', name: '邮件推送' }, '测试邮件发送成功：' + to.join(','));
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: '发送失败：' + e.message });
  }
});

/* 打印留痕（标签 / 资料卡 / 单据，由前端批量打印时调用一次） */
app.post('/api/audit/print', requireAuth, (req, res) => {
  const b = req.body || {};
  audit(req, 'qr_print', { type: b.kind || 'print', name: b.title || '打印' },
    '打印 ' + (Number(b.count) || 0) + ' 份' + (b.names ? '：' + String(b.names).slice(0, 180) : ''));
  res.json({ ok: true });
});

/* 静态资源 */
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

/* API 未命中：统一返回 JSON，避免前端把 HTML 错误页当 JSON 解析 */
app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, error: '接口不存在：' + req.method + ' ' + req.path });
});

/* 兜底异常处理：任何未捕获的请求异常都返回结构化 JSON 并写入运行日志 */
app.use((err, req, res, next) => {
  const msg = (err && err.stack) || String(err || '');
  try { logLine('请求处理异常 ' + req.method + ' ' + req.originalUrl + '：' + msg); } catch (_) {}
  if (res.headersSent) return next(err);
  const isApi = String(req.path || '').startsWith('/api/');
  const tooLarge = err && (err.type === 'entity.too.large' || err.code === 'LIMIT_FILE_SIZE');
  const badJson = err && err.type === 'entity.parse.failed';
  const code = tooLarge ? 413 : badJson ? 400 : 500;
  const text = tooLarge ? '提交内容过大' : badJson ? '提交的数据格式不正确' : '服务器内部错误，请查看运行日志';
  if (isApi) return res.status(code).json({ ok: false, error: text });
  res.status(code).type('text/plain; charset=utf-8').send(text);
});

/* ---------------------------- 数据整形 ---------------------------- */
// 手动录入的类型是中文文本，统一映射成用于筛选的 key
function manualTypeKey(t) {
  if (!t) return 'unknown';
  if (/笔记本|便携|notebook|laptop/i.test(t)) return 'laptop';
  if (/服务器|server/i.test(t)) return 'server';
  if (/一体机|all.?in.?one|aio/i.test(t)) return 'aio';
  if (/台式|desktop/i.test(t)) return 'desktop';
  return 'other';
}

/* 温度摘要：给列表/详情用，附带超过阈值的等级（0 正常 1 偏高 2 超限 3 严重） */
function thermalSummary(dev) {
  const t = dev.thermal || {};
  const disks = Array.isArray(t.disks) ? t.disks : [];
  const n = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.round(x * 10) / 10 : 0; };
  let disk = n(t.disk);
  for (const d of disks) {
    const v = n(d && d.temp);
    if (v > disk) disk = v;
  }
  const vals = { cpu: n(t.cpu), gpu: n(t.gpu), mem: n(t.mem), board: n(t.board), disk };
  let cfg = {};
  let levels = [];
  try {
    cfg = alertMod.thermalCfg();
    levels = alertMod.tempLevels || [];
  } catch (e) { cfg = {}; }
  let level = 0;
  let hottest = 0;
  for (const k of Object.keys(vals)) {
    const v = vals[k];
    const lim = Number(cfg[k]) || 0;
    if (v > hottest) hottest = v;
    if (v > 0 && lim) {
      const lv = v >= lim + 10 ? 3 : (v >= lim ? 2 : (v >= lim - 5 ? 1 : 0));
      if (lv > level) level = lv;
    }
  }
  return {
    cpu: vals.cpu, gpu: vals.gpu, mem: vals.mem, board: vals.board, disk,
    hottest,
    at: dev.thermalAt || t.at || 0,
    note: t.note || '',
    level,
    levelText: levels[level] || '',
    disks, fans: Array.isArray(t.fans) ? t.fans : [],
    sensors: Array.isArray(t.sensors) ? t.sensors : [],
  };
}

function summarize(dev) {
  const hw = dev.hardware || {};
  const cpu = hw.cpu || {};
  const mem = hw.memory || {};
  const gpu = (hw.gpu && hw.gpu[0]) || {};
  const disks = hw.disks || [];
  const sys = hw.system || {};
  const m = dev.metrics || {};
  const asset = dev.asset || {};
  const diskTotal = disks.reduce((s, d) => s + (Number(d.size) || 0), 0);
  return {
    id: dev.id,
    hostname: dev.hostname,
    manual: !!dev.manual,
    online: store.isOnline(dev),
    lastSeen: dev.lastSeen || 0,
    firstSeen: dev.createdAt || 0,
    ip: dev.ip || '',
    mac: dev.mac || '',
    os: dev.os || '',
    osVersion: dev.osVersion || '',
    arch: dev.arch || '',
    loginUser: dev.user || '',
    loginName: shortUser(dev.user),
    domain: dev.domain || '',
    asset: {
      owner: asset.owner || '',
      department: asset.department || '',
      location: asset.location || '',
      assetNo: asset.assetNo || '',
      phone: asset.phone || '',
      notes: asset.notes || '',
      status: asset.status || '在用',
      type: asset.type || '',
    },
    owner: asset.owner || shortUser(dev.user),
    // 机型：自动采集的设备由采集端判定，手动录入的取资产表单里的设备类型
    deviceTypeKey: dev.manual ? manualTypeKey(asset.type) : (sys.pcType || 'unknown'),
    deviceType: dev.manual ? (asset.type || '') : (sys.pcTypeText || ''),
    deviceVendor: sys.manufacturer || '',
    deviceModel: sys.model || '',
    chassisType: sys.chassisType || '',
    hasBattery: !!sys.hasBattery,
    cpu: { model: cpu.model || '', cores: cpu.cores || 0, threads: cpu.threads || 0, mhz: cpu.mhz || 0 },
    memory: { total: mem.total || 0, slots: (mem.slots || []).length, type: mem.type || '', speed: mem.speed || 0 },
    gpu: gpu.name || '',
    diskTotal,
    diskCount: disks.length,
    hardwareUpdatedAt: dev.hardwareUpdatedAt || 0,
    metrics: {
      cpu: Number(m.cpu) || 0,
      memUsedPct: Number(m.memUsedPct) || 0,
      memUsed: Number(m.memUsed) || 0,
      diskUsedPct: Number(m.diskUsedPct) || 0,
      uptime: Number(m.uptime) || 0,
      disks: m.disks || [],
      processes: Number(m.processes) || 0,
      netRx: Number(m.netRx) || 0,
      netTx: Number(m.netTx) || 0,
      gpu: Number(m.gpu) || 0,
      gpuOk: !!m.gpuOk,
      gpuMem: Number(m.gpuMem) || 0,
      ts: m.ts || dev.lastSeen || 0,
    },
    reportCount: dev.reportCount || 0,
    thermal: thermalSummary(dev),
  };
}

function buildStats() {
  const all = Object.values(store.devices).map(summarize);
  const online = all.filter((d) => d.online);
  const osMap = new Map();
  const memBuckets = { '≤8GB': 0, '16GB': 0, '32GB': 0, '≥64GB': 0 };
  const cpuBrand = { Intel: 0, AMD: 0, '其他': 0 };
  const deptMap = new Map();
  let totalMem = 0, totalDisk = 0;

  for (const d of all) {
    const osName = shortOs(d.os);
    osMap.set(osName, (osMap.get(osName) || 0) + 1);

    const gb = d.memory.total / (1024 ** 3);
    if (gb <= 8.5) memBuckets['≤8GB']++;
    else if (gb <= 16.5) memBuckets['16GB']++;
    else if (gb <= 32.5) memBuckets['32GB']++;
    else memBuckets['≥64GB']++;

    const m = (d.cpu.model || '').toLowerCase();
    if (m.includes('intel')) cpuBrand.Intel++;
    else if (m.includes('amd')) cpuBrand.AMD++;
    else cpuBrand['其他']++;

    const dept = d.asset.department || '未分配';
    deptMap.set(dept, (deptMap.get(dept) || 0) + 1);

    totalMem += d.memory.total;
    totalDisk += d.diskTotal;
  }

  return {
    total: all.length,
    online: online.length,
    offline: all.length - online.length,
    onlineRate: all.length ? Math.round((online.length / all.length) * 100) : 0,
    totalMem,
    totalDisk,
    avgCpu: online.length ? Math.round(online.reduce((s, d) => s + d.metrics.cpu, 0) / online.length) : 0,
    avgMem: online.length ? Math.round(online.reduce((s, d) => s + d.metrics.memUsedPct, 0) / online.length) : 0,
    osDist: [...osMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
    memDist: Object.entries(memBuckets).map(([name, value]) => ({ name, value })),
    cpuDist: Object.entries(cpuBrand).map(([name, value]) => ({ name, value })).filter((x) => x.value > 0),
    deptDist: [...deptMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 8),
    recent: all.sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 6),
    highLoad: online
      .filter((d) => d.metrics.cpu > 60 || d.metrics.memUsedPct > 85)
      .sort((a, b) => b.metrics.cpu - a.metrics.cpu)
      .slice(0, 5),
    updatedAt: Date.now(),
  };
}

function shortUser(u) {
  if (!u) return '';
  const s = String(u);
  const i = s.lastIndexOf('\\');
  return i >= 0 ? s.slice(i + 1) : s;
}

function shortOs(os) {
  if (!os) return '未知';
  if (/Windows 11/i.test(os)) return 'Windows 11';
  if (/Windows 10/i.test(os)) return 'Windows 10';
  if (/Windows 8/i.test(os)) return 'Windows 8';
  if (/Windows 7/i.test(os)) return 'Windows 7';
  if (/Server/i.test(os)) return 'Windows Server';
  if (/mac/i.test(os)) return 'macOS';
  if (/Linux|Ubuntu|CentOS|Debian/i.test(os)) return 'Linux';
  return os.slice(0, 20);
}

/* ---------------------------- WebSocket ---------------------------- */
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  if (!req.url.startsWith('/ws')) return socket.destroy();
  if (!userOf(req)) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.send(JSON.stringify({ type: 'hello', serverTime: Date.now(), onlineTimeout: ONLINE_TIMEOUT_MS }));
});

setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

function broadcast(obj) {
  const msg = JSON.stringify(obj);
  wss.clients.forEach((ws) => {
    if (ws.readyState === 1) {
      try { ws.send(msg); } catch (_) {}
    }
  });
}

/* 定期广播概览统计（让多端同步看到在线率变化） */
setInterval(() => {
  if (wss.clients.size) broadcast({ type: 'stats', stats: buildStats() });
}, 10000);

/* ---------------------------- 启动 ---------------------------- */
const PORT = Number(process.env.PORT) || config.port || 8899;
/* 监听地址：默认 0.0.0.0（采集端需从内网访问）；
   套了本机反代后可用 HOST=127.0.0.1 只允许本机访问，采集端改走反代或保留 0.0.0.0 + 防火墙限制 */
const BIND_HOST = process.env.HOST || '0.0.0.0';

/* 运行日志（便于排查突发崩溃 / 端口占用） */
const LOG_DIR = LOGS_DIR;
const LOG_FILE = path.join(LOG_DIR, 'server.log');
function logLine(msg) {
  const line = '[' + new Date().toLocaleString('zh-CN') + '] ' + msg;
  console.log(msg);
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, line + '\r\n');
  } catch (_) {}
}
process.on('uncaughtException', (e) => { logLine('未捕获异常：' + ((e && e.stack) || e)); });
process.on('unhandledRejection', (e) => { logLine('未处理的 Promise 拒绝：' + ((e && e.stack) || e)); });

const onListening = () => {
  const nets = require('os').networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const n of nets[name] || []) {
      if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
    }
  }
  console.log('');
  console.log('  ' + config.title);
  console.log('  ------------------------------------------');
  console.log('  本机访问 : http://localhost:' + PORT);
  ips.forEach((ip) => console.log('  局域网   : http://' + ip + ':' + PORT + '   (手机连同一 WiFi 即可)'));
  console.log('  初始/重置密码 : ' + (config.password || '（未设置）') + '   ← 改过密码后这里仍是旧值，以实际登录为准');
  console.log('  采集密钥 : ' + config.agentToken);
  console.log('  数据文件 : ' + path.join(DATA_DIR, 'devices.json'));
  console.log('');
  logLine('服务已启动：http://' + (ips[0] || 'localhost') + ':' + PORT);
};

/* 端口被占用时自动等待重试，避免一启动就退出 */
let listenTries = 0;
function bootListen() {
  listenTries += 1;
  server.listen(PORT, BIND_HOST, onListening);
}
server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE' && listenTries <= 20) {
    logLine('端口 ' + PORT + ' 被占用，3 秒后重试（第 ' + listenTries + ' 次）');
    setTimeout(() => { try { server.close(); } catch (_) {} bootListen(); }, 3000);
  } else {
    logLine('服务启动失败：' + ((err && err.message) || err));
    process.exit(1);
  }
});
bootListen();

process.on('SIGINT', () => {
  try { store.saveNow(); } catch (_) {}
  console.log('\n数据已保存，服务已停止。');
  process.exit(0);
});

module.exports = { app, server };
