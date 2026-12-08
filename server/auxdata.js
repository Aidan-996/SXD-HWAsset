'use strict';
/**
 * 辅助数据层：用户 / 会话 / 操作日志 / 领用借用单 / 盘点任务
 * 统一存放在 data/aux.json，签名图片单独存 data/signs/ 下以免 JSON 膨胀。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROLES = {
  admin: { key: 'admin', name: '系统管理员', level: 3, desc: '全部权限，含监控回放、用户与权限管理' },
  operator: { key: 'operator', name: '资产管理员', level: 2, desc: '日常资产运维：改资产、扫码入库、领用单据、盘点；增删电脑需单独授权' },
  viewer: { key: 'viewer', name: '只读用户', level: 1, desc: '仅可查看设备与单据，不能做任何修改' },
};

/* ==================================================================
 * 细粒度权限点
 *  - 每个账号的有效权限 = 角色默认权限 ∪ 该账号的额外授权(grants)
 *  - admin 恒为全部权限，不可修改
 * ================================================================== */
const PERMS = [
  { key: 'device.view', group: '设备资产', name: '查看设备', desc: '浏览设备列表与硬件详情（所有角色默认拥有）' },
  { key: 'stocktake.manage', group: '设备资产', name: '扫码盘点', desc: '创建盘点任务、扫码盘点、完成盘点' },
  { key: 'stocktake.delete', group: '设备资产', name: '删除盘点任务', desc: '删除已结束或建错的盘点任务' },
  { key: 'device.create', group: '设备资产', name: '新增电脑', desc: '手工登记新电脑 / 新增资产台账' },
  { key: 'device.edit', group: '设备资产', name: '编辑资产信息', desc: '修改使用人、部门、位置、状态、采购价等' },
  { key: 'device.delete', group: '设备资产', name: '删除电脑', desc: '从台账中删除设备，操作不可撤销' },
  { key: 'device.transfer', group: '设备资产', name: '设备转交', desc: '把设备使用人从 A 转交给 B，并生成流转记录' },
  { key: 'device.qr', group: '设备资产', name: '二维码与标签', desc: '生成/打印二维码资料卡，重置设备二维码' },
  { key: 'device.import', group: '设备资产', name: '扫码入库', desc: '扫描条码/序列号自动建档入库' },
  { key: 'device.export', group: '设备资产', name: '导出设备清单', desc: '导出 Excel/CSV 资产清单' },

  { key: 'form.create', group: '领用借用', name: '新建领用/借用单', desc: '发起领用单、借用单' },
  { key: 'form.sign', group: '领用借用', name: '单据签署', desc: '录入手写签名或登记纸质签字，使单据生效' },
  { key: 'form.return', group: '领用借用', name: '设备归还', desc: '办理借用设备归还入库' },
  { key: 'form.void', group: '领用借用', name: '作废单据', desc: '作废已提交的单据' },
  { key: 'form.delete', group: '领用借用', name: '删除单据', desc: '从系统中删除单据记录' },

  { key: 'printer.view', group: '打印机设备', name: '查看打印机设备', desc: '查看打印计数、月度报表与耗材进销存（默认仅系统管理员）' },
  { key: 'printer.manage', group: '打印机设备', name: '打印机与耗材管理', desc: '新增/编辑打印机、读取计数、耗材入库/领用/出库' },

  { key: 'remote.view', group: '远程协助', name: '查看远程协助', desc: '打开远程协助页，实时查看对方桌面（默认仅系统管理员）' },
  { key: 'remote.control', group: '远程协助', name: '远程控制电脑', desc: '发起远程协助并操作对方鼠标键盘、发送文字（默认仅系统管理员）' },
  { key: 'remote.files', group: '远程协助', name: '查看远程文件', desc: '浏览被管电脑的磁盘文件并下载到本机（默认仅系统管理员）' },

  { key: 'repair.view', group: '维修保养', name: '查看维修保养记录', desc: '查看每台电脑的维修 / 保养历史与费用统计（默认仅系统管理员）' },
  { key: 'repair.create', group: '维修保养', name: '登记维修保养', desc: '在电脑端或手机端登记维修 / 保养记录，时间自动取当前时间' },
  { key: 'repair.manage', group: '维修保养', name: '删除维修保养记录', desc: '删除登记错误的记录（默认仅系统管理员）' },

  { key: 'monitor.view', group: '监控与审计', name: '屏幕监控与回放', desc: '查看客户端实时桌面画面与历史回放（默认仅管理员）' },
  { key: 'monitor.activity', group: '监控与审计', name: '员工行为审计', desc: '查看各电脑前台应用使用时长与行为看板（默认仅管理员）' },
  { key: 'monitor.config', group: '监控与审计', name: '监控设置', desc: '开启/关闭监控、调整截图间隔与保留天数' },
  { key: 'log.view', group: '监控与审计', name: '操作日志', desc: '查看全部操作审计日志并导出' },
  { key: 'alert.view', group: '监控与审计', name: '硬件变更告警', desc: '查看内存/硬盘/显卡/主板变更告警（防资产流失）' },
  { key: 'user.manage', group: '监控与审计', name: '用户与权限管理', desc: '添加账号、分配角色、授予或收回权限' },
  { key: 'settings.edit', group: '监控与审计', name: '系统设置', desc: '修改系统名称、单位信息、采集密钥等' },
  { key: 'data.export', group: '监控与审计', name: '导出数据', desc: '导出日志、盘点、耗材、预算等数据' },
  { key: 'budget.edit', group: '监控与审计', name: '编辑年度预算', desc: '维护资产与耗材的年度预算金额' },
];

