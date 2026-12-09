'use strict';
module.exports = function mount(ctx) {
  const {
    app, fs, crypto, config, store, aux, ROLES, ACTIONS, PERMS, ROLE_PERMS, permsOf, hasPerm,
    requireAuth, requireWrite, requireRole, requirePerm, audit, summarize, txt, toGB, fmtTime,
    publicUser, broadcast, pushUsage, goodSerial, nextAssetNo, findDeviceByCode,
    parseScanCode, typeFromVendor, devicePrefill, itemSnapshot, csvCell,
  } = ctx;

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
};
