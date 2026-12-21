'use strict';
/** 在线状态：内存标记 + 离线扫描，广播 device-online/offline */
module.exports = function createPresence(deps) {
  const { store, aux, broadcast } = deps;

/* ---------------------- 在线 / 离线状态事件 ----------------------
 * 5 分钟心跳，超时自动判离线；恢复上报时广播"已恢复在线"。
 * 状态落库（dev.onlineState），重启服务不会重复刷屏。 */
const devOnline = new Map();
for (const d of Object.values(store.devices)) devOnline.set(d.id, store.isOnline(d));

function markOnline(dev) {
  const was = devOnline.get(dev.id);
  if (was === false) {
    devOnline.set(dev.id, true);
    broadcast({ type: 'device-online', id: dev.id, hostname: dev.hostname, at: Date.now() });
    try {
      aux.addLog({ userId: 'system', username: 'system', name: '系统', role: 'admin',
        action: 'device_online', targetType: 'device', targetId: dev.id, targetName: dev.hostname,
        detail: '设备恢复在线', ip: '' });
    } catch (_) {}
  } else {
    devOnline.set(dev.id, true);
  }
}

setInterval(() => {
  for (const d of Object.values(store.devices)) {
    // 身份隔离不是超时，不能把混合档案的离线告警发给最后一次上报的主机。
    if (store.identityHolds?.has(d.id)) {
      devOnline.set(d.id, false);
      continue;
    }
    const on = store.isOnline(d);
    const was = devOnline.get(d.id);
    if (was === true && !on) {
      devOnline.set(d.id, false);
      broadcast({ type: 'device-offline', id: d.id, hostname: d.hostname, at: Date.now() });
      try {
        aux.addLog({ userId: 'system', username: 'system', name: '系统', role: 'admin',
          action: 'device_offline', targetType: 'device', targetId: d.id, targetName: d.hostname,
          detail: '设备超过 5 分钟未上报，已判离线', ip: '' });
      } catch (_) {}
    } else if (was === undefined) {
      devOnline.set(d.id, on);
    }
  }
}, 30000);


  return { devOnline, markOnline };
};
