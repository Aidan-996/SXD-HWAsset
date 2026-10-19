'use strict';
/**
 * 扩展功能路由：多用户 / 操作日志 / 扫码入库 / 领用借用单 / 扫码盘点
 * 由 index.js 传入上下文挂载，避免模块之间循环依赖。
 */
module.exports = function mountExtras(ctx) {
  const {
    app, fs, crypto, config, store, aux, ROLES, ACTIONS,
    requireAuth, requireWrite, requireRole, requirePerm, audit,
    PERMS, ROLE_PERMS, permsOf, hasPerm,
    summarize, txt, toGB, fmtTime, publicUser, broadcast, pushUsage,
  } = ctx;

function goodSerial(dev) {
  const s = (dev && dev.hardware && dev.hardware.system && dev.hardware.system.serial) || '';
  return s && !/^default string$/i.test(s) && !/^to be filled/i.test(s) ? s : '';
}

function nextAssetNo() {
  const year = new Date().getFullYear();
  aux.data.seq.assetNo[year] = (aux.data.seq.assetNo[year] || 0);
  aux.data.seq.assetNo[year] += 1;
  aux.save();
  return 'IT-' + year + '-' + String(aux.data.seq.assetNo[year]).padStart(4, '0');
}

function findDeviceByCode(raw) {
  const code = String(raw || '').trim();
  if (!code) return null;
  const m = /\/s\/([A-Za-z0-9_-]+)/.exec(code);
  if (m && store.get(m[1])) return store.get(m[1]);
  if (store.get(code)) return store.get(code);
  const low = code.toLowerCase();
  const lowMac = low.replace(/[^0-9a-f]/g, '');
  for (const dev of Object.values(store.devices)) {
    if (String((dev.asset && dev.asset.assetNo) || '').toLowerCase() === low) return dev;
    if (goodSerial(dev).toLowerCase() === low) return dev;
    if (String(dev.hostname || '').toLowerCase() === low) return dev;
    const dmac = String(dev.mac || '').toLowerCase().replace(/[^0-9a-f]/g, '');
    if (dmac && lowMac && dmac === lowMac) return dev;
  }
  return null;
}

const SCAN_BRANDS = [
  ['Dell', /dell|latitude|optiplex|precision|vostro|inspiron/i],
  ['HP', /hewlett|prodesk|elitedesk|elitebook|probook|compaq/i],
  ['Lenovo', /lenovo|thinkpad|thinkcentre|ideapad|thinkstation/i],
  ['ASUS', /asus|zenbook|vivobook|expertbook/i],
  ['Acer', /acer|aspire|travelmate|predator/i],
  ['Huawei', /huawei|matebook/i],
  ['Apple', /apple|macbook|imac|mac\s?mini/i],
  ['MSI', /msi|micro-?star/i],
  ['Samsung', /samsung/i],
  ['Toshiba', /toshiba|dynabook/i],
  ['Fujitsu', /fujitsu/i],
  ['Gigabyte', /gigabyte/i],
  ['Microsoft', /surface/i],
];

/** 解析条码/二维码内容：厂商序列号、GS1、键值对 */
function parseScanCode(text) {
  const raw = String(text || '').trim();
  const out = { raw, serial: '', model: '', brand: '', gtin: '', kind: 'unknown' };

  if (/^https?:\/\//i.test(raw)) {
    out.kind = 'url';
    return out;
  }

  // GS1-128：应用标识符 (21)=序列号，(01)=GTIN，(10)=批次，(S)=序列号
  const gs1 = /\(21\)([A-Z0-9\-_.]{4,32})/i.exec(raw) || /\(S\)([A-Z0-9\-_.]{4,32})/i.exec(raw);
  if (gs1) { out.serial = gs1[1]; out.kind = 'gs1'; }
  const gtin = /\(01\)(\d{12,14})/.exec(raw);
  if (gtin) out.gtin = gtin[1];

  // 键值对：S/N: XXX、SN=XXX、SERIAL NO: XXX、序列号：XXX、GS1 的 (S)XXX
  if (!out.serial) {
    const kv = /(?:s\s*\/?\s*n|sn|serial(?:\s*(?:no|number|#))?|序列号|产品序列号)\s*\)?\s*[:：=]?\s*([A-Z0-9][A-Z0-9\-_.]{4,31})/i.exec(raw);
    if (kv) { out.serial = kv[1]; out.kind = out.kind === 'unknown' ? 'kv' : out.kind; }
  }
  // 型号 / 料号 / P/N
  const mdl = /(?:p\s*\/\s*n|part\s*(?:no|number)|model(?:\s*(?:no|number))?|型号)\s*\)?\s*[:：=]?\s*([A-Z0-9][A-Z0-9\-_.\/ ]{2,39})/i.exec(raw);
  if (mdl) out.model = mdl[1].trim().replace(/\s{2,}/g, ' ').replace(/[\s\-_,;]+$/, '');
  const brandHit = SCAN_BRANDS.find((b) => b[1].test(raw));
  if (brandHit) out.brand = brandHit[0];
  if (!out.brand && out.model) {
    const byModel = SCAN_BRANDS.find((b) => b[1].test(out.model));
    if (byModel) out.brand = byModel[0];
  }

  // 联想 GS1 前缀 1S + 料号
  if (!out.model) {
    const len = /^1S([A-Z0-9]{6,20})$/i.exec(raw);
    if (len) { out.model = len[1]; out.brand = out.brand || 'Lenovo'; }
  }

  // 纯数字字母串：当作序列号（Dell 服务标签 7 位、HP 10 位等）
  if (!out.serial && /^[A-Z0-9][A-Z0-9\-_.]{5,31}$/i.test(raw)) {
    out.serial = raw;
    out.kind = out.kind === 'unknown' ? 'plain' : out.kind;
  }
  if (out.kind === 'unknown' && !out.serial && !out.model) out.kind = 'text';
  return out;
}

function typeFromVendor(name) {
  const t = String(name || '').toLowerCase();
  if (/thinkpad|latitude|elitebook|probook|matebook|macbook|notebook|laptop/i.test(t)) return '笔记本';
  if (/server|poweredge|proliant/i.test(t)) return '服务器';
  if (/thinkcentre|optiplex|prodesk|elitedesk|imac|一体/i.test(t)) return '台式机';
  return '';
}

function devicePrefill(dev) {
  const hw = dev.hardware || {};
  const sys = hw.system || {};
  const mem = hw.memory || {};
  const disks = hw.disks || [];
  return {
    deviceId: dev.id,
    hostname: dev.hostname || '',
    brand: sys.manufacturer || '',
    model: sys.model || '',
    serial: goodSerial(dev),
    type: (sys.pcTypeText || (dev.asset && dev.asset.type) || ''),
    cpu: (hw.cpu && hw.cpu.model) || '',
    memGB: mem.total ? Math.round(mem.total / 1073741824) : 0,
    diskGB: disks.length ? Math.round((Number(disks[0].size) || 0) / 1073741824) : 0,
    diskType: (disks[0] && disks[0].media) || '',
    assetNo: (dev.asset && dev.asset.assetNo) || '',
    department: (dev.asset && dev.asset.department) || '',
    location: (dev.asset && dev.asset.location) || '',
    owner: (dev.asset && dev.asset.owner) || '',
    status: (dev.asset && dev.asset.status) || '在用',
  };
}

function itemSnapshot(dev) {
  const hw = dev.hardware || {};
  const sys = hw.system || {};
  return {
    id: dev.id,
    hostname: dev.hostname || '',
    assetNo: (dev.asset && dev.asset.assetNo) || '',
    brand: sys.manufacturer || '',
    model: sys.model || '',
    serial: goodSerial(dev),
    type: (sys.pcTypeText || (dev.asset && dev.asset.type) || ''),
    owner: (dev.asset && dev.asset.owner) || '',
    department: (dev.asset && dev.asset.department) || '',
    location: (dev.asset && dev.asset.location) || '',
    mac: dev.mac || '',
  };
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/* ---------------------------- 扫码识别 ---------------------------- */

/** 扫一扫：先查台账是否已有这台机器，再解析条码 */
app.get('/api/scan/resolve', requireAuth, (req, res) => {
  const raw = String(req.query.code || '').trim();
  if (!raw) return res.status(400).json({ ok: false, error: '缺少扫码内容' });
  const dev = findDeviceByCode(raw);
  if (dev) {
    return res.json({
      ok: true,
      matched: true,
      device: summarize(dev),
      prefill: devicePrefill(dev),
      parsed: parseScanCode(raw),
      message: '该设备已在台账中：' + dev.hostname,
    });
  }
  const parsed = parseScanCode(raw);
  // 解析出序列号后，再按序列号找一次（条码里带 SN 但格式更复杂的情况）
  let bySerial = null;
  if (parsed.serial) {
    const found = Object.values(store.devices).find((d) => goodSerial(d).toLowerCase() === parsed.serial.toLowerCase());
    if (found) bySerial = found;
  }
  if (bySerial) {
    return res.json({
      ok: true, matched: true, device: summarize(bySerial), prefill: devicePrefill(bySerial),
      parsed, message: '按序列号匹配到台账中的设备：' + bySerial.hostname,
    });
  }
  const guess = {
    hostname: '',
    brand: parsed.brand || '',
    model: parsed.model || '',
    serial: parsed.serial || '',
    type: typeFromVendor(parsed.model + ' ' + parsed.brand),
    assetNo: '',
    status: '闲置',
  };
  res.json({
    ok: true, matched: false, parsed, prefill: guess,
    message: parsed.serial ? '已识别序列号 ' + parsed.serial : '未能自动识别，请手动填写',
  });
});

/** 扫码入库：建档（brand/model/serial 来自扫码或采集端已上报的硬件） */
app.post('/api/stockin', requirePerm('device.import'), (req, res) => {
  const b = req.body || {};
  const hostname = txt(b.hostname, 60) || ('未命名设备-' + String(Date.now()).slice(-6));
  const assetNo = txt(b.assetNo, 40) || nextAssetNo();
  const id = 'manual-' + crypto.randomBytes(6).toString('hex');
  const now = Date.now();

  const brand = txt(b.brand, 60);
  const model = txt(b.model, 80);
  const serial = txt(b.serial, 60);
  const device = {
    id,
    hostname,
    manual: true,
    createdAt: now,
    lastSeen: 0,
    hardware: {
      system: {
        manufacturer: brand,
        model: model || [brand, model].filter(Boolean).join(' '),
        serial,
        uuid: '',
        pcType: '',
        pcTypeText: txt(b.type, 20),
      },
      cpu: { model: txt(b.cpu, 120), cores: 0, threads: 0, mhz: 0, socket: '' },
      memory: { total: toGB(Number(b.memGB) || 0), slots: [], type: txt(b.memType, 20), speed: 0 },
      disks: Number(b.diskGB) > 0
        ? [{ model: '', size: toGB(Number(b.diskGB)), serial: '', interface: '', media: txt(b.diskType, 20) }]
        : [],
      volumes: [], gpu: [], motherboard: {}, bios: {}, network: [], monitors: [],
    },
    metrics: {},
    asset: {
      owner: txt(b.owner, 40),
      department: txt(b.department, 40),
      assetNo,
      status: txt(b.status, 20) || '闲置',
      location: txt(b.location, 80),
      phone: txt(b.phone, 30),
      type: txt(b.type, 20),
      notes: txt(b.notes, 500),
    },
    reportCount: 0,
    source: 'scan',
    scannedCode: txt(b.scanCode, 200),
  };
  store.devices[id] = device;
  store.save();
  const summary = summarize(device);
  broadcast({ type: 'update', device: summary });
  audit(req, 'stockin', { type: 'device', id, name: hostname },
    '扫码入库：' + [brand, model].filter(Boolean).join(' ') + (serial ? ' / SN ' + serial : '') + ' / 资产编号 ' + assetNo);
  res.json({ ok: true, device: summary, assetNo });
});

/* ---------------------------- 用户管理 ---------------------------- */

app.get('/api/users', requirePerm('user.manage'), (req, res) => {
  const sessions = aux.activeSessions();
  const online = {};
  for (const s of sessions) online[s.userId] = (online[s.userId] || 0) + 1;
  res.json({
    ok: true,
    users: aux.users.map((u) => Object.assign(publicUser(u), { onlineCount: online[u.id] || 0, pwd: undefined })),
  });
});

app.post('/api/users', requirePerm('user.manage'), (req, res) => {
  try {
    const b = req.body || {};
    const u = aux.createUser(b);
    audit(req, 'user_create', { type: 'user', id: u.id, name: u.username }, '角色：' + ((ROLES[u.role] || {}).name || u.role));
    res.json({ ok: true, user: publicUser(u) });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

app.get('/api/perms', requireAuth, (req, res) => {
  res.json({
    ok: true,
    perms: PERMS.map((p) => Object.assign({}, p, {
      roleDefault: (ROLE_PERMS[req.user.role] || []).indexOf(p.key) >= 0,
      mine: permsOf(req.user).indexOf(p.key) >= 0,
    })),
    roles: Object.values(ROLES).map((r) => ({ key: r.key, name: r.name, desc: r.desc, level: r.level, perms: ROLE_PERMS[r.key] || [] })),
  });
});

app.patch('/api/users/:id', requirePerm('user.manage'), (req, res) => {
  try {
    const before = aux.userById(req.params.id);
    if (!before) return res.status(404).json({ ok: false, error: '用户不存在' });
    const beforeGrants = (before.grants || []).slice();
    const beforeRole = before.role;
    const u = aux.updateUser(req.params.id, req.body || {});
    const bits = [];
    if ((req.body || {}).role && req.body.role !== before.role) bits.push('角色改为 ' + ((ROLES[req.body.role] || {}).name || req.body.role));
    if ((req.body || {}).password) bits.push('重置密码');
    if ((req.body || {}).enabled !== undefined) bits.push(req.body.enabled ? '启用账号' : '停用账号');
    if ((req.body || {}).name) bits.push('姓名 ' + u.name);
    audit(req, 'user_update', { type: 'user', id: u.id, name: u.username }, bits.join('，') || '更新资料');

    // 权限变化单独留痕，谁给谁开了什么权限一目了然
    if ((req.body || {}).grants !== undefined || beforeRole !== u.role) {
      const added = permsOf(u).filter((k) => permsOf({ role: beforeRole, grants: beforeGrants }).indexOf(k) < 0);
      const removed = permsOf({ role: beforeRole, grants: beforeGrants }).filter((k) => permsOf(u).indexOf(k) < 0);
      const pname = (k) => ((PERMS.find((p) => p.key === k) || {}).name || k);
      const detail = [
        added.length ? '授予：' + added.map(pname).join('、') : '',
        removed.length ? '收回：' + removed.map(pname).join('、') : '',
      ].filter(Boolean).join('；') || '无变化';
      audit(req, 'perm_update', { type: 'user', id: u.id, name: u.username },
        (u.name || u.username) + ' 权限调整 —— ' + detail);
    }
    res.json({ ok: true, user: publicUser(u) });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

app.delete('/api/users/:id', requirePerm('user.manage'), (req, res) => {
  try {
    if (req.params.id === req.user.id) throw new Error('不能删除当前登录的账号');
    const u = aux.userById(req.params.id);
    if (!u) return res.status(404).json({ ok: false, error: '用户不存在' });
    aux.deleteUser(u.id);
    audit(req, 'user_delete', { type: 'user', id: u.id, name: u.username }, '删除账号');
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

/* ---------------------------- 操作日志 ---------------------------- */

app.get('/api/logs', requirePerm('log.view'), (req, res) => {
  const r = aux.queryLogs({
    q: req.query.q, action: req.query.action, user: req.query.user,
    from: req.query.from, to: req.query.to,
    page: req.query.page, size: req.query.size,
  });
  res.json({ ok: true, ...r, actions: ACTIONS, users: aux.users.map((u) => ({ username: u.username, name: u.name })) });
});

app.get('/api/logs/export', requirePerm('log.view'), (req, res) => {
  const r = aux.queryLogs({ q: req.query.q, action: req.query.action, user: req.query.user, from: req.query.from, to: req.query.to, page: 1, size: 5000 });
  const head = ['时间', '操作人', '账号', '角色', '操作', '对象', '详情', 'IP'];
  const lines = [head.join(',')];
  for (const row of r.rows.slice().reverse()) {
    lines.push([
      fmtTime(row.at), row.name || '', row.username || '',
      (ROLES[row.role] || {}).name || row.role || '',
      row.actionName || row.action, row.targetName || '',
      row.detail || '', row.ip || '',
    ].map(csvCell).join(','));
  }
  audit(req, 'export', { type: 'log', name: '操作日志' }, '导出 ' + (lines.length - 1) + ' 条');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="audit-log-' + Date.now() + '.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
});

/* ---------------------------- 领用 / 借用单 ---------------------------- */

app.get('/api/forms', requireAuth, (req, res) => {
  let rows = aux.listForms();
  const st = String(req.query.status || '');
  const tp = String(req.query.type || '');
  const q = String(req.query.q || '').toLowerCase();
  if (st) rows = rows.filter((f) => f.status === st);
  if (tp) rows = rows.filter((f) => f.type === tp);
  if (q) rows = rows.filter((f) => [f.no, f.applicant, f.department, (f.items || []).map((i) => i.hostname).join(' ')].join(' ').toLowerCase().includes(q));
  res.json({ ok: true, forms: rows });
});

app.get('/api/forms/:id', requireAuth, (req, res) => {
  const f = aux.getForm(req.params.id);
  if (!f) return res.status(404).json({ ok: false, error: '单据不存在' });
  res.json({ ok: true, form: f });
});

app.post('/api/forms', requirePerm('form.create'), (req, res) => {
  try {
    const b = req.body || {};
    const type = b.type === 'borrow' ? 'borrow' : 'receive';
    const applicant = txt(b.applicant, 40);
    if (!applicant) return res.status(400).json({ ok: false, error: '请填写领用人 / 借用人' });
    const ids = Array.isArray(b.deviceIds) ? b.deviceIds : [];
    if (!ids.length) return res.status(400).json({ ok: false, error: '请至少选择一台设备' });
    const items = [];
    for (const id of ids) {
      const dev = store.get(id);
      if (dev) items.push(itemSnapshot(dev));
    }
    if (!items.length) return res.status(400).json({ ok: false, error: '所选设备不存在' });
    const days = Math.max(0, Math.min(3650, Number(b.borrowDays) || 0));
    const f = aux.createForm({
      type,
      title: type === 'borrow' ? '设备借用单' : '设备领用单',
      applicant,
      department: txt(b.department, 40),
      phone: txt(b.phone, 30),
      reason: txt(b.reason, 200),
      borrowDays: days,
      expectReturn: type === 'borrow' && days ? Date.now() + days * 86400000 : 0,
      note: txt(b.note, 300),
      keeper: txt(b.keeper, 40),
      items,
      createdBy: req.user.username,
      createdByName: req.user.name,
      createdByRole: req.user.role,
    });
    audit(req, 'form_create', { type: 'form', id: f.id, name: f.no },
      f.title + ' · ' + applicant + ' · ' + items.length + ' 台设备');
    res.json({ ok: true, form: f });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

/** 签署：纸质单可只登记"已签字"，电子签署传签名图片 */
app.post('/api/forms/:id/sign', requirePerm('form.sign'), (req, res) => {
  try {
    const f = aux.getForm(req.params.id);
    if (!f) return res.status(404).json({ ok: false, error: '单据不存在' });
    if (f.status === 'void') return res.status(400).json({ ok: false, error: '单据已作废' });
    const b = req.body || {};
    const role = ['applicant', 'keeper', 'manager'].includes(b.role) ? b.role : '';
    if (!role) return res.status(400).json({ ok: false, error: '签署角色无效' });
    const name = txt(b.name, 40) || (role === 'applicant' ? f.applicant : req.user.name);
    let file = '';
    if (b.dataUrl) file = aux.saveSignature(f.id + '-' + role + '-' + Date.now(), b.dataUrl);
    else if (b.useOwnSignature) {
      const me = aux.userById(req.user.id);
      if (me && me.signature) file = me.signature;
    }
    f.signatures = f.signatures || {};
    f.signatures[role] = {
      name, file, at: Date.now(),
      by: req.user.username, byName: req.user.name,
      mode: file ? 'electronic' : 'paper',
      note: txt(b.note, 120),
    };
    const hasApplicant = !!f.signatures.applicant;
    const hasKeeper = !!f.signatures.keeper;
    if (hasApplicant && hasKeeper && f.status === 'pending') {
      f.status = 'signed';
      f.signedAt = Date.now();
      // 生效：写回设备使用人 / 状态，并留下流转记录
      for (const it of f.items || []) {
        const dev = store.get(it.id);
        if (!dev) continue;
        const from = (dev.asset && dev.asset.owner) || '';
        dev.asset = dev.asset || {};
        dev.asset.owner = f.applicant;
        if (f.department) dev.asset.department = f.department;
        if (f.phone) dev.asset.phone = f.phone;
        dev.asset.status = f.type === 'borrow' ? '借用中' : '在用';
        if (!dev.asset.assetNo && it.assetNo) dev.asset.assetNo = it.assetNo;
        pushUsage(dev, {
          action: f.type === 'borrow' ? 'borrow' : 'assign',
          from, to: f.applicant,
          department: dev.asset.department || '',
          location: dev.asset.location || '',
          by: req.user.name || '系统',
          note: (f.type === 'borrow' ? '借用' : '领用') + '（单据 ' + f.no + '）',
          formId: f.id,
        });
        broadcast({ type: 'update', device: summarize(dev) });
      }
      store.save();
    }
    aux.save();
    audit(req, 'form_sign', { type: 'form', id: f.id, name: f.no },
      '签署方：' + (role === 'applicant' ? '领用人' : role === 'keeper' ? '资产管理员' : '部门负责人') + ' · ' + name + (file ? '（电子签名）' : '（纸质签名登记）'));
    res.json({ ok: true, form: f });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

app.post('/api/forms/:id/void', requirePerm('form.void'), (req, res) => {
  const f = aux.getForm(req.params.id);
  if (!f) return res.status(404).json({ ok: false, error: '单据不存在' });
  f.status = 'void';
  f.voidAt = Date.now();
  f.voidBy = req.user.name;
  aux.save();
  audit(req, 'form_void', { type: 'form', id: f.id, name: f.no }, '作废单据');
  res.json({ ok: true, form: f });
});

/** 归还：设备退回资产池，状态改备用，使用人清空，写流转记录 */
app.post('/api/forms/:id/return', requirePerm('form.return'), (req, res) => {
  const f = aux.getForm(req.params.id);
  if (!f) return res.status(404).json({ ok: false, error: '单据不存在' });
  if (f.status !== 'signed') return res.status(400).json({ ok: false, error: '仅已生效单据可归还' });
  const b = req.body || {};
  const itemId = String(b.itemId || '');
  const backTo = txt(b.backTo, 40) || ''; // 可选：归还至某位保管人，默认回资产池
  const targets = itemId ? (f.items || []).filter((i) => i.id === itemId) : (f.items || []);
  if (!targets.length) return res.status(400).json({ ok: false, error: '单据中没有该设备' });
  let done = 0;
  for (const it of targets) {
    const dev = store.get(it.id);
    if (!dev) continue;
    const from = (dev.asset && dev.asset.owner) || '';
    dev.asset = dev.asset || {};
    dev.asset.owner = backTo;
    dev.asset.status = backTo ? '在用' : '备用';
    pushUsage(dev, {
      action: 'return',
      from,
      to: backTo || '资产池（备用）',
      department: dev.asset.department || '',
      location: dev.asset.location || '',
      by: req.user.name || '系统',
      note: '归还（单据 ' + f.no + '）',
      formId: f.id,
    });
    broadcast({ type: 'update', device: summarize(dev) });
    done++;
  }
  store.save();
  // 单据内全部设备均已归还 → 单据关闭
  const allBack = (f.items || []).every((i) => {
    const dev = store.get(i.id);
    return !dev || !dev.asset || !dev.asset.owner || dev.asset.owner !== f.applicant;
  });
  if (!itemId && allBack) { f.status = 'returned'; f.returnedAt = Date.now(); }
  else if (!itemId) { f.returnedAt = Date.now(); f.partialReturned = true; }
  aux.save();
  audit(req, 'form_return', { type: 'form', id: f.id, name: f.no },
    '归还 ' + done + ' 台设备' + (backTo ? '，转由 ' + backTo + ' 保管' : '，退回资产池'));
  res.json({ ok: true, form: f });
});

app.delete('/api/forms/:id', requirePerm('form.delete'), (req, res) => {
  const f = aux.getForm(req.params.id);
  if (!f) return res.status(404).json({ ok: false, error: '单据不存在' });
  aux.deleteForm(f.id);
  audit(req, 'form_delete', { type: 'form', id: f.id, name: f.no }, '删除单据');
  res.json({ ok: true });
});

/* ---------------------------- 扫码盘点 ---------------------------- */

function stocktakeStats(st) {
  const ids = st.items || [];
  const marked = Object.keys(st.marks || {}).length;
  return {
    expected: ids.length,
    marked,
    missing: Math.max(0, ids.length - marked),
    extra: (st.extra || []).length,
    percent: ids.length ? Math.round((marked / ids.length) * 100) : 0,
  };
}

app.get('/api/stocktakes', requireAuth, (req, res) => {
  res.json({
    ok: true,
    stocktakes: aux.listStocktakes().map((s) => ({
      id: s.id, name: s.name, scope: s.scope, status: s.status,
      createdAt: s.createdAt, finishedAt: s.finishedAt, createdByName: s.createdByName,
      stats: stocktakeStats(s),
    })),
  });
});

app.post('/api/stocktakes', requirePerm('stocktake.manage'), (req, res) => {
  const b = req.body || {};
  const name = txt(b.name, 60) || ('盘点 ' + fmtTime(Date.now()));
  const scope = b.scope && b.scope.type ? b.scope : { type: 'all', value: '' };
  let list = Object.values(store.devices);
  if (scope.type === 'department') list = list.filter((d) => ((d.asset && d.asset.department) || '') === scope.value);
  else if (scope.type === 'location') list = list.filter((d) => (((d.asset && d.asset.location) || '').indexOf(scope.value) >= 0));
  else if (scope.type === 'type') list = list.filter((d) => summarize(d).deviceTypeKey === scope.value);
  if (!list.length) return res.status(400).json({ ok: false, error: '该范围内没有设备' });

  const st = aux.createStocktake({
    name,
    scope,
    note: txt(b.note, 200),
    items: list.map((d) => d.id),
    itemsSnapshot: list.map(itemSnapshot),
    createdBy: req.user.username,
    createdByName: req.user.name,
  });
  audit(req, 'stocktake_create', { type: 'stocktake', id: st.id, name },
    '范围：' + (scope.type === 'all' ? '全部设备' : scope.value) + ' · 应盘 ' + list.length + ' 台');
  res.json({ ok: true, stocktake: st });
});

app.get('/api/stocktakes/:id', requireAuth, (req, res) => {
  const st = aux.getStocktake(req.params.id);
  if (!st) return res.status(404).json({ ok: false, error: '盘点任务不存在' });
  const items = (st.items || []).map((id) => {
    const dev = store.get(id);
    const snap = (st.itemsSnapshot || []).find((s) => s.id === id) || {};
    const mk = (st.marks || {})[id] || null;
    return {
      id,
      hostname: (dev && dev.hostname) || snap.hostname || '(已删除)',
      assetNo: (dev && dev.asset && dev.asset.assetNo) || snap.assetNo || '',
      owner: (dev && dev.asset && dev.asset.owner) || snap.owner || '',
      department: (dev && dev.asset && dev.asset.department) || snap.department || '',
      type: (dev && summarize(dev).deviceType) || snap.type || '',
      missing: !dev,
      marked: !!mk,
      markedAt: mk ? mk.at : 0,
      markedBy: mk ? mk.byName : '',
    };
  });
  items.sort((a, b) => (a.marked === b.marked ? a.hostname.localeCompare(b.hostname) : a.marked ? -1 : 1));
  res.json({ ok: true, stocktake: st, stats: stocktakeStats(st), items });
});

app.post('/api/stocktakes/:id/scan', requirePerm('stocktake.manage'), (req, res) => {
  const st = aux.getStocktake(req.params.id);
  if (!st) return res.status(404).json({ ok: false, error: '盘点任务不存在' });
  if (st.status !== 'running') return res.status(400).json({ ok: false, error: '该盘点已结束' });
  const code = String((req.body || {}).code || '').trim();
  if (!code) return res.status(400).json({ ok: false, error: '扫码内容为空' });
  const dev = findDeviceByCode(code);
  if (!dev) {
    st.extra = st.extra || [];
    st.extra.push({ code, at: Date.now(), by: req.user.username, byName: req.user.name });
    aux.save();
    audit(req, 'stocktake_scan', { type: 'stocktake', id: st.id, name: st.name }, '扫到账外设备：' + code);
    return res.json({ ok: true, result: 'extra', message: '台账中没有这个编码', extraCount: st.extra.length });
  }
  if (!(st.items || []).includes(dev.id)) {
    st.extra = st.extra || [];
    if (!st.extra.some((e) => e.code === dev.id)) {
      st.extra.push({ code: dev.hostname + '（' + dev.id + '）', at: Date.now(), by: req.user.username, byName: req.user.name, deviceId: dev.id });
      aux.save();
    }
    audit(req, 'stocktake_scan', { type: 'stocktake', id: st.id, name: st.name }, '扫到账外设备：' + dev.hostname);
    return res.json({ ok: true, result: 'extra', device: summarize(dev), message: '该设备不在本次盘点范围内', extraCount: st.extra.length });
  }
  const already = !!(st.marks || {})[dev.id];
  st.marks = st.marks || {};
  st.marks[dev.id] = { at: Date.now(), by: req.user.username, byName: req.user.name };
  aux.save();
  audit(req, 'stocktake_scan', { type: 'stocktake', id: st.id, name: st.name },
    (already ? '重复扫到 ' : '盘点 ') + dev.hostname);
  res.json({
    ok: true, result: already ? 'duplicate' : 'marked', device: summarize(dev),
    message: already ? '该设备刚才已经盘过（' + fmtTime(st.marks[dev.id].at) + '）' : '盘点成功：' + dev.hostname,
    stats: stocktakeStats(st),
  });
});

app.post('/api/stocktakes/:id/unmark', requirePerm('stocktake.manage'), (req, res) => {
  const st = aux.getStocktake(req.params.id);
  if (!st) return res.status(404).json({ ok: false, error: '盘点任务不存在' });
  const id = String((req.body || {}).deviceId || '');
  if (st.marks && st.marks[id]) { delete st.marks[id]; aux.save(); }
  res.json({ ok: true, stats: stocktakeStats(st) });
});

app.post('/api/stocktakes/:id/finish', requirePerm('stocktake.manage'), (req, res) => {
  const st = aux.getStocktake(req.params.id);
  if (!st) return res.status(404).json({ ok: false, error: '盘点任务不存在' });
  st.status = 'done';
  st.finishedAt = Date.now();
  st.summary = stocktakeStats(st);
  st.finishedBy = req.user.name;
  aux.save();
  audit(req, 'stocktake_finish', { type: 'stocktake', id: st.id, name: st.name },
    '应盘 ' + st.summary.expected + '，已盘 ' + st.summary.marked + '，未盘 ' + st.summary.missing + '，账外 ' + st.summary.extra);
  res.json({ ok: true, stocktake: st });
});

app.delete('/api/stocktakes/:id', requirePerm('stocktake.delete'), (req, res) => {
  const st = aux.getStocktake(req.params.id);
  if (!st) return res.status(404).json({ ok: false, error: '盘点任务不存在' });
  aux.deleteStocktake(st.id);
  audit(req, 'stocktake_delete', { type: 'stocktake', id: st.id, name: st.name }, '删除盘点任务');
  res.json({ ok: true });
});

app.get('/api/stocktakes/:id/export', requireAuth, (req, res) => {
  const st = aux.getStocktake(req.params.id);
  if (!st) return res.status(404).json({ ok: false, error: '盘点任务不存在' });
  const lines = [['设备名称', '资产编号', '使用人', '部门', '状态', '盘点时间', '盘点人'].join(',')];
  for (const id of st.items || []) {
    const dev = store.get(id);
    const snap = (st.itemsSnapshot || []).find((s) => s.id === id) || {};
    const mk = (st.marks || {})[id];
    const row = [
      (dev && dev.hostname) || snap.hostname || '',
      (dev && dev.asset && dev.asset.assetNo) || snap.assetNo || '',
      (dev && dev.asset && dev.asset.owner) || snap.owner || '',
      (dev && dev.asset && dev.asset.department) || snap.department || '',
      mk ? '已盘' : '未盘',
      mk ? fmtTime(mk.at) : '',
      mk ? mk.byName : '',
    ];
    lines.push(row.map(csvCell).join(','));
  }
  for (const e of st.extra || []) {
    lines.push([e.code, '', '', '', '账外设备', fmtTime(e.at), e.byName].map(csvCell).join(','));
  }
  audit(req, 'export', { type: 'stocktake', id: st.id, name: st.name }, '导出盘点结果');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="stocktake-' + st.id + '.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
});

/* ==================================================================
 *  设备耗材
 * ================================================================== */
app.get('/api/devices/export', requirePerm('device.export'), (req, res) => {
  const lines = [['资产名称', '资产编号', '品牌/型号', '序列号', '分类', '使用人', '使用部门', '状态', '存放位置', '采购价(元)', '入账日期', '备注'].join(',')];
  for (const dev of Object.values(store.devices)) {
    const a = dev.asset || {};
    const hw = dev.hardware || {};
    lines.push([
      dev.hostname || '',
      a.assetNo || '',
      [a.vendor || hw.system && hw.system.manufacturer, a.model || hw.system && hw.system.model].filter(Boolean).join(' '),
      goodSerial(dev),
      dev.deviceType || a.type || '',
      a.owner || '',
      a.department || '',
      a.status || '在用',
      a.location || '',
      a.price || '',
      a.purchaseDate || '',
      a.notes || '',
    ].map(csvCell).join(','));
  }
  audit(req, 'export', { type: 'devices' }, '导出资产清单');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="assets.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
});

app.get('/api/consumables', requirePerm('printer.view'), (req, res) => {
  const rows = aux.listConsumables().slice().sort((a, b) => b.createdAt - a.createdAt);
  res.json({ ok: true, rows });
});

app.post('/api/consumables', requirePerm('printer.manage'), (req, res) => {
  try {
    const row = aux.createConsumable(req.body || {});
    audit(req, 'consumable_create', { type: 'consumable', id: row.id, name: row.name }, '新增耗材 ' + row.name);
    res.json({ ok: true, row });
  } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});

app.patch('/api/consumables/:id', requirePerm('printer.manage'), (req, res) => {
  const c = aux.getConsumable(req.params.id);
  if (!c) return res.status(404).json({ ok: false, error: '耗材不存在' });
  try {
    const row = aux.updateConsumable(c.id, req.body || {});
    audit(req, 'consumable_update', { type: 'consumable', id: row.id, name: row.name }, '修改耗材 ' + row.name);
    res.json({ ok: true, row });
  } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});

app.post('/api/consumables/:id/take', requirePerm('printer.manage'), (req, res) => {
  const c = aux.getConsumable(req.params.id);
  if (!c) return res.status(404).json({ ok: false, error: '耗材不存在' });
  try {
    const row = aux.takeConsumable(c.id, req.body || {});
    audit(req, 'consumable_take', { type: 'consumable', id: c.id, name: c.name },
      '领用 ' + (req.body.taker || '?') + ' × ' + (req.body.qty || 1) + ' ' + (c.unit || ''));
    res.json({ ok: true, row });
  } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});

app.post('/api/consumables/:id/restore', requirePerm('printer.manage'), (req, res) => {
  const c = aux.getConsumable(req.params.id);
  if (!c) return res.status(404).json({ ok: false, error: '耗材不存在' });
  try {
    const row = aux.restoreConsumable(c.id, req.body || {});
    audit(req, 'consumable_update', { type: 'consumable', id: c.id, name: c.name },
      '归还入库 ' + (req.body.qty || 0) + ' ' + (c.unit || ''));
    res.json({ ok: true, row });
  } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});

app.delete('/api/consumables/:id', requirePerm('printer.manage'), (req, res) => {
  const c = aux.getConsumable(req.params.id);
  if (!c) return res.status(404).json({ ok: false, error: '耗材不存在' });
  aux.deleteConsumable(c.id);
  audit(req, 'consumable_delete', { type: 'consumable', id: c.id, name: c.name }, '删除耗材 ' + c.name);
  res.json({ ok: true });
});

app.get('/api/consumables/export', requirePerm('printer.view'), (req, res) => {
  const lines = [['耗材名称', '类别', '颜色', '品牌', '型号', '单位', '数量', '告警库存', '单价(元)', '金额(元)', '使用部门', '入库/购入日期', '备注'].join(',')];
  let total = 0;
  for (const c of aux.listConsumables()) {
    const amount = (Number(c.price) || 0) * (Number(c.qty) || 0);
    total += amount;
    lines.push([c.name, c.category || '', c.color || '', c.brand, c.model, c.unit, c.qty, c.warnQty, c.price, amount.toFixed(2), c.dept, c.inDate, c.note].map(csvCell).join(','));
  }
  lines.push(['合计', '', '', '', '', '', '', '', '', total.toFixed(2), '', '', ''].map(csvCell).join(','));
  audit(req, 'export', { type: 'consumables' }, '导出耗材清单');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="consumables.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
});

/* ==================================================================
 *  设备预算
 * ================================================================== */
app.get('/api/budgets', requireAuth, (req, res) => {
  const budgets = aux.getBudgets();
  // 资产支出：设备 asset.price 按 asset.purchaseDate 年份汇总
  const assetSpend = {};   // year -> amount
  const assetCount = {};
  for (const dev of Object.values(store.devices)) {
    const a = dev.asset || {};
    const y = String(a.purchaseDate || '').slice(0, 4);
    const p = Number(a.price) || 0;
    if (y && /^\d{4}$/.test(y) && p > 0) {
      assetSpend[y] = (assetSpend[y] || 0) + p;
      assetCount[y] = (assetCount[y] || 0) + 1;
    }
  }
  // 耗材支出：入库数量×单价 按入库日期年份汇总
  const consSpend = {};
  for (const c of aux.listConsumables()) {
    const y = String(c.inDate || '').slice(0, 4);
    const p = (Number(c.price) || 0) * (Number(c.qty) || 0);
    if (y && /^\d{4}$/.test(y) && p > 0) consSpend[y] = (consSpend[y] || 0) + p;
  }
  const years = {};
  for (const y of new Set([].concat(Object.keys(budgets), Object.keys(assetSpend), Object.keys(consSpend), [String(new Date().getFullYear())]))) {
    years[y] = {
      year: Number(y),
      assetBudget: Number((budgets[y] || {}).asset) || 0,
      consumableBudget: Number((budgets[y] || {}).consumable) || 0,
      assetSpend: +(assetSpend[y] || 0).toFixed(2),
      consumableSpend: +(consSpend[y] || 0).toFixed(2),
      assetCount: assetCount[y] || 0,
    };
  }
  const rows = Object.values(years).sort((a, b) => b.year - a.year).map((r) => {
    r.totalSpend = +(r.assetSpend + r.consumableSpend).toFixed(2);
    r.totalBudget = r.assetBudget + r.consumableBudget;
    r.balance = +(r.totalBudget - r.totalSpend).toFixed(2);
    return r;
  });
  res.json({ ok: true, rows, thisYear: String(new Date().getFullYear()) });
});

app.post('/api/budgets', requirePerm('budget.edit'), (req, res) => {
  const { year, asset, consumable } = req.body || {};
  if (!year || !/^\d{4}$/.test(String(year))) return res.status(400).json({ ok: false, error: '年份无效' });
  const row = aux.setBudget(year, { asset, consumable });
  audit(req, 'budget_update', { type: 'budget', id: String(year), name: year + ' 年度预算' },
    '编辑 ' + year + ' 年预算：资产 ' + (row.asset || 0) + ' 元 / 耗材 ' + (row.consumable || 0) + ' 元');
  res.json({ ok: true, row });
});

};
