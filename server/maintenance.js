'use strict';
/**
 * 维修 / 保养记录
 * - 数据独立存 data/maintenance.json，备份时随 data 目录一起打包
 * - 登记时间由服务器自动写入（Date.now()），前端只读展示，不可篡改
 * - 权限：repair.view 查看 / repair.create 登记 / repair.manage 删除
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = function mountMaintenance(ctx) {
  const { app, store, requireAuth, requirePerm, audit, broadcast } = ctx;
  const FILE = path.join((ctx.dirs && ctx.dirs.data) || path.resolve(__dirname, '..', 'data'), 'maintenance.json');

  const TYPES = { repair: '维修', maintain: '保养' };
  const CATEGORIES = {
    repair: ['硬件故障', '系统/软件', '网络问题', '外设故障', '其他'],
    maintain: ['清洁除尘', '系统优化', '更换耗材', '硬件检测', '其他'],
  };

  let db = { records: [] };
  try {
    if (fs.existsSync(FILE)) db = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!Array.isArray(db.records)) db.records = [];
    // 兼容历史数据：时间统一成数字，避免旧版本写入字符串导致排序 / 统计异常
    for (const r of db.records) {
      r.at = Number(r.at) || Number(r.createdAt) || 0;
      r.cost = Number(r.cost) || 0;
    }
  } catch (e) {
    console.error('维修保养数据读取失败：' + e.message);
    try { fs.copyFileSync(FILE, FILE + '.broken-' + Date.now()); } catch (_) {}
    db = { records: [] };
  }

  let saveTimer = null;
  function writeNow() {
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      const tmp = FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db, null, 1), 'utf8');
      fs.renameSync(tmp, FILE);   // 原子替换，写一半断电也不会毁掉整个文件
    } catch (e) {
      console.error('维修保养数据保存失败：' + e.message);
    }
  }
  function save() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      writeNow();
    }, 200);
  }
  /* 进程退出前落盘，避免最后 200ms 内的登记丢失 */
  process.on('exit', () => {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    writeNow();
  });

  const s = (v, n) => String(v === undefined || v === null ? '' : v).trim().slice(0, n || 200);
  const publicRec = (r) => ({
    id: r.id,
    deviceId: r.deviceId,
    hostname: r.hostname,
    type: r.type,
    typeName: TYPES[r.type] || r.type,
    category: r.category,
    title: r.title,
    detail: r.detail,
    result: r.result,
    cost: r.cost,
    vendor: r.vendor,
    operator: r.operator,
    at: r.at,
    createdAt: r.createdAt,
    by: r.by,
  });

  function deviceOf(id) {
    return (store.devices || {})[id] || null;
  }

  /* ---------------- 统计 ---------------- */
  function stats(list) {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const month = list.filter((r) => r.at >= monthStart);
    const cost = month.reduce((sum, r) => sum + (Number(r.cost) || 0), 0);
    const d30 = Date.now() - 30 * 86400000;
    return {
      total: list.length,
      repair: list.filter((r) => r.type === 'repair').length,
      maintain: list.filter((r) => r.type === 'maintain').length,
      monthRepair: month.filter((r) => r.type === 'repair').length,
      monthMaintain: month.filter((r) => r.type === 'maintain').length,
      monthCost: Math.round(cost * 100) / 100,
      last30: list.filter((r) => r.at >= d30).length,
      devices: new Set(list.map((r) => r.deviceId)).size,
    };
  }

  /* ---------------- 列表 ---------------- */
  app.get('/api/maintenance', requireAuth, requirePerm('repair.view'), (req, res) => {
    const deviceId = s(req.query.deviceId, 64);
    const type = s(req.query.type, 20);
    const q = s(req.query.q, 60).toLowerCase();
    const size = Math.max(1, Math.min(500, Number(req.query.size) || 200));
    let list = db.records.slice();
    if (deviceId) list = list.filter((r) => r.deviceId === deviceId);
    if (type === 'repair' || type === 'maintain') list = list.filter((r) => r.type === type);
    if (q) {
      list = list.filter((r) => [r.hostname, r.title, r.detail, r.result, r.operator, r.vendor, r.category]
        .join(' ').toLowerCase().includes(q));
    }
    list.sort((a, b) => b.at - a.at);
    res.json({
      ok: true,
      records: list.slice(0, size).map(publicRec),
      stats: stats(db.records),
      types: TYPES,
      categories: CATEGORIES,
    });
  });

  /* ---------------- 登记（时间取服务器当前时间） ---------------- */
  app.post('/api/maintenance', requireAuth, requirePerm('repair.create'), (req, res) => {
    const b = req.body || {};
    const deviceId = s(b.deviceId, 64);
    if (!deviceId) return res.status(400).json({ ok: false, error: '请先选择要登记维修 / 保养的电脑' });
    const dev = deviceOf(deviceId);
    if (!dev) return res.status(400).json({ ok: false, error: '设备不存在或已被删除' });
    const type = b.type === 'maintain' ? 'maintain' : 'repair';
    const title = s(b.title, 120);
    if (!title) return res.status(400).json({ ok: false, error: '请填写' + (type === 'repair' ? '故障现象' : '保养内容') });
    const costNum = Number(b.cost);
    const rec = {
      id: crypto.randomBytes(8).toString('hex'),
      deviceId,
      hostname: s(dev.hostname, 80) || deviceId,
      type,
      category: s(b.category, 30) || (type === 'repair' ? '其他' : '其他'),
      title,
      detail: s(b.detail, 1000),
      result: s(b.result, 500),
      cost: Number.isFinite(costNum) ? Math.max(0, Math.round(costNum * 100) / 100) : 0,
      vendor: s(b.vendor, 80),
      operator: s(b.operator, 40) || (req.user && (req.user.name || req.user.username)) || '',
      at: Date.now(),
      createdAt: Date.now(),
      by: (req.user && req.user.username) || '',
    };
    db.records.push(rec);
    if (db.records.length > 20000) db.records = db.records.slice(-20000);
    save();
    try {
      audit(req, 'repair_create', { type: 'device', id: deviceId, name: rec.hostname },
        TYPES[type] + '登记：' + title + (rec.cost ? '（费用 ¥' + rec.cost + '）' : ''));
    } catch (_) {}
    try { broadcast({ type: 'devices' }); } catch (_) {}
    res.json({ ok: true, record: publicRec(rec), stats: stats(db.records) });
  });

  /* ---------------- 删除（仅管理员 / 被授权者） ---------------- */
  app.delete('/api/maintenance/:id', requireAuth, requirePerm('repair.manage'), (req, res) => {
    const id = s(req.params.id, 64);
    const i = db.records.findIndex((r) => r.id === id);
    if (i < 0) return res.status(404).json({ ok: false, error: '记录不存在或已删除' });
    const r = db.records.splice(i, 1)[0];
    save();
    try {
      audit(req, 'repair_delete', { type: 'device', id: r.deviceId, name: r.hostname }, '删除' + (TYPES[r.type] || '') + '记录：' + r.title);
    } catch (_) {}
    res.json({ ok: true, stats: stats(db.records) });
  });

  /* ---------------- 某台设备的记录（设备详情页用） ---------------- */
  app.get('/api/maintenance/device/:id', requireAuth, requirePerm('repair.view'), (req, res) => {
    const id = s(req.params.id, 64);
    const list = db.records.filter((r) => r.deviceId === id).sort((a, b) => b.at - a.at);
    res.json({ ok: true, records: list.map(publicRec), stats: stats(list) });
  });
};
