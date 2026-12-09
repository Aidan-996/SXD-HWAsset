'use strict';
/** 设备视图整形与统计：列表/详情/看板都用这里的字段裁剪 */
const runtime = require('../runtime');

let storeRef = null;
function bind(s) { storeRef = s; }

// 使用记录：谁用过、何时转交给谁
function pushUsage(dev, entry) {
  if (!Array.isArray(dev.usageHistory)) dev.usageHistory = [];
  dev.usageHistory.push(Object.assign({ at: Date.now() }, entry));
  if (dev.usageHistory.length > 200) dev.usageHistory = dev.usageHistory.slice(-200);
}

/* ---------------------------- 数据整形 ---------------------------- */
// 手动录入的类型是中文文本，统一映射成用于筛选的 key
function manualTypeKey(t) {
  if (!t) return 'unknown';
  if (/笔记本|便携|notebook|laptop/i.test(t)) return 'laptop';
  if (/服务器|server/i.test(t)) return 'server';
  if (/一体机|all.?in.?one|aio/i.test(t)) return 'aio';
  if (/台式|desktop/i.test(t)) return 'desktop';
  return 'other';
}

/* 温度摘要：给列表/详情用，附带超过阈值的等级（0 正常 1 偏高 2 超限 3 严重） */
function thermalSummary(dev) {
  const t = dev.thermal || {};
  const disks = Array.isArray(t.disks) ? t.disks : [];
  const n = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.round(x * 10) / 10 : 0; };
  let disk = n(t.disk);
  for (const d of disks) {
    const v = n(d && d.temp);
    if (v > disk) disk = v;
  }
  const vals = { cpu: n(t.cpu), gpu: n(t.gpu), mem: n(t.mem), board: n(t.board), disk };
  let cfg = {};
  let levels = [];
  try {
    cfg = runtime.alertMod.thermalCfg();
    levels = runtime.alertMod.tempLevels || [];
  } catch (e) { cfg = {}; }
  let level = 0;
  let hottest = 0;
  for (const k of Object.keys(vals)) {
    const v = vals[k];
    const lim = Number(cfg[k]) || 0;
    if (v > hottest) hottest = v;
    if (v > 0 && lim) {
      const lv = v >= lim + 10 ? 3 : (v >= lim ? 2 : (v >= lim - 5 ? 1 : 0));
      if (lv > level) level = lv;
    }
  }
  return {
    cpu: vals.cpu, gpu: vals.gpu, mem: vals.mem, board: vals.board, disk,
    hottest,
    at: dev.thermalAt || t.at || 0,
    note: t.note || '',
    level,
    levelText: levels[level] || '',
    disks, fans: Array.isArray(t.fans) ? t.fans : [],
    sensors: Array.isArray(t.sensors) ? t.sensors : [],
  };
}

function summarize(dev) {
  const hw = dev.hardware || {};
  const cpu = hw.cpu || {};
  const mem = hw.memory || {};
  const gpu = (hw.gpu && hw.gpu[0]) || {};
  const disks = hw.disks || [];
  const sys = hw.system || {};
  const m = dev.metrics || {};
  const asset = dev.asset || {};
  const diskTotal = disks.reduce((s, d) => s + (Number(d.size) || 0), 0);
  return {
    id: dev.id,
    hostname: dev.hostname,
    manual: !!dev.manual,
    online: storeRef.isOnline(dev),
    lastSeen: dev.lastSeen || 0,
    firstSeen: dev.createdAt || 0,
    ip: dev.ip || '',
    mac: dev.mac || '',
    os: dev.os || '',
    osVersion: dev.osVersion || '',
    arch: dev.arch || '',
    loginUser: dev.user || '',
    loginName: shortUser(dev.user),
    domain: dev.domain || '',
    asset: {
      owner: asset.owner || '',
      department: asset.department || '',
      location: asset.location || '',
      assetNo: asset.assetNo || '',
      phone: asset.phone || '',
      notes: asset.notes || '',
      status: asset.status || '在用',
      type: asset.type || '',
    },
    owner: asset.owner || shortUser(dev.user),
    // 机型：自动采集的设备由采集端判定，手动录入的取资产表单里的设备类型
    deviceTypeKey: dev.manual ? manualTypeKey(asset.type) : (sys.pcType || 'unknown'),
    deviceType: dev.manual ? (asset.type || '') : (sys.pcTypeText || ''),
    deviceVendor: sys.manufacturer || '',
    deviceModel: sys.model || '',
    chassisType: sys.chassisType || '',
    hasBattery: !!sys.hasBattery,
    cpu: { model: cpu.model || '', cores: cpu.cores || 0, threads: cpu.threads || 0, mhz: cpu.mhz || 0 },
    memory: { total: mem.total || 0, slots: (mem.slots || []).length, type: mem.type || '', speed: mem.speed || 0 },
    gpu: gpu.name || '',
    diskTotal,
    diskCount: disks.length,
    hardwareUpdatedAt: dev.hardwareUpdatedAt || 0,
    metrics: {
      cpu: Number(m.cpu) || 0,
      memUsedPct: Number(m.memUsedPct) || 0,
      memUsed: Number(m.memUsed) || 0,
      diskUsedPct: Number(m.diskUsedPct) || 0,
      uptime: Number(m.uptime) || 0,
      disks: m.disks || [],
      processes: Number(m.processes) || 0,
      netRx: Number(m.netRx) || 0,
      netTx: Number(m.netTx) || 0,
      gpu: Number(m.gpu) || 0,
      gpuOk: !!m.gpuOk,
      gpuMem: Number(m.gpuMem) || 0,
      ts: m.ts || dev.lastSeen || 0,
    },
    reportCount: dev.reportCount || 0,
    thermal: thermalSummary(dev),
  };
}

