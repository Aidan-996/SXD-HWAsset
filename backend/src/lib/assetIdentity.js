'use strict';

const nameOf = value => typeof value === 'string' ? value.trim().toUpperCase().replace(/\.$/, '').slice(0, 255) : '';
function uuid(value) {
  const s = String(value || '').trim().toLowerCase().replace(/[{}\s-]/g, '');
  return /^[a-f0-9]{32}$/.test(s) && !/^(0{32}|f{32})$/.test(s) ? s : '';
}
const bios = d => uuid(d?.hardware?.system?.uuid);
const mac = s => String(s || '').toUpperCase().replace(/[^A-F0-9]/g, '');
const NEW_ID = /^[a-f0-9]{64}$/i;

// VMware SMBIOS 与 Windows WMI 的 UUID 前三段可能采用相反字节序。
function biosKey(value) {
  const s = uuid(value);
  if (!s) return '';
  const rev = part => part.match(/../g).reverse().join('');
  const other = rev(s.slice(0, 8)) + rev(s.slice(8, 12)) + rev(s.slice(12, 16)) + s.slice(16);
  return s < other ? s : other;
}

function createGuard(db, store, audit) {
  db.exec(`CREATE TABLE IF NOT EXISTS asset_identity_conflicts (
    device_id TEXT NOT NULL, name TEXT NOT NULL, other TEXT NOT NULL, reason TEXT NOT NULL,
    first INTEGER NOT NULL, last INTEGER NOT NULL, count INTEGER NOT NULL, blocked INTEGER NOT NULL,
    PRIMARY KEY(device_id,name,other,reason))`);
  db.exec(`CREATE TABLE IF NOT EXISTS asset_legacy_retired (
    id TEXT PRIMARY KEY, at INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '')`);
  const retired = new Set(db.prepare('SELECT id FROM asset_legacy_retired').all().map(r => r.id));
  const rows = db.prepare('SELECT * FROM asset_identity_conflicts ORDER BY last DESC');
  const held = new Set(db.prepare('SELECT DISTINCT device_id FROM asset_identity_conflicts WHERE blocked=1').all().map(r => r.device_id));
  const save = db.prepare(`INSERT INTO asset_identity_conflicts VALUES(?,?,?,?,?,?,1,?)
    ON CONFLICT(device_id,name,other,reason) DO UPDATE SET last=excluded.last,count=count+1,blocked=max(blocked,excluded.blocked)`);
  const seen = db.prepare('SELECT 1 FROM asset_identity_conflicts WHERE device_id=? AND name=? AND other=? AND reason=?');
  const note = (id, name, other, reason, block) => {
    const now = Date.now();
    const args = [id, name, other, reason];
    const first = !seen.get(...args);
    save.run(...args, now, now, block ? 1 : 0);
    if (block) held.add(id);
    if (first) audit(id, name, `${reason}：${name} / ${other}`);
    return reason;
  };
  // 仅导入已经由历史日志交叉证实的旧记录，不依赖最后一次上报的名称决定归属。
  const legacy = Object.values(store.devices).filter(d => /^231dced6-[0-9a-f-]{27}$/i.test(d.id));
  if (legacy.length === 1 && !held.has(legacy[0].id)) {
    const id = legacy[0].id;
    const proof = db.prepare('SELECT 1 FROM logs WHERE instr(json,?) AND instr(upper(json),?) LIMIT 1');
    if (proof.get(id, 'WIN10-VDA-002') && proof.get(id, 'WIN10-VDA-008')) {
      note(id, 'WIN10-VDA-002', 'WIN10-VDA-008', '历史共用 ID，原档案已隔离', true);
    }
  }
  store.identityHolds = held;

  // 新版采集端改用 64 位 ID 重新登记后，把同机名旧 36 位 ID 档案的资料接过来并停用旧记录。
  // 仅当 BIOS UUID 一致（或任一方缺失）时才合并，避免同名不同机器互相覆盖。
  function adopt(device) {
    if (!device || device.manual || !NEW_ID.test(String(device.id || ''))) return [];
    const name = nameOf(device.hostname);
    if (!name) return [];
    const adopted = [];
    for (const old of Object.values(store.devices)) {
      if (!old || old === device || old.manual || NEW_ID.test(String(old.id || ''))) continue;
      if (nameOf(old.hostname) !== name) continue;
      const oldBios = bios(old), newBios = bios(device);
      if (oldBios && newBios && oldBios !== newBios) continue;
      const from = old.asset || {};
      device.asset = device.asset || {};
      for (const k of Object.keys(from)) {
        const v = from[k];
        if (v != null && String(v).trim() !== '' && String(device.asset[k] || '').trim() === '') device.asset[k] = v;
      }
      held.delete(old.id);
      retired.add(old.id);
      db.prepare('INSERT OR IGNORE INTO asset_legacy_retired(id,at,name) VALUES(?,?,?)').run(old.id, Date.now(), String(old.hostname || ''));
      db.prepare('DELETE FROM asset_identity_conflicts WHERE device_id=?').run(old.id);
      store.remove(old.id);
      adopted.push(old.id);
    }
    return adopted;
  }

  function check(id, body, heartbeat = false) {
    const old = store.get(id);
    const name = nameOf(body.hostname);
    const prev = nameOf(old?.hostname);
    const before = bios(old), incoming = bios(body);
    if (retired.has(id)) return '设备 ID 已升级，请重新安装新版采集端';
    if (held.has(id)) {
      if (name && !heartbeat) note(id, name, '隔离档案', '共用 ID 上报待核对', true);
      return '设备 ID 已隔离，请联系资产管理员核对';
    }
    if (heartbeat && !old) return '未登记的设备不能仅凭心跳上线';
    if (old?.manual) return note(id, name, prev, '人工台账 ID 不可直接上报', false);
    if (!name && (!heartbeat || /^WIN10-VDA-/.test(prev))) return '缺少计算机名，未更新资产';
    if (prev && name && name !== prev) return note(id, name, prev, '同一 ID 对应不同计算机名', true);
    if (before && incoming && before !== incoming) return note(id, name, prev, '同一 ID 的 BIOS UUID 变化', true);
    if (heartbeat) return '';
    if (before && !incoming) return note(id, name, prev, '原有 BIOS UUID 缺失，拒绝覆盖', false);
    if (!old) {
      const peers = Object.values(store.devices).filter(d => !d.manual && !held.has(d.id) && nameOf(d.hostname) === name);
      // 同名的旧版 36 位记录可由新版 64 位 ID 接管（adopt 处理）；同名新版 ID 仍视为冲突待核对。
      const modern = peers.find(d => NEW_ID.test(String(d.id || '')));
      if (modern) return note(id, name, nameOf(modern.hostname), '同名不同 ID，待确认重建或迁移', false);
    }
    return '';
  }
  return { check, held, list: () => rows.all(), adopt };
}

