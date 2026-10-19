'use strict';
/**
 * alerts.js —— 硬件变更告警 / 在线状态事件
 *  ------------------------------------------------------------------
 *  防资产流失核心：
 *   · 每次采集端上报后比对硬件指纹（内存条序列号 / 硬盘序列号 / 显卡 / 主板 / CPU）
 *   · 变更即生成告警记录，可配置邮件推送
 *  存储：data/alerts.json（滚动保留最近 2000 条）
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_KEEP = 2000;

/* ---------- 温度阈值默认值（设置页可改） ---------- */
const THERMAL_DEFAULTS = {
  enabled: true,
  cpu: 85,      // CPU 封装温度
  gpu: 85,      // 显卡核心温度
  mem: 80,      // 内存条温度（需主板 DIMM 温感）
  disk: 60,     // 硬盘/NVMe 温度
  board: 75,    // 主板 / 机箱温度
  cooldownMin: 30, // 同一部件重复告警的最小间隔（分钟）
  mail: true,   // 是否发邮件
};
const THERMAL_PARTS = [
  { key: 'cpu', label: 'CPU' },
  { key: 'gpu', label: '显卡' },
  { key: 'mem', label: '内存' },
  { key: 'disk', label: '硬盘' },
  { key: 'board', label: '主板' },
];
const TEMP_LEVEL = ['正常', '偏高', '超限', '严重'];

/* ---------- 硬件指纹 ---------- */
function normList(arr, key) {
  return (Array.isArray(arr) ? arr : [])
    .map((x) => String((x && x[key]) || '').trim().toLowerCase())
    .filter(Boolean)
    .sort();
}

function hwSnapshot(dev) {
  const hw = dev.hardware || {};
  const mem = hw.memory || {};
  const memSerials = normList(mem.slots, 'serial');
  // 有些机器内存序列号为空，退化为 型号+容量 组合
  const memParts = normList(mem.slots, 'partNumber').map((p, i) =>
    p || ((mem.slots[i] && (mem.slots[i].size || '') + '|' + (mem.slots[i].speed || '')) || ''));
  const disks = normList(hw.disks, 'serial').length ? normList(hw.disks, 'serial')
    : normList(hw.disks, 'model');
  const gpu = normList(hw.gpu, 'name');
  const mb = hw.motherboard || {};
  const cpu = hw.cpu || {};
  return {
    mem: memSerials.length ? memSerials : memParts,
    disks,
    gpu,
    board: [mb.manufacturer, mb.product, mb.serial].map((s) => String(s || '').trim().toLowerCase()).join('|'),
    cpu: String(cpu.model || '').trim().toLowerCase(),
  };
}

function diffSnap(oldS, newS) {
  const out = [];
  const diffArr = (label, icon, a, b) => {
    const sa = JSON.stringify(a || []), sb = JSON.stringify(b || []);
    if (sa !== sb) {
      const rem = (a || []).filter((x) => !(b || []).includes(x));
      const add = (b || []).filter((x) => !(a || []).includes(x));
      out.push({
        part: label, icon,
        removed: rem, added: add,
        text: (rem.length ? '移除：' + rem.join('、') : '') +
              (rem.length && add.length ? '；' : '') +
              (add.length ? '新增：' + add.join('、') : ''),
      });
    }
  };
  diffArr('内存', 'mem', oldS.mem, newS.mem);
  diffArr('硬盘', 'disk', oldS.disks, newS.disks);
  diffArr('显卡', 'gpu', oldS.gpu, newS.gpu);
  if ((oldS.board || '') !== (newS.board || '')) {
    out.push({ part: '主板', icon: 'board', removed: [], added: [], text: '主板信息发生变化' });
  }
  if ((oldS.cpu || '') !== (newS.cpu || '')) {
    out.push({ part: 'CPU', icon: 'cpu', removed: [], added: [], text: '处理器型号发生变化' });
  }
  return out;
}