function buildStats() {
  const all = Object.values(storeRef.devices).map(summarize);
  const online = all.filter((d) => d.online);
  const osMap = new Map();
  const memBuckets = { '≤8GB': 0, '16GB': 0, '32GB': 0, '≥64GB': 0 };
  const cpuBrand = { Intel: 0, AMD: 0, '其他': 0 };
  const deptMap = new Map();
  let totalMem = 0, totalDisk = 0;

  for (const d of all) {
    const osName = shortOs(d.os);
    osMap.set(osName, (osMap.get(osName) || 0) + 1);

    const gb = d.memory.total / (1024 ** 3);
    if (gb <= 8.5) memBuckets['≤8GB']++;
    else if (gb <= 16.5) memBuckets['16GB']++;
    else if (gb <= 32.5) memBuckets['32GB']++;
    else memBuckets['≥64GB']++;

    const m = (d.cpu.model || '').toLowerCase();
    if (m.includes('intel')) cpuBrand.Intel++;
    else if (m.includes('amd')) cpuBrand.AMD++;
    else cpuBrand['其他']++;

    const dept = d.asset.department || '未分配';
    deptMap.set(dept, (deptMap.get(dept) || 0) + 1);

    totalMem += d.memory.total;
    totalDisk += d.diskTotal;
  }

  return {
    total: all.length,
    online: online.length,
    offline: all.length - online.length,
    onlineRate: all.length ? Math.round((online.length / all.length) * 100) : 0,
    totalMem,
    totalDisk,
    avgCpu: online.length ? Math.round(online.reduce((s, d) => s + d.metrics.cpu, 0) / online.length) : 0,
    avgMem: online.length ? Math.round(online.reduce((s, d) => s + d.metrics.memUsedPct, 0) / online.length) : 0,
    osDist: [...osMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
    memDist: Object.entries(memBuckets).map(([name, value]) => ({ name, value })),
    cpuDist: Object.entries(cpuBrand).map(([name, value]) => ({ name, value })).filter((x) => x.value > 0),
    deptDist: [...deptMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 8),
    recent: all.sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 6),
    highLoad: online
      .filter((d) => d.metrics.cpu > 60 || d.metrics.memUsedPct > 85)
      .sort((a, b) => b.metrics.cpu - a.metrics.cpu)
      .slice(0, 5),
    updatedAt: Date.now(),
  };
}

function shortUser(u) {
  if (!u) return '';
  const s = String(u);
  const i = s.lastIndexOf('\\');
  return i >= 0 ? s.slice(i + 1) : s;
}

function shortOs(os) {
  if (!os) return '未知';
  if (/Windows 11/i.test(os)) return 'Windows 11';
  if (/Windows 10/i.test(os)) return 'Windows 10';
  if (/Windows 8/i.test(os)) return 'Windows 8';
  if (/Windows 7/i.test(os)) return 'Windows 7';
  if (/Server/i.test(os)) return 'Windows Server';
  if (/mac/i.test(os)) return 'macOS';
  if (/Linux|Ubuntu|CentOS|Debian/i.test(os)) return 'Linux';
  return os.slice(0, 20);
}


module.exports = { bind, pushUsage, manualTypeKey, thermalSummary, summarize, buildStats, shortUser, shortOs };