const PERM_KEYS = PERMS.map((p) => p.key);
const PERM_MAP = {};
for (const p of PERMS) PERM_MAP[p.key] = p;

/* 角色默认权限（admin 由 permsOf 直接返回全部） */
const ROLE_PERMS = {
  admin: PERM_KEYS.slice(),
  operator: [
    'device.view', 'device.edit', 'device.transfer', 'device.qr', 'device.import', 'device.export',
    'stocktake.manage', 'stocktake.delete',
    'form.create', 'form.sign', 'form.return', 'form.void',
    'repair.view', 'repair.create',
    'data.export',
  ],
  viewer: ['device.view'],
};

/** 某账号的有效权限清单 */
function permsOf(user) {
  if (!user) return [];
  if (user.role === 'admin') return PERM_KEYS.slice();
  const base = ROLE_PERMS[user.role] || [];
  const extra = Array.isArray(user.grants) ? user.grants.filter((k) => PERM_MAP[k]) : [];
  return Array.from(new Set(base.concat(extra)));
}

function hasPerm(user, key) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return permsOf(user).indexOf(key) >= 0;
}

const ACTIONS = {
  login: '登录',
  login_fail: '登录失败',
  logout: '退出登录',
  device_create: '新增设备',
  device_update: '修改设备',
  device_delete: '删除设备',
  device_transfer: '设备转交',
  qr_reset: '重置二维码',
  qr_print: '打印标签/资料卡',
  stockin: '扫码入库',
  form_create: '创建领用/借用单',
  form_sign: '单据签署',
  form_void: '作废单据',
  form_delete: '删除单据',
  form_return: '设备归还',
  stocktake_create: '创建盘点',
  stocktake_scan: '盘点扫码',
  stocktake_finish: '完成盘点',
  stocktake_delete: '删除盘点',
  user_create: '新增用户',
  user_update: '修改用户',
  user_delete: '删除用户',
  perm_update: '调整权限',
  password_change: '修改密码',
  settings_update: '修改系统设置',
  export: '导出数据',
  consumable_create: '新增耗材',
  consumable_update: '修改耗材',
  consumable_delete: '删除耗材',
  consumable_take: '耗材领用',
  budget_update: '编辑年度预算',
  monitor_config: '修改监控配置',
  screen_view: '查看屏幕',
  activity_view: '查看行为记录',
  monitor_purge: '清理监控数据',
  remote_start: '发起远程协助',
  remote_end: '结束远程协助',
  repair_create: '登记维修保养',
  repair_delete: '删除维修保养记录',
  screen_export: '打包下载回放',
  device_link: '闲置台账关联',
  device_idle: '回库转闲置',
  device_online: '设备上线',
  device_offline: '设备离线',
  alert_delete: '删除告警',
  mail_test: '测试邮件',
  mail_alert: '告警邮件推送',
};

