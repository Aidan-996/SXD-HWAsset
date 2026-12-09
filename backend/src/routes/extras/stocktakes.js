'use strict';
module.exports = function mount(ctx) {
  const {
    app, fs, crypto, config, store, aux, ROLES, ACTIONS, PERMS, ROLE_PERMS, permsOf, hasPerm,
    requireAuth, requireWrite, requireRole, requirePerm, audit, summarize, txt, toGB, fmtTime,
    publicUser, broadcast, pushUsage, goodSerial, nextAssetNo, findDeviceByCode,
    parseScanCode, typeFromVendor, devicePrefill, itemSnapshot, csvCell,
  } = ctx;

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
};
