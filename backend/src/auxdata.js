'use strict';
/**
 * 辅助数据层：用户 / 会话 / 操作日志 / 领用借用单 / 盘点任务
 * 数据落 SQLite（backend/src/db），签名图片仍单独存 data/signs/。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROLES, PERMS, PERM_MAP, ACTIONS, MAX_LOGS } = require('./lib/permissions');
const { hashPassword, verifyPassword } = require('./lib/password');
const db = require('./db');
const repo = require('./db/repo');

class Aux {
  constructor(dataDir) {
    this.dir = dataDir;
    db.open(dataDir);
    this.file = db.file();
    this.signDir = path.join(dataDir, 'signs');
    fs.mkdirSync(this.signDir, { recursive: true });
    this.data = { users: [], sessions: {}, logs: [], forms: [], stocktakes: [], consumables: [], budgets: {}, seq: { assetNo: {}, formNo: {} }, monitor: {} };
    this._timer = null;
    this._saved = {
      users: new Map(), sessions: new Map(), forms: new Map(),
      stocktakes: new Map(), consumables: new Map(), budgets: new Map(),
    };
    this._logIds = new Set();
    this._monitorJson = '';
    this._seqJson = '';
    this.load();
  }

  load() {
    try {
      this.data.users = repo.load('users');
      this.data.forms = repo.load('forms');
      this.data.stocktakes = repo.load('stocktakes');
      this.data.consumables = repo.load('consumables');
      this.data.budgets = {};
      for (const row of repo.load('budgets')) {
        const year = row.year;
        delete row.year;
        this.data.budgets[year] = row;
      }
      this.data.sessions = {};
      for (const row of repo.load('sessions')) {
        const sid = row.sid;
        delete row.sid;
        this.data.sessions[sid] = row;
      }
      this.data.logs = repo.loadLogs();
      if (this.data.logs.length > MAX_LOGS) this.data.logs = this.data.logs.slice(-MAX_LOGS);
      for (const row of this.data.logs) this._logIds.add(row.id);
      const monitor = repo.settingGet('monitor', {});
      this.data.monitor = (monitor && typeof monitor === 'object') ? monitor : {};
      this._monitorJson = JSON.stringify(this.data.monitor);
      this.data.seq = repo.settingGet('seq', { assetNo: {}, formNo: {} });
      this._seqJson = JSON.stringify(this.data.seq);
      // 建立增量写入基线，避免启动后把整库重写一遍
      this._saved.users = new Map(this.data.users.map((u) => [u.id, JSON.stringify(u)]));
      this._saved.forms = new Map(this.data.forms.map((f) => [f.id, JSON.stringify(f)]));
      this._saved.stocktakes = new Map(this.data.stocktakes.map((s) => [s.id, JSON.stringify(s)]));
      this._saved.consumables = new Map(this.data.consumables.map((c) => [c.id, JSON.stringify(c)]));
      this._saved.sessions = new Map(Object.entries(this.data.sessions).map(([sid, s]) => [sid, JSON.stringify(Object.assign({ sid }, s))]));
      this._saved.budgets = new Map(Object.entries(this.data.budgets).map(([year, row]) => [year, JSON.stringify(Object.assign({ year }, row))]));
    } catch (e) {
      console.error('[aux] 读取数据库失败，使用空库:', e.message);
    }
    this.pruneSessions();
  }

  save() {
    if (this._timer) return;
    this._timer = setTimeout(() => { this._timer = null; this.writeNow(); }, 1500);
  }

  writeNow() {
    try {
      this._saved.users = repo.sync('users', this.data.users, this._saved.users);
      this._saved.sessions = repo.sync('sessions',
        Object.entries(this.data.sessions).map(([sid, s]) => Object.assign({ sid }, s)), this._saved.sessions);
      this._saved.forms = repo.sync('forms', this.data.forms, this._saved.forms);
      this._saved.stocktakes = repo.sync('stocktakes', this.data.stocktakes, this._saved.stocktakes);
      this._saved.consumables = repo.sync('consumables', this.data.consumables, this._saved.consumables);
      this._saved.budgets = repo.sync('budgets',
        Object.entries(this.data.budgets).map(([year, row]) => Object.assign({ year }, row)), this._saved.budgets);

      // 日志只追加：仅插入尚未落库的记录
      const fresh = this.data.logs.filter((r) => r && r.id && !this._logIds.has(r.id));
      if (fresh.length) {
        repo.appendLogs(fresh, this.data.logs.length >= MAX_LOGS ? MAX_LOGS : 0);
        for (const r of fresh) this._logIds.add(r.id);
      }
      if (this._logIds.size > MAX_LOGS * 2) this._logIds = new Set(this.data.logs.map((r) => r.id));

      const monitorJson = JSON.stringify(this.data.monitor || {});
      if (monitorJson !== this._monitorJson) { repo.settingSet('monitor', this.data.monitor || {}); this._monitorJson = monitorJson; }
      const seqJson = JSON.stringify(this.data.seq || {});
      if (seqJson !== this._seqJson) { repo.settingSet('seq', this.data.seq || {}); this._seqJson = seqJson; }
    } catch (e) {
      console.error('[aux] 写入数据库失败:', e.message);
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

module.exports = Object.assign(
  { Aux },
  require('./lib/permissions'),
  require('./lib/password')
);