const MAX_LOGS = 20000;

function hashPassword(pwd, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(pwd), s, 64).toString('hex');
  return s + ':' + h;
}

function verifyPassword(pwd, stored) {
  try {
    const [s, h] = String(stored || '').split(':');
    if (!s || !h) return false;
    const calc = crypto.scryptSync(String(pwd), s, 64).toString('hex');
    const a = Buffer.from(calc, 'hex');
    const b = Buffer.from(h, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (_) {
    return false;
  }
}

class Aux {
  constructor(dataDir) {
    this.dir = dataDir;
    this.file = path.join(dataDir, 'aux.json');
    this.signDir = path.join(dataDir, 'signs');
    fs.mkdirSync(this.signDir, { recursive: true });
    this.data = { users: [], sessions: {}, logs: [], forms: [], stocktakes: [], consumables: [], budgets: {}, seq: { assetNo: {}, formNo: {} }, monitor: {} };
    this._timer = null;
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (raw && typeof raw === 'object') {
          for (const k of Object.keys(this.data)) {
            if (raw[k] !== undefined) this.data[k] = raw[k];
          }
        }
      }
    } catch (e) {
      console.error('[aux] 读取失败，使用空库:', e.message);
      try { fs.copyFileSync(this.file, this.file + '.broken-' + Date.now()); } catch (_) {}
    }
    this.pruneSessions();
  }

  save() {
    if (this._timer) return;
    this._timer = setTimeout(() => { this._timer = null; this.writeNow(); }, 1500);
  }

  writeNow() {
    try {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('[aux] 写入失败:', e.message);
    }
  }

  saveNow() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    this.writeNow();
  }

  /* ------------------------------ 用户 ------------------------------ */
  get users() { return this.data.users; }

  userById(id) { return this.data.users.find((u) => u.id === id) || null; }

  userByName(name) {
    const n = String(name || '').trim().toLowerCase();
    if (!n) return null;
    return this.data.users.find((u) => u.username.toLowerCase() === n) || null;
  }

  countAdmins() { return this.data.users.filter((u) => u.role === 'admin' && u.enabled !== false).length; }

  /** 首次启动：用旧版单密码创建管理员账号，保证老数据平滑升级 */
  ensureBootstrap(legacyPassword) {
    if (this.data.users.length) return null;
    const u = {
      id: 'u-' + crypto.randomBytes(6).toString('hex'),
      username: 'admin',
      name: '系统管理员',
      role: 'admin',
      department: '',
      pwd: hashPassword(legacyPassword || ''),
      enabled: true,
      createdAt: Date.now(),
      lastLoginAt: 0,
      signature: '',
    };
    this.data.users.push(u);
    this.saveNow();
    return u;
  }

  createUser({ username, name, password, role, department, grants }) {
    const uname = String(username || '').trim();
    if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(uname)) throw new Error('用户名需为 3-24 位字母、数字或 _ . -');
    if (this.userByName(uname)) throw new Error('用户名已存在');
    if (!password || String(password).length < 6) throw new Error('密码至少 6 位');
    const u = {
      id: 'u-' + crypto.randomBytes(6).toString('hex'),
      username: uname,
      name: String(name || uname).trim().slice(0, 30),
      role: ROLES[role] ? role : 'viewer',
      department: String(department || '').trim().slice(0, 40),
      pwd: hashPassword(password),
      enabled: true,
      grants: Array.isArray(grants) ? grants.filter((k) => PERM_MAP[k]) : [],
      createdAt: Date.now(),
      lastLoginAt: 0,
      signature: '',
    };
    this.data.users.push(u);
    this.save();
    return u;
  }

  updateUser(id, patch) {
    const u = this.userById(id);
    if (!u) throw new Error('用户不存在');
    if (patch.role !== undefined) {
      if (!ROLES[patch.role]) throw new Error('角色无效');
      if (u.role === 'admin' && patch.role !== 'admin' && this.countAdmins() <= 1) throw new Error('至少保留一个系统管理员');
      u.role = patch.role;
    }
    if (patch.name !== undefined) u.name = String(patch.name).trim().slice(0, 30) || u.name;
    if (patch.department !== undefined) u.department = String(patch.department).trim().slice(0, 40);
    if (patch.grants !== undefined) {
      // 系统管理员恒为全部权限，忽略额外授权
      u.grants = u.role === 'admin' ? [] : (Array.isArray(patch.grants) ? patch.grants.filter((k) => PERM_MAP[k]) : []);
    }
    if (patch.enabled !== undefined) {
      const en = !!patch.enabled;
      if (!en && u.role === 'admin' && this.countAdmins() <= 1) throw new Error('至少保留一个启用状态的管理员');
      u.enabled = en;
      if (!en) this.destroyUserSessions(u.id);
    }
    if (patch.password) {
      if (String(patch.password).length < 6) throw new Error('密码至少 6 位');
      u.pwd = hashPassword(patch.password);
      this.destroyUserSessions(u.id);
    }
    this.save();
    return u;
  }

  deleteUser(id) {
    const u = this.userById(id);
    if (!u) throw new Error('用户不存在');
    if (u.role === 'admin' && this.countAdmins() <= 1) throw new Error('至少保留一个系统管理员');
    this.data.users = this.data.users.filter((x) => x.id !== id);
    this.destroyUserSessions(id);
    this.save();
    return true;
  }

  /* ------------------------------ 会话 ------------------------------ */
  pruneSessions() {
    const now = Date.now();
    let changed = false;
    for (const [sid, s] of Object.entries(this.data.sessions || {})) {
      if (!s || !s.exp || s.exp < now) { delete this.data.sessions[sid]; changed = true; }
    }
    if (changed) this.save();
  }

  createSession(userId, meta, ttlMs) {
    const sid = crypto.randomBytes(24).toString('hex');
    const now = Date.now();
    this.data.sessions[sid] = {
      userId,
      createdAt: now,
      exp: now + (ttlMs || 1000 * 60 * 60 * 24 * 7),
      ip: (meta && meta.ip) || '',
      ua: (meta && meta.ua) || '',
      lastAt: now,
    };
    this.save();
    return sid;
  }

  getSession(sid) {
    if (!sid) return null;
    const s = this.data.sessions[sid];
    if (!s) return null;
    if (!s.exp || s.exp < Date.now()) { delete this.data.sessions[sid]; this.save(); return null; }
    s.lastAt = Date.now();
    return s;
  }

  destroySession(sid) {
    if (this.data.sessions[sid]) { delete this.data.sessions[sid]; this.save(); }
  }

  destroyUserSessions(userId) {
    let changed = false;
    for (const [sid, s] of Object.entries(this.data.sessions)) {
      if (s && s.userId === userId) { delete this.data.sessions[sid]; changed = true; }
    }
    if (changed) this.save();
  }

  activeSessions() {
    const now = Date.now();
    return Object.entries(this.data.sessions)
      .filter(([, s]) => s && s.exp > now)
      .map(([sid, s]) => ({ sid, ...s }));
  }

  /* ------------------------------ 操作日志 ------------------------------ */
  addLog(entry) {
    const row = {
      id: 'l-' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
      at: Date.now(),
      userId: entry.userId || '',
      username: entry.username || '',
      name: entry.name || '',
      role: entry.role || '',
      action: entry.action || 'other',
      actionName: ACTIONS[entry.action] || entry.action || '操作',
      targetType: entry.targetType || '',
      targetId: entry.targetId || '',
      targetName: entry.targetName || '',
      detail: entry.detail || '',
      ip: entry.ip || '',
      ua: String(entry.ua || '').slice(0, 180),
    };
    this.data.logs.push(row);
    if (this.data.logs.length > MAX_LOGS) this.data.logs.splice(0, this.data.logs.length - MAX_LOGS);
    this.save();
    return row;
  }

  queryLogs({ q, action, user, from, to, page = 1, size = 50 } = {}) {
    let rows = this.data.logs;
    if (action) rows = rows.filter((r) => r.action === action);
    if (user) rows = rows.filter((r) => r.username === user);
    if (from) rows = rows.filter((r) => r.at >= Number(from));
    if (to) rows = rows.filter((r) => r.at <= Number(to));
    if (q) {
      const k = String(q).toLowerCase();
      rows = rows.filter((r) => [r.name, r.username, r.actionName, r.targetName, r.detail, r.ip]
        .join(' ').toLowerCase().includes(k));
    }
    const total = rows.length;
    const p = Math.max(1, Number(page) || 1);
    // 日志导出需要一次取更多，因此上限放宽到 5000；列表页默认仍只取 50 条
    const s = Math.min(5000, Math.max(1, Number(size) || 50));
    const end = Math.max(0, total - (p - 1) * s);
    const start = Math.max(0, end - s);
    const slice = rows.slice(start, end);
    return { total, page: p, size: s, rows: slice.reverse() };
  }

  /* ------------------------------ 签名文件 ------------------------------ */
  saveSignature(name, dataUrl) {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
    if (!m) throw new Error('签名格式无效');
    const base = String(name || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!base) throw new Error('签名文件名无效');
    const buf = Buffer.from(m[1], 'base64');
    if (!buf.length) throw new Error('签名内容为空');
    if (buf.length > 800 * 1024) throw new Error('签名图片过大');
    const file = base + '.png';
    const tmp = path.join(this.signDir, file + '.tmp');
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, path.join(this.signDir, file));
    return file;
  }

  signaturePath(file) {
    const f = String(file || '');
    if (!/^[a-zA-Z0-9_-]+\.png$/.test(f)) return null;
    const p = path.join(this.signDir, f);
    return fs.existsSync(p) ? p : null;
  }

  /* ------------------------------ 领用/借用单 ------------------------------ */
  nextSeq(kind, year) {
    const key = kind + '-' + year;
    this.data.seq[kind] = this.data.seq[kind] || {};
    const n = (this.data.seq[kind][year] || 0) + 1;
    this.data.seq[kind][year] = n;
    this.save();
    return n;
  }

  createForm(obj) {
    const year = new Date().getFullYear();
    const n = this.nextSeq('form', year);
    const row = Object.assign({
      id: 'f-' + crypto.randomBytes(6).toString('hex'),
      no: (obj.type === 'borrow' ? 'JY' : 'LY') + year + '-' + String(n).padStart(4, '0'),
      createdAt: Date.now(),
      status: 'pending',
      signatures: {},
      items: [],
    }, obj);
    row.no = (obj.type === 'borrow' ? 'JY' : 'LY') + year + '-' + String(n).padStart(4, '0');
    this.data.forms.push(row);
    this.save();
    return row;
  }

  getForm(id) { return this.data.forms.find((f) => f.id === id) || null; }

  listForms() {
    return this.data.forms.slice().sort((a, b) => b.createdAt - a.createdAt);
  }

  updateForm(id, patch) {
    const f = this.getForm(id);
    if (!f) throw new Error('单据不存在');
    Object.assign(f, patch);
    this.save();
    return f;
  }

  deleteForm(id) {
    const f = this.getForm(id);
    if (!f) return false;
    this.data.forms = this.data.forms.filter((x) => x.id !== id);
    this.save();
    return true;
  }

  /* ------------------------------ 盘点任务 ------------------------------ */
  createStocktake(obj) {
    const row = Object.assign({
      id: 'st-' + crypto.randomBytes(6).toString('hex'),
      createdAt: Date.now(),
      status: 'running',
      marks: {},
      extra: [],
      finishedAt: 0,
      summary: null,
    }, obj);
    this.data.stocktakes.push(row);
    this.save();
    return row;
  }

  getStocktake(id) { return this.data.stocktakes.find((s) => s.id === id) || null; }

  listStocktakes() {
    return this.data.stocktakes.slice().sort((a, b) => b.createdAt - a.createdAt);
  }

  updateStocktake(id, patch) {
    const s = this.getStocktake(id);
    if (!s) throw new Error('盘点任务不存在');
    Object.assign(s, patch);
    this.save();
    return s;
  }

  deleteStocktake(id) {
    this.data.stocktakes = this.data.stocktakes.filter((s) => s.id !== id);
    this.save();
  }

  /* ------------------------------ 设备耗材 ------------------------------ */
  listConsumables() {
    return this.data.consumables || [];
  }

  getConsumable(id) { return (this.data.consumables || []).find((c) => c.id === id) || null; }

  createConsumable(obj) {
    const row = Object.assign({
      id: 'c-' + crypto.randomBytes(6).toString('hex'),
      name: '', brand: '', model: '', unit: '个',
      category: '', color: '',
      qty: 0, warnQty: 0, price: 0,
      dept: '', location: '', inDate: '', note: '',
      createdAt: Date.now(),
    }, obj);
    if (!row.name) throw new Error('耗材名称不能为空');
    this.data.consumables.push(row);
    this.save();
    return row;
  }

  updateConsumable(id, patch) {
    const c = this.getConsumable(id);
    if (!c) throw new Error('耗材不存在');
    const fields = ['name', 'brand', 'model', 'unit', 'category', 'color', 'qty', 'warnQty', 'price', 'dept', 'location', 'inDate', 'note'];
    for (const k of fields) {
      if (patch[k] !== undefined) c[k] = ['qty', 'warnQty', 'price'].includes(k) ? (Number(patch[k]) || 0) : String(patch[k]).slice(0, 200);
    }
    this.save();
    return c;
  }

  /** 领用/出库：数量扣减并写领用记录 */
  takeConsumable(id, { qty, taker, department, note, date }) {
    const c = this.getConsumable(id);
    if (!c) throw new Error('耗材不存在');
    const n = Math.max(1, Number(qty) || 1);
    if (c.qty < n) throw new Error('库存不足（当前 ' + c.qty + ' ' + (c.unit || '个') + '）');
    c.qty -= n;
    c.takes = c.takes || [];
    c.takes.push({ qty: n, taker: String(taker || '').slice(0, 40), department: String(department || '').slice(0, 40), note: String(note || '').slice(0, 200), date: date || new Date().toISOString().slice(0, 10), at: Date.now() });
    this.save();
    return c;
  }

  deleteConsumable(id) {
    this.data.consumables = (this.data.consumables || []).filter((c) => c.id !== id);
    this.save();
  }

  /** 归还入库：数量加回，并移除对应领用记录 */
  restoreConsumable(id, { qty, at }) {
    const c = this.getConsumable(id);
    if (!c) throw new Error('耗材不存在');
    const n = Math.max(1, Number(qty) || 1);
    c.qty += n;
    c.takes = (c.takes || []).filter((t) => !(t.at === Number(at) && t.qty === Number(qty)));
    this.save();
    return c;
  }

  /* ------------------------------ 年度预算 ------------------------------ */
  getBudgets() { return this.data.budgets || {}; }

  setBudget(year, { asset, consumable }) {
    const y = String(Number(year) || new Date().getFullYear());
    this.data.budgets = this.data.budgets || {};
    const row = this.data.budgets[y] || {};
    if (asset !== undefined) row.asset = Math.max(0, Number(asset) || 0);
    if (consumable !== undefined) row.consumable = Math.max(0, Number(consumable) || 0);
    row.updatedAt = Date.now();
    this.data.budgets[y] = row;
    this.save();
    return row;
  }
}

module.exports = {
  Aux, ROLES, ACTIONS, PERMS, PERM_MAP, PERM_KEYS, ROLE_PERMS, permsOf, hasPerm,
  hashPassword, verifyPassword, MAX_LOGS,
};
