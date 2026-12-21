/* ==================================================================
 *  monitor.js —— 屏幕监控 / 行为审计（服务端）
 *  ------------------------------------------------------------------
 *  能力：
 *    1. 接收采集端上传的桌面截图（JPEG），按 设备/日期/时间 落盘
 *    2. 屏幕实时查看（前端轮询最新帧，间隔取决于采集端配置）
 *    3. 屏幕历史回放（按天列出帧序列，前端时间轴播放）
 *    4. 前台应用行为记录（应用名 + 窗口标题 + 持续时间）
 *    5. 保留期自动清理
 *
 *  权限：全部接口仅 admin 可读；采集端上传走 X-Agent-Token。
 *  合规：所有查看行为写审计日志；系统默认关闭，需管理员显式开启
 *        并完成《员工告知》后方可使用。
 * ================================================================== */
const fs = require('fs');
const path = require('path');
const express = require('express');

const JP = (d) => String(d);

function pad(n) { return n < 10 ? '0' + n : '' + n; }
function dayKey(d) {
  d = d || new Date();
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
}
function dayOf(ts) {
  const d = new Date(ts);
  return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate(), day: dayKey(d) };
}
function hms(d) { return pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()); }
function parseFrameTs(day, file) {
  // 20261018 / 143512.jpg
  const t = String(file).replace(/\D/g, '').slice(0, 6);
  if (t.length !== 6) return 0;
  return new Date(
    Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)),
    Number(t.slice(0, 2)), Number(t.slice(2, 4)), Number(t.slice(4, 6))
  ).getTime();
}

const DEFAULT_CFG = {
  screenEnabled: false,      // 屏幕截图总开关（默认关，需管理员开启）
  screenInterval: 30,        // 采集端截图间隔（秒），最小 5
  screenQuality: 75,         // JPEG 质量 30-95
  screenMaxWidth: 1280,      // 最大宽度
  onlyWhenActive: true,      // 仅在有人操作时截图
  idleSeconds: 180,          // 超过该秒数无键鼠操作视为空闲
  retainDays: 7,             // 截图与行为记录保留天数
  activityEnabled: true,     // 前台应用行为记录
  noticeAck: '',             // 管理员确认《员工告知》的时间
  noticeText: '',
};

