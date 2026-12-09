'use strict';
/** 统计、分类/状态/部门/位置字典 */
module.exports = function mount(ctx) {
  const { app, store, config, saveConfigFile, requireAuth, requirePerm, audit, broadcast } = ctx;
  const { mergedOptions, deviceDepartments, deviceLocations } = require('../services/options')({ store, config });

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


};
