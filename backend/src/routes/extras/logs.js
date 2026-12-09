'use strict';
module.exports = function mount(ctx) {
  const {
    app, fs, crypto, config, store, aux, ROLES, ACTIONS, PERMS, ROLE_PERMS, permsOf, hasPerm,
    requireAuth, requireWrite, requireRole, requirePerm, audit, summarize, txt, toGB, fmtTime,
    publicUser, broadcast, pushUsage, goodSerial, nextAssetNo, findDeviceByCode,
    parseScanCode, typeFromVendor, devicePrefill, itemSnapshot, csvCell,
  } = ctx;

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
};
