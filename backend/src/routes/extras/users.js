'use strict';
module.exports = function mount(ctx) {
  const {
    app, fs, crypto, config, store, aux, ROLES, ACTIONS, PERMS, ROLE_PERMS, permsOf, hasPerm,
    requireAuth, requireWrite, requireRole, requirePerm, audit, summarize, txt, toGB, fmtTime,
    publicUser, broadcast, pushUsage, goodSerial, nextAssetNo, findDeviceByCode,
    parseScanCode, typeFromVendor, devicePrefill, itemSnapshot, csvCell,
  } = ctx;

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
};