function overview(snapshot, store, guard) {
  const { status, lastSuccess, logs = [], vms = [], hosts = [], datastores = [] } = snapshot;
  const list = guard.list();
  const stale = !lastSuccess || status?.state !== 'ok' || Date.now() - lastSuccess > 20 * 60000;
  const assets = Object.values(store.devices).filter(d => !d.manual && !guard.held.has(d.id));
  const vc = uuid(snapshot.vcenterUuid);
  const counts = new Map();
  for (const v of vms) {
    for (const key of ['vm:' + uuid(v.instanceUuid), 'bios:' + biosKey(v.biosUuid)]) counts.set(key, (counts.get(key) || 0) + 1);
  }
  const machines = vms.map(v => {
    const instance = uuid(v.instanceUuid), hw = biosKey(v.biosUuid);
    const result = (match, d) => ({ ...v, match, assetOnline: d ? store.isOnline(d) : null });
    if (!vc || !instance || counts.get('vm:' + instance) !== 1) return result('实例标识缺失或重复');
    if (!hw || counts.get('bios:' + hw) !== 1) return result('BIOS UUID 缺失或重复，待核对');
    const peers = assets.filter(d => biosKey(bios(d)) === hw);
    if (peers.length !== 1) return result(peers.length ? '多条资产匹配，待核对' : '未关联');
    const d = peers[0];
    const guest = nameOf(v.guestName || v.name).split('.')[0];
    const sameName = guest && guest === nameOf(d.hostname).split('.')[0];
    const sameMac = mac(d.mac).length === 12 && mac(d.mac) === mac(v.mac);
    if ((!sameName && !sameMac) || (v.guestName && !sameName)) return result('名称或网卡待核对');
    return result(stale ? '历史匹配，快照已过期' : '标识匹配', d);
  });
  const targets = ['002','008','011'].map(s => {
    const name = 'WIN10-VDA-' + s;
    const matches = assets.filter(d => nameOf(d.hostname) === name);
    const d = matches.length === 1 ? matches[0] : null;
    const conflict = list.filter(r => r.name === name || r.other === name);
    const vm = machines.filter(v => [v.name, v.guestName].some(n => nameOf(n).split('.')[0] === name));
    return { name, status: d ? '独立档案' : conflict.length ? '冲突待核对' : '无独立档案',
      last: d?.lastSeen || null, ip: d?.ip || '', online: d ? store.isOnline(d) : null,
      match: !lastSuccess ? '等待同步' : vm.length === 1 ? vm[0].match : vm.length ? '多个候选' : '未找到同名虚拟机' };
  });
  const conflicts = list.slice(0, 300).map(({ device_id, name, other, reason, first, last, count }) =>
    ({ idPrefix: device_id.slice(0, 8), name, other, reason, first, last, count }));
  return { ok: true, status, lastSuccess: lastSuccess || null, stale, logs, vms: machines, hosts, datastores, conflicts, targets };
}
module.exports = { createGuard, overview };