module.exports = function mountMonitor(ctx) {
  const { app, config, store, aux, requireAuth, requireRole, requirePerm, audit, broadcast } = ctx;

  const DATA_DIR = (ctx.dirs && ctx.dirs.data) || path.join(__dirname, '..', '..', 'data');
  const SCREEN_DIR = (ctx.dirs && ctx.dirs.screens) || path.join(DATA_DIR, 'screens');
  const ACT_DIR = (ctx.dirs && ctx.dirs.activity) || path.join(DATA_DIR, 'activity');
  fs.mkdirSync(SCREEN_DIR, { recursive: true });
  fs.mkdirSync(ACT_DIR, { recursive: true });

  /* ---------------- 配置 ---------------- */
  if (!aux.data.monitor) aux.data.monitor = Object.assign({}, DEFAULT_CFG);
  const cfg = () => Object.assign({}, DEFAULT_CFG, aux.data.monitor || {});
  function setCfg(patch) {
    const cur = cfg();
    const next = Object.assign(cur, patch || {});
    next.screenInterval = Math.max(5, Math.min(3600, Number(next.screenInterval) || 15));
    next.screenQuality = Math.max(30, Math.min(95, Number(next.screenQuality) || 82));
    next.screenMaxWidth = Math.max(640, Math.min(3840, Number(next.screenMaxWidth) || 1920));
    next.idleSeconds = Math.max(30, Math.min(3600, Number(next.idleSeconds) || 180));
    next.retainDays = Math.max(1, Math.min(180, Number(next.retainDays) || 7));
    next.screenEnabled = !!next.screenEnabled;
    next.activityEnabled = !!next.activityEnabled;
    next.onlyWhenActive = !!next.onlyWhenActive;
    aux.data.monitor = next;
    aux.saveNow(); // 立即写盘，防止服务重启/强杀时开关状态丢失回滚
    return next;
  }

  /* 细粒度：屏幕监控与回放由 monitor.view 控制，默认仅管理员，可由管理员单独授权给他人 */
  const canWatch = requirePerm ? requirePerm('monitor.view') : (requireRole ? requireRole('admin') : requireAuth);
  const canConfig = requirePerm ? requirePerm('monitor.config') : canWatch;
  /* 员工行为审计单独一个权限点：可只给某人看屏幕，不给看应用使用明细，反之亦然 */
  const canActivity = requirePerm ? requirePerm('monitor.activity') : (requireRole ? requireRole('admin') : requireAuth);
  function agentOk(req) {
    const tk = req.headers['x-agent-token'] || req.query.token;
    return !!(config.agentToken && tk === config.agentToken);
  }
  function safeId(id) {
    return String(id || '').replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 64);
  }

  /* 采集端安装时拉取系统已有部门 / 位置，安装向导直接展示，避免名称写错 */
  app.get('/api/agent/departments', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const set = new Set();
    const locs = new Set();
    Object.values(store.devices || {}).forEach((d) => {
      const v = String((d.asset && d.asset.department) || '').trim();
      if (v) set.add(v);
      const l = String((d.asset && d.asset.location) || '').trim();
      if (l) locs.add(l);
    });
    (config.optionDepts || []).forEach((v) => {
      const s = String(v || '').trim();
      if (s) set.add(s);
    });
    (config.optionLocations || []).forEach((v) => {
      const s = String(v || '').trim();
      if (s) locs.add(s);
    });
    res.json({ ok: true, departments: [...set].sort(), locations: [...locs].sort() });
  });

  /* ---------------- 采集端：上传截图 ---------------- */
  /* 磁盘保护：剩余空间不足 1GB 时停止接收截图，避免写满把整库拖垮（每 10 分钟最多告警一次） */
  let lastDiskWarn = 0;
  function lowDisk() {
    try {
      const st = fs.statfsSync(SCREEN_DIR);
      if (st.bavail * st.bsize < 2 * 1024 * 1024 * 1024) {
        const now = Date.now();
        if (now - lastDiskWarn > 10 * 60 * 1000) {
          lastDiskWarn = now;
          console.warn('[monitor] 磁盘剩余不足 2GB，暂停接收截图');
        }
        return true;
      }
    } catch (_) {}
    return false;
  }


  const meta = new Map(); // deviceId -> { at, w, h, file, day }

  app.post('/api/agent/screen',
    express.raw({ type: () => true, limit: '4mb' }),
    (req, res) => {
      if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
      const id = safeId(req.query.id || req.query.device);
      if (!id) return res.status(400).json({ ok: false, error: '缺少设备标识' });
      const buf = Buffer.isBuffer(req.body) ? req.body : null;
      if (!buf || buf.length < 200) return res.status(400).json({ ok: false, error: '截图内容为空' });
      if (lowDisk()) return res.json({ ok: true, skipped: true, lowDisk: true });

      // 限速：同设备最小间隔 5 秒，防止配置错误把磁盘打满
      const prev = meta.get(id);
      const now = Date.now();
      if (prev && now - prev.at < 5000) {
        return res.json({ ok: true, skipped: true });
      }

      const d = new Date();
      const day = dayKey(d);
      const dir = path.join(SCREEN_DIR, id, day);
      fs.mkdirSync(dir, { recursive: true });
      let name = hms(d) + '.jpg';
      if (fs.existsSync(path.join(dir, name))) name = hms(d) + '-' + String(now % 1000).padStart(3, '0') + '.jpg';
      const file = path.join(dir, name);
      fs.writeFileSync(file, buf);

      meta.set(id, {
        at: now, day, file: name,
        w: Number(req.query.w) || 0,
        h: Number(req.query.h) || 0,
        size: buf.length,
      });
      broadcast({ type: 'screen', id, at: now });
      res.json({ ok: true, at: now, bytes: buf.length });
    });

  /* ---------------- 采集端：上报前台应用行为 ---------------- */
  app.post('/api/agent/activity', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const b = req.body || {};
    const id = safeId(b.id);
    if (!id) return res.status(400).json({ ok: false, error: '缺少设备标识' });
    if (!cfg().activityEnabled) return res.json({ ok: true, skipped: true });

    const at = Number(b.at) || Date.now();
    const d = new Date(at);
    const day = dayKey(d);
    const dir = path.join(ACT_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    const row = {
      at,
      app: String(b.app || '').slice(0, 120),
      title: String(b.title || '').slice(0, 300),
      idle: Number(b.idle) || 0,
      ev: String(b.ev || 'focus').slice(0, 20),
    };
    try {
      fs.appendFileSync(path.join(dir, day + '.ndjson'), JSON.stringify(row) + '\n');
    } catch (e) { /* 磁盘异常不阻塞上报 */ }
    res.json({ ok: true });
  });

  /* ---------------- 采集端：在线更新（包哈希下发 + 更新包下载） ---------------- */
  function agentPkgHash() {
    try {
      const crypto = require('crypto');
      const dir = path.join(__dirname, '..', '..', 'agent');
      const files = ['HwAssetAgent.collect.ps1', 'HwAssetAgent.lib.ps1', 'HwAssetAgent.ps1', 'Register.ps1'];
      const h = crypto.createHash('sha256');
      for (const f of files) h.update(fs.readFileSync(path.join(dir, f)));
      return h.digest('hex');
    } catch (e) { return ''; }
  }
  app.get('/api/agent/update-package', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const zip = path.join(__dirname, '..', '..', 'agent.zip');
    if (!fs.existsSync(zip)) return res.status(404).json({ ok: false, error: '更新包不存在' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Length', fs.statSync(zip).size);
    fs.createReadStream(zip).pipe(res);
  });

  /* ---------------- 进程黑名单配置（data/blacklist.json） ---------------- */
  function blacklistCfg() {
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'blacklist.json'), 'utf8')); } catch (e) { return []; }
  }

  /* ---------------- 采集端：拉取监控配置 ---------------- */
  app.get('/api/agent/monitor-config', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const c = cfg();
    res.json({
      ok: true,
      screenEnabled: c.screenEnabled,
      screenInterval: c.screenInterval,
      screenQuality: c.screenQuality,
      screenMaxWidth: c.screenMaxWidth,
      onlyWhenActive: c.onlyWhenActive,
      idleSeconds: c.idleSeconds,
      activityEnabled: c.activityEnabled,
      retainDays: c.retainDays,
      agentUpdate: { hash: agentPkgHash() },
      blacklist: blacklistCfg(),
    });
  });

  /* ---------------- 管理端：配置读写 ---------------- */
  app.get('/api/monitor/config', canWatch, (req, res) => {
    res.json({ ok: true, config: cfg() });
  });

  app.put('/api/monitor/config', canConfig, (req, res) => {
    const before = cfg();
    const after = setCfg(req.body || {});
    const keys = ['screenEnabled', 'screenInterval', 'screenQuality', 'screenMaxWidth', 'onlyWhenActive', 'idleSeconds', 'retainDays', 'activityEnabled'];
    const changed = keys.filter((k) => String(before[k]) !== String(after[k]));
    if (changed.length) audit(req, 'monitor_config', { type: 'system', id: 'monitor', name: '监控配置' },
      '修改监控参数：' + changed.map((k) => ({ screenEnabled: '截图开关', screenInterval: '截图间隔', screenQuality: '画质', screenMaxWidth: '分辨率', onlyWhenActive: '仅活动时截图', idleSeconds: '空闲判定', retainDays: '保留天数', activityEnabled: '行为记录' }[k] || k)).join('、'));
    res.json({ ok: true, config: after });
  });

  const allDevices = () => Object.values((store && store.devices) || {});

  /* ---------------- 管理端：监控总览 ---------------- */
  app.get('/api/monitor/overview', canWatch, (req, res) => {
    const devices = allDevices();
    const now = Date.now();
    const c = cfg();
    const rows = devices.map((dev) => {
      const id = dev.id;
      const m = meta.get(id);
      // 内存没有则回落到磁盘（服务重启后）
      let shot = m || null;
      if (!shot) {
        for (let back = 0; back < 3 && !shot; back++) {
          const d = new Date(now - back * 86400000);
          const day = dayKey(d);
          const dir = path.join(SCREEN_DIR, id, day);
          if (!fs.existsSync(dir)) continue;
          const files = fs.readdirSync(dir).filter((f) => /\.jpg$/i.test(f)).sort();
          if (!files.length) continue;
          const last = files[files.length - 1];
          shot = { at: parseFrameTs(day, last), day, file: last };
        }
      }
      // 最新行为
      const act = lastActivity(id);
      return {
        id,
        hostname: dev.hostname || '',
        owner: (dev.asset && dev.asset.owner) || dev.loginName || '',
        department: (dev.asset && dev.asset.department) || '',
        online: store.isOnline ? store.isOnline(dev) : (now - (dev.lastSeen || 0) < 45000),
        manual: !!dev.manual,
        lastSeen: dev.lastSeen || 0,
        shotAt: shot ? shot.at : 0,
        day: shot ? shot.day : '',
        file: shot ? shot.file : '',
        app: act ? act.app : '',
        title: act ? act.title : '',
        appAt: act ? act.at : 0,
      };
    });
    rows.sort((a, b) => (b.shotAt || 0) - (a.shotAt || 0));
    res.json({
      ok: true,
      config: c,
      serverTime: now,
      onlineCount: rows.filter((r) => r.online).length,
      shootingCount: rows.filter((r) => r.shotAt && now - r.shotAt < Math.max(120000, c.screenInterval * 3000)).length,
      devices: rows,
    });
  });

  function lastActivity(id) {
    try {
      const now = Date.now();
      for (let back = 0; back < 2; back++) {
        const day = dayKey(new Date(now - back * 86400000));
        const f = path.join(ACT_DIR, id, day + '.ndjson');
        if (!fs.existsSync(f)) continue;
        const rows = readActivity(id, day);
        if (rows.length) return rows[rows.length - 1];
      }
    } catch (e) { }
    return null;
  }

  /* ---------------- 管理端：帧列表 / 单帧 ---------------- */
  app.get('/api/screens/:id/days', canWatch, (req, res) => {
    const id = safeId(req.params.id);
    const root = path.join(SCREEN_DIR, id);
    if (!fs.existsSync(root)) return res.json({ ok: true, days: [] });
    const days = [];
    for (const d of fs.readdirSync(root)) {
      if (!/^\d{8}$/.test(d)) continue;
      const dir = path.join(root, d);
      let cnt = 0;
      try { cnt = fs.readdirSync(dir).filter((f) => /\.jpg$/i.test(f)).length; } catch (e) { }
      if (cnt) days.push({ day: d, count: cnt });
    }
    days.sort((a, b) => (a.day < b.day ? 1 : -1));
    res.json({ ok: true, days });
  });

  app.get('/api/screens/:id/frames', canWatch, (req, res) => {
    const id = safeId(req.params.id);
    const day = String(req.query.date || dayKey());
    if (!/^\d{8}$/.test(day)) return res.status(400).json({ ok: false, error: '日期格式错误' });
    const dir = path.join(SCREEN_DIR, id, day);
    if (!fs.existsSync(dir)) return res.json({ ok: true, day, frames: [] });
    const frames = fs.readdirSync(dir)
      .filter((f) => /\.jpg$/i.test(f))
      .sort()
      .map((f) => ({ f, ts: parseFrameTs(day, f) }))
      .filter((x) => x.ts);
    if (frames.length) {
      audit(req, 'screen_view', { type: 'device', id, name: findName(id) }, '查看屏幕回放 ' + day + '（' + frames.length + ' 帧）');
    }
    res.json({ ok: true, day, frames });
  });

  function findName(id) {
    const dev = store.get ? store.get(id) : null;
    return dev ? (dev.hostname || id) : id;
  }

  app.get('/api/screens/:id/frame/:day/:file', canWatch, (req, res) => {
    const id = safeId(req.params.id);
    const day = String(req.params.day);
    const file = path.basename(String(req.params.file));
    if (!/^\d{8}$/.test(day) || !/^[\w\-]+\.jpg$/i.test(file)) return res.status(400).end();
    const fp = path.join(SCREEN_DIR, id, day, file);
    if (!fs.existsSync(fp)) return res.status(404).end();
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.type('image/jpeg');
    fs.createReadStream(fp).pipe(res);
  });

  /* ---------------- 管理端：全天回放打包下载（ZIP，store 不压缩） ---------------- */
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(buf) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  /* files: [{ name, data(Buffer), time(DOS), date(DOS) }] → ZIP Buffer */
  function zipStore(files) {
    const parts = [], central = [];
    let offset = 0;
    for (const e of files) {
      const nameBuf = Buffer.from(e.name, 'utf8');
      const crc = crc32(e.data);
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);           // version needed
      lh.writeUInt16LE(0x0800, 6);       // UTF-8 文件名
      lh.writeUInt16LE(0, 8);            // store 不压缩
      lh.writeUInt16LE(e.time || 0, 10);
      lh.writeUInt16LE(e.date || 0, 12);
      lh.writeUInt32LE(crc, 14);
      lh.writeUInt32LE(e.data.length, 18);
      lh.writeUInt32LE(e.data.length, 22);
      lh.writeUInt16LE(nameBuf.length, 26);
      lh.writeUInt16LE(0, 28);
      parts.push(lh, nameBuf, e.data);
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0);
      ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
      ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(0, 10);
      ch.writeUInt16LE(e.time || 0, 12); ch.writeUInt16LE(e.date || 0, 14);
      ch.writeUInt32LE(crc, 16);
      ch.writeUInt32LE(e.data.length, 20); ch.writeUInt32LE(e.data.length, 24);
      ch.writeUInt16LE(nameBuf.length, 28);
      ch.writeUInt32LE(offset, 42);
      central.push(Buffer.concat([ch, nameBuf]));
      offset += 30 + nameBuf.length + e.data.length;
    }
    const cd = Buffer.concat(central);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(cd.length, 12);
    eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, cd, eocd]);
  }
  function dosDateTime(ts) {
    const d = new Date(ts);
    return {
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
      date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    };
  }

  app.get('/api/screens/:id/export', canWatch, (req, res) => {
    const id = safeId(req.params.id);
    const day = String(req.query.date || dayKey());
    if (!/^\d{8}$/.test(day)) return res.status(400).json({ ok: false, error: '日期格式错误' });
    const dir = path.join(SCREEN_DIR, id, day);
    if (!fs.existsSync(dir)) return res.status(404).json({ ok: false, error: '这一天没有回放记录' });
    const files = fs.readdirSync(dir).filter((f) => /\.jpg$/i.test(f)).sort();
    if (!files.length) return res.status(404).json({ ok: false, error: '这一天没有回放记录' });
    const dev = store.get ? store.get(id) : null;
    const host = (dev && dev.hostname) || id;
    const owner = (dev && dev.asset && dev.asset.owner) || '';
    const entries = [];
    const manifest = [
      '屏幕回放打包记录', '',
      '设备：' + host,
      '使用人：' + (owner || '未指定'),
      '日期：' + day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6, 8),
      '帧数：' + files.length, '',
      '文件名            对应时间', '----------------  --------',
    ];
    files.forEach((f, i) => {
      let data;
      try { data = fs.readFileSync(path.join(dir, f)); } catch (e) { return; }
      const name = 'frame_' + pad(i + 1) + '.jpg';
      const ts = parseFrameTs(day, f);
      const dt = dosDateTime(ts || Date.now());
      entries.push({ name, data, time: dt.time, date: dt.date });
      manifest.push(name + '     ' + (ts ? clockText(ts) : f));
    });
    const mText = Buffer.from('\uFEFF' + manifest.join('\r\n'), 'utf8');
    entries.push({ name: 'record.txt', data: mText, ...dosDateTime(Date.now()) });
    const zip = zipStore(entries);
    audit(req, 'screen_export', { type: 'device', id, name: host }, '打包下载屏幕回放 ' + day + '（' + files.length + ' 帧）');
    const dl = 'screen_' + id + '_' + day + '.zip';
    const dlUtf8 = '屏幕回放_' + String(host).replace(/[\\/:*?"<>|]/g, '_') + '_' + day + '.zip';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition',
      'attachment; filename="' + dl + '"; filename*=UTF-8\'\'' + encodeURIComponent(dlUtf8));
    res.setHeader('Content-Length', zip.length);
    res.send(zip);
  });
  /* ---------------- 管理端：全天回放导出 MP4 录像 ---------------- */
  app.get('/api/screens/:id/video', canWatch, (req, res) => {
    const id = safeId(req.params.id);
    const day = String(req.query.date || dayKey());
    if (!/^\d{8}$/.test(day)) return res.status(400).json({ ok: false, error: '日期格式错误' });
    const dir = path.join(SCREEN_DIR, id, day);
    if (!fs.existsSync(dir)) return res.status(404).json({ ok: false, error: '这一天没有回放记录' });
    const files = fs.readdirSync(dir).filter((f) => /\.jpg$/i.test(f)).sort();
    if (files.length < 2) return res.status(404).json({ ok: false, error: '帧数不足，无法生成录像' });
    const FF = '/usr/local/bin/ffmpeg';
    if (!fs.existsSync(FF)) return res.status(501).json({ ok: false, error: '服务器未安装 ffmpeg，无法生成 MP4' });
    const maxGap = Math.max(1, Math.min(120, Number(req.query.gap) || 30));
    const tsOf = (f) => {
      const t = String(f).replace(/\D/g, '').slice(0, 6);
      return t.length === 6 ? Number(t.slice(0, 2)) * 3600 + Number(t.slice(2, 4)) * 60 + Number(t.slice(4, 6)) : null;
    };
    const tmp = require('os').tmpdir();
    const listF = path.join(tmp, 'hwa_video_' + id + '_' + day + '.txt');
    const outF = path.join(tmp, 'hwa_video_' + id + '_' + day + '.mp4');
    try {
      const lines = [];
      for (let i = 0; i < files.length; i++) {
        let dur = '';
        if (i + 1 < files.length) {
          const a = tsOf(files[i]), b = tsOf(files[i + 1]);
          const gap = (a != null && b != null && b > a) ? b - a : 1;
          dur = '\nduration ' + Math.min(Math.max(gap, 0.5), maxGap);
        }
        lines.push("file '" + path.join(dir, files[i]) + "'" + dur);
      }
      lines.push("file '" + path.join(dir, files[files.length - 1]) + "'\nduration 1");
      fs.writeFileSync(listF, lines.join('\n'));
    } catch (e) {
      return res.status(500).json({ ok: false, error: '生成清单失败：' + e.message });
    }
    const cp = require('child_process');
    const proc = cp.spawn(FF, ['-y', '-f', 'concat', '-safe', '0', '-i', listF,
      '-c:v', 'libx264', '-r', '10', '-pix_fmt', 'yuv420p', '-vf', 'scale=1280:-2', outF],
      { stdio: ['ignore', 'ignore', 'ignore'] });
    let done = false;
    proc.on('error', () => {
      if (done) return; done = true;
      try { fs.unlinkSync(listF); } catch (_) {}
      res.status(501).json({ ok: false, error: 'ffmpeg 启动失败' });
    });
    proc.on('close', (code) => {
      if (done) return; done = true;
      fs.unlink(listF, () => {});
      const okFile = fs.existsSync(outF) && fs.statSync(outF).size > 0;
      if (code !== 0 || !okFile) {
        try { fs.unlinkSync(outF); } catch (_) {}
        return res.status(500).json({ ok: false, error: 'MP4 生成失败（ffmpeg 退出码 ' + code + '）' });
      }
      const dev = store.get ? store.get(id) : null;
      const host = (dev && dev.hostname) || id;
      audit(req, 'screen_video', { type: 'device', id, name: host },
        '导出屏幕录像 MP4 ' + day + '（' + files.length + ' 帧）');
      const dl = 'screen_video_' + id + '_' + day + '.mp4';
      const dlUtf8 = '录屏_' + String(host).replace(/[\\/:*?"<>|]/g, '_') + '_' + day + '.mp4';
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition',
        'attachment; filename="' + dl + '"; filename*=UTF-8\'\'' + encodeURIComponent(dlUtf8));
      res.setHeader('Content-Length', fs.statSync(outF).size);
      const stream = fs.createReadStream(outF);
      stream.pipe(res);
      stream.on('close', () => { try { fs.unlinkSync(outF); } catch (_) {} });
    });
  });
  function clockText(ts) {
    const d = new Date(ts);
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  /* ---------------- 管理端：行为时间线 ---------------- */
  function readActivity(id, day) {
    const f = path.join(ACT_DIR, id, day + '.ndjson');
    if (!fs.existsSync(f)) return [];
    const out = [];
    try {
      const txt = fs.readFileSync(f, 'utf8');
      for (const line of txt.split('\n')) {
        if (!line.trim()) continue;
        try { out.push(JSON.parse(line)); } catch (e) { }
      }
    } catch (e) { }
    out.sort((a, b) => a.at - b.at);
    return out;
  }

  app.get('/api/activity/summary', canActivity, (req, res) => {
    const day = String(req.query.date || dayKey());
    if (!/^\d{8}$/.test(day)) return res.status(400).json({ ok: false, error: '日期格式错误' });
    const devices = allDevices();
    const out = [];
    for (const dev of devices) {
      const rows = readActivity(dev.id, day);
      if (!rows.length) continue;
      const agg = aggregate(rows, day);
      out.push({
        id: dev.id,
        hostname: dev.hostname || '',
        owner: (dev.asset && dev.asset.owner) || dev.loginName || '',
        department: (dev.asset && dev.asset.department) || '',
        online: store.isOnline ? store.isOnline(dev) : (Date.now() - (dev.lastSeen || 0) < 45000),
        firstAt: rows[0].at,
        lastAt: rows[rows.length - 1].at,
        activeMs: agg.activeMs,
        apps: agg.apps.slice(0, 12),
        current: rows[rows.length - 1],
      });
    }
    out.sort((a, b) => b.activeMs - a.activeMs);
    res.json({ ok: true, day, rows: out });
  });

  app.get('/api/activity/:id', canActivity, (req, res) => {
    const id = safeId(req.params.id);
    const day = String(req.query.date || dayKey());
    if (!/^\d{8}$/.test(day)) return res.status(400).json({ ok: false, error: '日期格式错误' });
    const rows = readActivity(id, day);
    audit(req, 'activity_view', { type: 'device', id, name: findName(id) }, '查看行为记录 ' + day);
    res.json({ ok: true, day, rows: rows.slice(-3000) });
  });

  function aggregate(rows, day) {
    const HOLD = 10 * 60 * 1000; // 单条记录最长计入 10 分钟（防止电脑关机被算成整天）
    const dayEnd = new Date(
      Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)) + 1
    ).getTime();
    const now = Math.min(Date.now(), dayEnd);
    const map = new Map();
    let activeMs = 0;
    for (let i = 0; i < rows.length; i++) {
      const cur = rows[i];
      const next = rows[i + 1];
      let end = next ? next.at : Math.min(now, cur.at + HOLD);
      end = Math.min(end, cur.at + HOLD);
      const dur = Math.max(0, end - cur.at);
      if (!dur) continue;
      const name = prettyApp(cur.app, cur.title);
      const rec = map.get(name) || { app: name, ms: 0, title: cur.title || '' };
      rec.ms += dur;
      if (cur.title) rec.title = cur.title;
      map.set(name, rec);
      if (!/^(idle|空闲)$/i.test(cur.app)) activeMs += dur;
    }
    const apps = [...map.values()].sort((a, b) => b.ms - a.ms);
    return { activeMs, apps };
  }

  function prettyApp(app, title) {
    const a = String(app || '').replace(/\.exe$/i, '');
    const map = {
      chrome: 'Chrome 浏览器', msedge: 'Edge 浏览器', firefox: 'Firefox', iexplore: 'IE 浏览器',
      WeChat: '微信', Weixin: '微信', QQ: 'QQ', DingTalk: '钉钉', wxwork: '企业微信',
      EXCEL: 'Excel', WINWORD: 'Word', POWERPNT: 'PowerPoint', OUTLOOK: 'Outlook',
      wps: 'WPS 文字', et: 'WPS 表格', wpp: 'WPS 演示', notepad: '记事本',
      explorer: '文件资源管理器', Code: 'VS Code', devenv: 'Visual Studio',
      cmd: '命令提示符', powershell: 'PowerShell', mstsc: '远程桌面',
      Taskmgr: '任务管理器', SnippingTool: '截图工具', 'SystemSettings': '系统设置',
      ApplicationFrameHost: '系统应用', 'LockApp': '锁屏', idle: '空闲', explorer_exe: '文件资源管理器',
    };
    return map[a] || map[a.toLowerCase()] || a || '未知';
  }

  /* ---------------- 管理端：存储占用 / 清理 ---------------- */
  function dirSize(p) {
    let total = 0, files = 0;
    try {
      for (const e of fs.readdirSync(p, { withFileTypes: true })) {
        const fp = path.join(p, e.name);
        if (e.isDirectory()) { const s = dirSize(fp); total += s.total; files += s.files; }
        else { try { total += fs.statSync(fp).size; files++; } catch (err) { } }
      }
    } catch (e) { }
    return { total, files };
  }

  app.get('/api/monitor/storage', canWatch, (req, res) => {
    const s = dirSize(SCREEN_DIR);
    const a = dirSize(ACT_DIR);
    res.json({ ok: true, screens: s, activity: a, config: cfg() });
  });

  app.post('/api/monitor/purge', canConfig, (req, res) => {
    const keep = Math.max(1, Math.min(180, Number((req.body || {}).keepDays) || cfg().retainDays));
    const days = purgeOld(keep);
    audit(req, 'monitor_purge', { type: 'system', id: 'monitor', name: '监控存储' }, '清理 ' + keep + ' 天前的截图与行为记录');
    res.json({ ok: true, removed: days, keepDays: keep });
  });

  function purgeOld(keepDays) {
    const limit = Date.now() - keepDays * 86400000;
    let removed = 0;
    for (const root of [SCREEN_DIR, ACT_DIR]) {
      let devs = [];
      try { devs = fs.readdirSync(root); } catch (e) { continue; }
      for (const dev of devs) {
        const dp = path.join(root, dev);
        let entries = [];
        try { entries = fs.readdirSync(dp, { withFileTypes: true }); } catch (e) { continue; }
        for (const e of entries) {
          const key = e.isDirectory() ? e.name : e.name.replace(/\.ndjson$/, '');
          if (!/^\d{8}$/.test(key)) continue;
          const ts = new Date(Number(key.slice(0, 4)), Number(key.slice(4, 6)) - 1, Number(key.slice(6, 8)) + 1).getTime();
          if (ts >= limit) continue;
          const fp = path.join(dp, e.name);
          try {
            if (e.isDirectory()) { for (const f of fs.readdirSync(fp)) fs.unlinkSync(path.join(fp, f)); fs.rmdirSync(fp); }
            else fs.unlinkSync(fp);
            removed++;
          } catch (err) { }
        }
      }
    }
    return removed;
  }

  // 每 6 小时自动清理一次
  setInterval(() => { try { purgeOld(cfg().retainDays); } catch (e) { } }, 6 * 3600 * 1000).unref?.();

  return { cfg, setCfg, SCREEN_DIR, ACT_DIR };
};
