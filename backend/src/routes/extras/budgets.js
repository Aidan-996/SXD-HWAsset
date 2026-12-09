'use strict';
module.exports = function mount(ctx) {
  const {
    app, fs, crypto, config, store, aux, ROLES, ACTIONS, PERMS, ROLE_PERMS, permsOf, hasPerm,
    requireAuth, requireWrite, requireRole, requirePerm, audit, summarize, txt, toGB, fmtTime,
    publicUser, broadcast, pushUsage, goodSerial, nextAssetNo, findDeviceByCode,
    parseScanCode, typeFromVendor, devicePrefill, itemSnapshot, csvCell,
  } = ctx;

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
