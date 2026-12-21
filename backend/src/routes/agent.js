'use strict';
const fs = require('fs');
const path = require('path');
/** 采集端上报与心跳 */
module.exports = function mount(ctx) {
  const { app, config, store, aux, alertMod, broadcast, summarize, pushUsage, presence } = ctx;

  const addLogSys = (action, target, targetName, detail) => {
    try {
      aux.addLog({ userId: 'system', username: 'system', name: '系统', role: 'admin',
        action, targetType: 'device', targetId: target || '', targetName: targetName || '', detail, ip: '' });
    } catch (_) {}
  };

/* 采集端上报 */
app.post('/api/report', (req, res) => {
  const token = req.headers['x-agent-token'] || req.query.token;
  if (!config.agentToken || token !== config.agentToken) {
    return res.status(403).json({ ok: false, error: '采集端密钥无效' });
  }
  try {
    const body = req.body || {};
    const reportId = String(body.id || '').trim();
    // 设备 ID 会直接当对象键用，必须限定字符集与长度（心跳接口本来就有同样的校验）
    if (!/^[A-Za-z0-9_\-]{1,64}$/.test(reportId)) {
      return res.status(400).json({ ok: false, error: '设备标识不合法' });
    }
    const blocked = ctx.identity.check(reportId, body);
    if (blocked) return res.status(409).json({ ok: false, error: blocked });
    const { device, isNew } = store.upsert(body);

    if (isNew && ctx.identity.adopt) {
      try {
        const adopted = ctx.identity.adopt(device) || [];
        for (const oldId of adopted) broadcast({ type: 'removed', id: oldId });
        if (adopted.length) {
          addLogSys('device_link', '设备关联', device.hostname,
            '新版采集端登记并迁移旧记录：' + adopted.map((x) => String(x).slice(0, 8)).join('、') + ' → ' + String(device.id).slice(0, 8));
        }
      } catch (e) { console.error('ADOPT LEGACY FAIL:', e && e.message); }
    }

    // 采集端安装时录入的部门与使用人：仅在资料为空时写入，绝不覆盖管理员手工修改
    const dept = String(body.department || '').trim().slice(0, 40);
    const owner = String(body.owner || '').trim().slice(0, 40);
    const assetNo = String(body.assetNo || '').trim().slice(0, 40);
    const location = String(body.location || '').trim().slice(0, 80);
    // RMM：软件清单与系统信息落盘（data/rmm/<id>.json）
    if (body.software || body.sysinfo) {
      try {
        const rmmDir = path.join(__dirname, '..', '..', 'data', 'rmm');
        fs.mkdirSync(rmmDir, { recursive: true });
        fs.writeFileSync(path.join(rmmDir, reportId + '.json'),
          JSON.stringify({ at: Date.now(), software: body.software || null, sysinfo: body.sysinfo || null }), 'utf8');
      } catch (e) { console.error('RMM SOFTINV SAVE FAIL:', e && e.message); }
    }
    let touched = false;
    if (dept && !String((device.asset && device.asset.department) || '').trim()) {
      device.asset.department = dept;
      touched = true;
    }
    if (owner && !String((device.asset && device.asset.owner) || '').trim()) {
      device.asset.owner = owner;
      pushUsage(device, {
        action: 'assign',
        to: owner,
        department: (device.asset && device.asset.department) || '',
        note: '采集端安装时录入',
        by: '采集端安装',
      });
      touched = true;
    }
    // 使用人仍为空时，默认登记为该机器当前登录的 Windows 用户（去域名前缀）
    if (!String((device.asset && device.asset.owner) || '').trim()) {
      const loginUser = String(body.user || '').split('\\').pop().trim().slice(0, 40);
      if (loginUser) {
        device.asset.owner = loginUser;
        pushUsage(device, {
          action: 'assign',
          to: loginUser,
          department: (device.asset && device.asset.department) || '',
          note: '默认登记为当前登录用户',
          by: '系统自动',
        });
        touched = true;
      }
    }
    if (assetNo && !String((device.asset && device.asset.assetNo) || '').trim()) {
      device.asset.assetNo = assetNo;
      touched = true;
    }
    if (location && !String((device.asset && device.asset.location) || '').trim()) {
      device.asset.location = location;
      touched = true;
    }

    /* 闲置登记关联：agent.json 里填了资产编号，且台账里有同编号的手动登记电脑 → 自动合并 */
    if (assetNo) {
      const manual = Object.values(store.devices).find((d) =>
        d.manual && d.id !== device.id &&
        String((d.asset && d.asset.assetNo) || '').trim() === assetNo);
      if (manual) {
        // 把人工登记的资产信息合并到真实设备
        for (const k of ['owner', 'department', 'assetNo', 'location', 'phone', 'notes', 'type', 'price', 'purchaseDate']) {
          const v = manual.asset && manual.asset[k];
          if (v && !String((device.asset && device.asset[k]) || '').trim()) device.asset[k] = v;
        }
        if (!device.asset.status || device.asset.status === '在用') {
          // 已在用的真实设备保持"在用"，否则继承台账状态
          device.asset.status = (manual.asset && manual.asset.status) || '在用';
        }
        pushUsage(device, {
          action: 'assign',
          to: (device.asset && device.asset.owner) || '',
          department: (device.asset && device.asset.department) || '',
          note: '采集端上线，自动关联闲置台账（资产编号 ' + assetNo + '）',
          by: '系统自动',
        });
        store.remove(manual.id);
        broadcast({ type: 'removed', id: manual.id });
        addLogSys('device_link', '设备关联', device.hostname,
          '采集端上线自动关联闲置台账：' + (manual.hostname || manual.id) + ' → ' + device.hostname);
        touched = true;
      }
    }
    if (touched) store.save();

    /* 硬件变更比对（防资产流失） */
    alertMod.checkHardware(device);
    /* 温度阈值检查（CPU / 显卡 / 内存 / 硬盘 / 主板） */
    alertMod.checkThermal(device);

    const summary = summarize(device);
    broadcast({ type: 'update', device: summary });
    if (isNew) broadcast({ type: 'new-device', device: summary });
    /* 离线恢复在线提示 */
    if (!isNew && presence.devOnline.get(device.id) === false) presence.markOnline(device);
    res.json({ ok: true, id: device.id, online: true, serverTime: Date.now() });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

/* 采集端轻量心跳：远程协助等长时间任务期间只刷新在线状态，不做全量上报 */
app.post('/api/agent/heartbeat', (req, res) => {
  const token = req.headers['x-agent-token'] || req.query.token;
  if (!config.agentToken || token !== config.agentToken) {
    return res.status(403).json({ ok: false, error: '采集端密钥无效' });
  }
  const id = String((req.body || {}).id || req.query.id || '').trim();
  if (!/^[A-Za-z0-9_\-]{1,64}$/.test(id)) return res.status(400).json({ ok: false, error: '缺少设备标识' });
  const blocked = ctx.identity.check(id, req.body || {}, true);
  if (blocked) return res.status(409).json({ ok: false, error: blocked });
  const dev = store.get(id);
  if (dev) {
    dev.lastSeen = Date.now();
    store.save();
    if (presence.devOnline.get(dev.id) === false) presence.markOnline(dev);
    else presence.devOnline.set(dev.id, true);
  }
  res.json({ ok: true, serverTime: Date.now() });
});


};
