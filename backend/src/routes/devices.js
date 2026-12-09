'use strict';
/** 设备资产：列表/详情/录入/编辑/转交/二维码/公开链接/删除/回库 */
const crypto = require('crypto');
const QRCode = require('qrcode');
const { toGB, txt } = require('../lib/text');

module.exports = function mount(ctx) {
  const { app, config, store, requireAuth, requirePerm, audit, broadcast,
    summarize, pushUsage, buildStats, hasPerm, ONLINE_TIMEOUT_MS } = ctx;
  const { ensurePublicToken, publicBase } = require('../services/public-page')({ config, store });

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

app.delete('/api/devices/:id', requirePerm('device.delete'), (req, res) => {
  const dev = store.get(req.params.id);
  const ok = store.remove(req.params.id);
  if (ok) broadcast({ type: 'removed', id: req.params.id });
  if (ok) audit(req, 'device_delete', { type: 'device', id: req.params.id, name: (dev && dev.hostname) || '' }, '删除设备档案');
  res.json({ ok });
});

app.get('/api/stats', requireAuth, (req, res) => res.json({ ok: true, stats: buildStats() }));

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


};