module.exports = function mountAlerts(ctx) {
  const { app, fs: _fs, path: _path, config, store, aux, requirePerm, audit, broadcast, mailer } = ctx;
  const DATA_DIR = (ctx.dirs && ctx.dirs.data) || _path.join(__dirname, '..', 'data');
  const ALERT_FILE = _path.join(DATA_DIR, 'alerts.json');
  if (!_fs.existsSync(DATA_DIR)) _fs.mkdirSync(DATA_DIR, { recursive: true });

  let alerts = [];
  try {
    if (_fs.existsSync(ALERT_FILE)) {
      const raw = JSON.parse(_fs.readFileSync(ALERT_FILE, 'utf8'));
      if (Array.isArray(raw)) alerts = raw;
    }
  } catch (e) { alerts = []; }

  let saveTimer = null;
  function save() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        const tmp = ALERT_FILE + '.tmp';
        _fs.writeFileSync(tmp, JSON.stringify(alerts, null, 2));
        _fs.renameSync(tmp, ALERT_FILE);
      } catch (e) { console.error('[alerts] 写入失败:', e.message); }
    }, 1000);
  }

  function push(dev, changes) {
    const now = Date.now();
    const items = changes.map((c) => ({
      id: 'al-' + crypto.randomBytes(5).toString('hex'),
      devId: dev.id, hostname: dev.hostname || dev.id,
      owner: (dev.asset && dev.asset.owner) || '',
      department: (dev.asset && dev.asset.department) || '',
      part: c.part, text: c.text,
      kind: c.kind || 'hw',                 // hw = 硬件变更，thermal = 温度异常
      severity: c.severity || 'warn',       // warn / danger / critical
      temp: c.temp || 0,
      threshold: c.threshold || 0,
      removed: c.removed || [], added: c.added || [],
      at: now, read: false, emailed: false,
    }));
    alerts = items.concat(alerts);
    if (alerts.length > MAX_KEEP) alerts.length = MAX_KEEP;
    save();
    for (const it of items) {
      broadcast({ type: 'device-alert', alert: it });
      console.log('[告警] ' + it.hostname + ' ' + it.part + ' ' + it.text);
    }
    // 邮件推送（合并成一封）
    const smtp = config.smtp || {};
    const thermalOnly = items.every((it) => it.kind === 'thermal');
    const thermalMail = !thermalOnly || (config.thermal ? config.thermal.mail !== false : true);
    if (smtp.enabled && smtp.alertMail !== false && (smtp.to || []).length && thermalMail) {
      const rows = items.map((it) =>
        '<tr><td style="padding:6px 10px;border:1px solid #e2e8f0">' + it.part + '</td>' +
        '<td style="padding:6px 10px;border:1px solid #e2e8f0">' + it.text + '</td></tr>').join('');
      const head = thermalOnly ? '🌡️ 硬件温度异常告警' : '⚠️ 硬件变更告警';
      const accent = thermalOnly ? '#b91c1c' : '#0f172a';
      const html = '<div style="font-family:Microsoft YaHei,sans-serif;max-width:640px">'
        + '<h2 style="color:' + accent + '">' + head + '</h2>'
        + '<p>设备：<b>' + dev.hostname + '</b>'
        + (dev.asset && dev.asset.owner ? '（使用人：' + dev.asset.owner + '）' : '')
        + (dev.asset && dev.asset.department ? '　部门：' + dev.asset.department : '') + '</p>'
        + '<table style="border-collapse:collapse;font-size:13px"><tr>'
        + '<th style="padding:6px 10px;border:1px solid #e2e8f0;background:#f1f5f9">部件</th>'
        + '<th style="padding:6px 10px;border:1px solid #e2e8f0;background:#f1f5f9">' + (thermalOnly ? '温度情况' : '变更内容') + '</th></tr>'
        + rows + '</table>'
        + (thermalOnly ? '<p style="color:#b91c1c;font-size:12px">建议：检查风扇/散热器是否积灰、机箱风道是否堵塞，必要时停机检修。</p>' : '')
        + '<p style="color:#64748b;font-size:12px">时间：' + new Date().toLocaleString('zh-CN')
        + '　<a href="' + (config.agentServer || 'http://localhost:' + config.port) + '/#/alerts">打开系统查看</a></p></div>';
      mailer.sendMail(smtp, {
        subject: (thermalOnly ? '【温度异常告警】' : '【硬件变更告警】') + dev.hostname + '：' + items.map((i) => i.part).join('、'),
        html,
      });
      items.forEach((it) => { it.emailed = true; });
      save();
    }
    return items;
  }

  /* ---------- 温度告警 ---------- */
  function clampNum(v, min, max, def) {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.min(max, Math.max(min, n));
  }

  function thermalCfg() {
    const c = config.thermal || {};
    return {
      enabled: c.enabled === undefined ? THERMAL_DEFAULTS.enabled : !!c.enabled,
      cpu: clampNum(c.cpu, 45, 115, THERMAL_DEFAULTS.cpu),
      gpu: clampNum(c.gpu, 45, 115, THERMAL_DEFAULTS.gpu),
      mem: clampNum(c.mem, 45, 110, THERMAL_DEFAULTS.mem),
      disk: clampNum(c.disk, 35, 95, THERMAL_DEFAULTS.disk),
      board: clampNum(c.board, 40, 100, THERMAL_DEFAULTS.board),
      cooldownMin: clampNum(c.cooldownMin, 5, 720, THERMAL_DEFAULTS.cooldownMin),
      mail: c.mail === undefined ? THERMAL_DEFAULTS.mail : !!c.mail,
    };
  }

  function tempOf(dev, key) {
    const t = dev.thermal || {};
    if (key === 'disk') {
      let max = Number(t.disk) || 0;
      for (const d of (Array.isArray(t.disks) ? t.disks : [])) {
        const v = Number(d && d.temp) || 0;
        if (v > max) max = v;
      }
      return Math.round(max * 10) / 10;
    }
    return Math.round((Number(t[key]) || 0) * 10) / 10;
  }

  function hottestDisk(dev) {
    const arr = (dev.thermal && Array.isArray(dev.thermal.disks)) ? dev.thermal.disks.slice() : [];
    arr.sort((a, b) => (Number(b && b.temp) || 0) - (Number(a && a.temp) || 0));
    return arr[0] || null;
  }

  /**
   * 采集端每次上报后调用：逐部件比对阈值
   *  · 超过阈值 → 生成告警（同一部件冷却期内只报一次，避免刷屏）
   *  · 回落到阈值以下 5℃ → 自动解除，下次再超标会重新告警
   */
  function checkThermal(dev) {
    const cfg = thermalCfg();
    if (!cfg.enabled || !dev.thermal || dev.manual) return [];
    const now = Date.now();
    if (!dev.tState || typeof dev.tState !== 'object') dev.tState = {};
    const cold = cfg.cooldownMin * 60000;
    const out = [];
    let changed = false;

    for (const p of THERMAL_PARTS) {
      const temp = tempOf(dev, p.key);
      const limit = cfg[p.key];
      if (temp <= 0 || !limit) continue;
      const st = dev.tState[p.key] || {};

      if (temp >= limit) {
        if (st.at && now - st.at < cold) {           // 冷却窗口内，记下最新温度但不重复告警
          st.temp = temp;
          dev.tState[p.key] = st;
          continue;
        }
        const over = Math.round((temp - limit) * 10) / 10;
        const severe = temp >= limit + 10;
        let extra = '';
        if (p.key === 'disk') {
          const d = hottestDisk(dev);
          if (d && d.name) extra = '（' + d.name + '）';
        }
        out.push({
          part: '温度',
          kind: 'thermal',
          severity: severe ? 'critical' : 'danger',
          temp, threshold: limit,
          text: p.label + ' 温度 ' + temp + '℃' + extra + '，超过阈值 ' + limit + '℃（超出 ' + over + '℃）'
            + (severe ? '，属严重高温，请立即检查散热' : ''),
        });
        dev.tState[p.key] = { at: now, temp, limit };
        changed = true;
      } else if (st.at && temp <= limit - 5) {
        delete dev.tState[p.key];                    // 已恢复正常
        changed = true;
      } else if (st.at) {
        st.temp = temp;                              // 仍偏高但未达阈值：留痕不告警
        dev.tState[p.key] = st;
        changed = true;
      }
    }

    if (out.length) {
      push(dev, out);
      changed = true;
    }
    if (changed) store.save();
    return out;
  }

  /* 温度总览：当前所有设备的温度与状态（告警页顶部 / 值班大屏） */
  app.get('/api/thermal', requirePerm('alert.view'), (req, res) => {
    const cfg = thermalCfg();
    const rows = [];
    for (const dev of Object.values(store.devices)) {
      if (dev.manual || !dev.thermal) continue;
      const parts = {};
      let hottest = 0;
      let level = 0;
      for (const p of THERMAL_PARTS) {
        const temp = tempOf(dev, p.key);
        const limit = cfg[p.key];
        parts[p.key] = { temp, limit };
        if (temp > hottest) hottest = temp;
        if (temp > 0 && limit) {
          const lv = temp >= limit + 10 ? 3 : (temp >= limit ? 2 : (temp >= limit - 5 ? 1 : 0));
          if (lv > level) level = lv;
        }
      }
      rows.push({
        id: dev.id,
        hostname: dev.hostname || dev.id,
        owner: (dev.asset && dev.asset.owner) || '',
        department: (dev.asset && dev.asset.department) || '',
        online: store.isOnline(dev),
        at: dev.thermalAt || (dev.thermal && dev.thermal.at) || 0,
        cpu: parts.cpu.temp, gpu: parts.gpu.temp, mem: parts.mem.temp,
        disk: parts.disk.temp, board: parts.board.temp,
        hottest, level, levelText: TEMP_LEVEL[level],
        note: (dev.thermal && dev.thermal.note) || '',
        sensors: (dev.thermal && dev.thermal.sensors) || [],
        disks: (dev.thermal && dev.thermal.disks) || [],
        fans: (dev.thermal && dev.thermal.fans) || [],
      });
    }
    rows.sort((a, b) => b.level - a.level || b.hottest - a.hottest);
    res.json({
      ok: true,
      thresholds: cfg,
      abnormal: rows.filter((r) => r.level >= 2).length,
      total: rows.length,
      rows: rows.slice(0, 300),
    });
  });

  /* 采集端上报后调用：比对并生成告警 */
  function checkHardware(dev) {
    try {
      if (!dev.hardware || !Object.keys(dev.hardware).length) return;
      if (dev.manual) return;
      const snap = hwSnapshot(dev);
      const old = dev.hwSnap;
      if (old && old.mem && old.board !== undefined) {
        const changes = diffSnap(old, snap);
        if (changes.length) push(dev, changes);
      }
      dev.hwSnap = snap;
      store.save();
    } catch (e) {
      console.error('[alerts] 比对失败:', e.message);
    }
  }

  /* ---------- API ---------- */
  app.get('/api/alerts', requirePerm('alert.view'), (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const part = String(req.query.part || '').trim();
    const unreadOnly = req.query.unread === '1';
    let rows = alerts;
    if (q) rows = rows.filter((a) => (a.hostname + ' ' + a.owner + ' ' + a.department + ' ' + a.text).toLowerCase().includes(q));
    if (part) rows = rows.filter((a) => a.part === part);
    if (unreadOnly) rows = rows.filter((a) => !a.read);
    const unread = alerts.filter((a) => !a.read).length;
    res.json({ ok: true, total: rows.length, unread, rows: rows.slice(0, 300) });
  });

  app.post('/api/alerts/read', requirePerm('alert.view'), (req, res) => {
    const b = req.body || {};
    let n = 0;
    if (b.all) {
      alerts.forEach((a) => { if (!a.read) { a.read = true; n++; } });
    } else if (Array.isArray(b.ids)) {
      const set = new Set(b.ids);
      alerts.forEach((a) => { if (set.has(a.id) && !a.read) { a.read = true; n++; } });
    }
    save();
    broadcast({ type: 'alert-read' });
    res.json({ ok: true, marked: n });
  });

  app.delete('/api/alerts/:id', requirePerm('alert.view'), (req, res) => {
    const before = alerts.length;
    alerts = alerts.filter((a) => a.id !== req.params.id);
    save();
    audit(req, 'alert_delete', { type: 'alert', name: req.params.id }, '删除告警记录');
    res.json({ ok: true, removed: before - alerts.length });
  });

  return {
    checkHardware, checkThermal, push,
    thermalCfg, thermalParts: THERMAL_PARTS, tempLevels: TEMP_LEVEL,
    list: () => alerts,
    unread: () => alerts.filter((a) => !a.read).length,
  };
};
