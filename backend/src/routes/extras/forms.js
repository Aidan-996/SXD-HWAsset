'use strict';
module.exports = function mount(ctx) {
  const {
    app, fs, crypto, config, store, aux, ROLES, ACTIONS, PERMS, ROLE_PERMS, permsOf, hasPerm,
    requireAuth, requireWrite, requireRole, requirePerm, audit, summarize, txt, toGB, fmtTime,
    publicUser, broadcast, pushUsage, goodSerial, nextAssetNo, findDeviceByCode,
    parseScanCode, typeFromVendor, devicePrefill, itemSnapshot, csvCell,
  } = ctx;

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
};
