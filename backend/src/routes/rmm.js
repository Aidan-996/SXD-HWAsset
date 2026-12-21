'use strict';
/**
 * RMM 运维扩展路由：远程命令 / 软件清单 / 软件分发 / USB与黑名单事件
 * 边界：全部操作需权限点 + 审计留痕；命令与分发均由管理端发起、员工可感知。
 */
module.exports = function mount(ctx) {
  const { app, config, store, aux, broadcast, requireAuth, requirePerm, audit } = ctx;
  const express = require('express');
  const fs = require('fs');
  const path = require('path');

  const RMM_DIR = path.join(__dirname, '..', '..', 'data', 'rmm');
  const DIST_DIR = path.join(__dirname, '..', '..', 'data', 'dist');
  const DIST_META = path.join(DIST_DIR, 'packages.json');
  const DIST_STATUS = path.join(DIST_DIR, 'status.json');
  const BL_FILE = path.join(__dirname, '..', '..', 'data', 'blacklist.json');

  fs.mkdirSync(RMM_DIR, { recursive: true });
  fs.mkdirSync(DIST_DIR, { recursive: true });

  const agentOk = (req) => {
    const t = req.headers['x-agent-token'] || req.query.token;
    return config.agentToken && t === config.agentToken;
  };
  const hostOf = (id) => {
    try { const d = store.get(id); return (d && d.hostname) || id; } catch (_) { return id; }
  };
  const readJson = (p, def) => {
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return def; }
  };
  const writeJson = (p, obj) => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(obj), 'utf8');
  };

  /* ---------- 远程命令（管理端下发，采集端轮询执行） ---------- */
  const pendingCmds = new Map();   // deviceId -> { cmd, at }
  const cmdResults = new Map();    // deviceId -> { cmd, output, at }

  app.post('/api/rmm/:id/cmd', requirePerm('remote.control'), (req, res) => {
    const id = String(req.params.id || '');
    const cmd = String((req.body || {}).cmd || '').trim().slice(0, 2000);
    if (!id || !cmd) return res.status(400).json({ ok: false, error: '参数不完整' });
    pendingCmds.set(id, { cmd, at: Date.now() });
    audit(req, 'device_cmd', { type: 'device', id, name: hostOf(id) }, '远程命令：' + cmd.slice(0, 200));
    res.json({ ok: true });
  });

  app.get('/api/rmm/:id/cmd-last', requireAuth, (req, res) => {
    const r = cmdResults.get(String(req.params.id)) || null;
    res.json({ ok: true, result: r });
  });

  app.get('/api/agent/cmd-poll', (req, res) => {
    try { fs.appendFileSync('/tmp/rmm-debug.log', 'CMD-POLL id=' + String(req.query.id || '') + ' ok=' + agentOk(req) + ' t=' + new Date().toISOString() + '\n'); } catch (e) {}
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const id = String(req.query.id || '');
    const now = Date.now();
    for (const [k, v] of pendingCmds) { if (now - v.at > 300000) pendingCmds.delete(k); }
    const c = pendingCmds.get(id);
    if (!c) return res.json({ ok: true, cmd: '' });
    pendingCmds.delete(id);
    res.json({ ok: true, cmd: c.cmd });
  });

  app.post('/api/agent/cmd-result', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const b = req.body || {};
    const id = String(b.id || '');
    if (!id) return res.status(400).json({ ok: false });
    const rec = { cmd: String(b.cmd || '').slice(0, 500), output: String(b.output || '').slice(0, 65536), at: Date.now() };
    cmdResults.set(id, rec);
    aux.addLog({ userId: 'system', username: hostOf(id), name: hostOf(id), role: 'device',
      action: 'device_cmd', targetType: 'device', targetId: id, targetName: hostOf(id),
      detail: '命令执行完成：' + rec.cmd.slice(0, 100), ip: '' });
    res.json({ ok: true });
  });

  /* ---------- 软件清单 / 系统信息 ---------- */
  app.post('/api/agent/softinv', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const id = String((req.body || {}).id || '');
    if (!/^[A-Za-z0-9_\-]{1,64}$/.test(id)) return res.status(400).json({ ok: false });
    writeJson(path.join(RMM_DIR, id + '.json'), {
      at: Date.now(),
      software: (req.body || {}).software || [],
      sysinfo: (req.body || {}).sysinfo || null,
    });
    res.json({ ok: true });
  });

  app.get('/api/rmm/:id/softinv', requireAuth, (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[A-Za-z0-9_\-]{1,64}$/.test(id)) return res.status(400).json({ ok: false, error: 'id 不合法' });
    const p = path.join(RMM_DIR, id + '.json');
    if (!fs.existsSync(p)) return res.json({ ok: true, empty: true });
    const d = readJson(p, { empty: true });
    res.json({ ok: true, at: d.at || 0, software: d.software || [], sysinfo: d.sysinfo || null });
  });

  /* ---------- USB 接入 / 进程黑名单 事件 ---------- */
  app.post('/api/agent/event', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const b = req.body || {};
    const id = String(b.id || '');
    if (!/^[A-Za-z0-9_\-]{1,64}$/.test(id)) return res.status(400).json({ ok: false });
    const host = hostOf(id);
    const isUsb = b.type === 'usb';
    const detail = String(b.detail || '').slice(0, 300);
    aux.addLog({ userId: 'system', username: host, name: host, role: 'device',
      action: isUsb ? 'usb_insert' : 'blacklist_hit', targetType: 'device', targetId: id, targetName: host,
      detail: (isUsb ? 'USB 存储接入：' : '进程黑名单命中：') + detail, ip: '' });
    broadcast({
      type: 'agent-event',
      hostname: host,
      text: (isUsb ? 'USB 存储接入：' : '进程黑名单命中：') + detail,
    });
    res.json({ ok: true });
  });

  app.get('/api/rmm/blacklist', requirePerm('settings.edit'), (req, res) => {
    res.json({ ok: true, list: readJson(BL_FILE, []) });
  });
  app.put('/api/rmm/blacklist', requirePerm('settings.edit'), (req, res) => {
    const list = (req.body || {}).list;
    if (!Array.isArray(list)) return res.status(400).json({ ok: false, error: '格式错误' });
    const clean = list.map((x) => String(x || '').trim().slice(0, 64)).filter(Boolean).slice(0, 100);
    writeJson(BL_FILE, clean);
    audit(req, 'blacklist_update', { type: 'system', id: 'blacklist', name: '进程黑名单' },
      '更新进程黑名单（' + clean.length + ' 项）');
    res.json({ ok: true, list: clean });
  });

  /* ---------- NTP 时钟服务状态（只读展示；数据由 root 定时任务落盘，避免运行时 sudo） ---------- */
  app.get('/api/rmm/ntp', requirePerm('settings.edit'), (req, res) => {
    const fs = require('fs');
    const rd = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return ''; } };
    const live = rd('/opt/hwasset/data/ntp-live.txt');
    const acc = rd('/opt/hwasset/data/ntp-access.log');
    const updatedAt = (() => { try { return fs.statSync('/opt/hwasset/data/ntp-live.txt').mtimeMs; } catch (_) { return 0; } })();
    const [cSeg, tSeg] = live.split('===TRACK===');
    const clients = [];
    (cSeg || '').split('\n').forEach((l) => {
      const m = l.trim().match(/^(\d+\.\d+\.\d+\.\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)/);
      if (m && m[1] !== '127.0.0.1') clients.push({ ip: m[1], ntp: Number(m[2]) || 0, last: m[6] });
    });
    const tracking = {};
    (tSeg || '').split('\n').forEach((l) => {
      const m = l.match(/^(Reference ID|Stratum|Ref time|System time)(?:\s*\(UTC\))?\s*:? ?(.+)$/);
      if (m) tracking[m[1]] = m[2].trim();
    });
    const histMap = {};
    const history = [];
    acc.split('\n').forEach((l) => {
      const m = l.trim().match(/^(\S+ \S+) (\d+\.\d+\.\d+\.\d+)(?:\s|$)/);
      if (m) {
        const k = m[2];
        if (!histMap[k]) { histMap[k] = { ip: k, first: m[1], snaps: 0 }; history.push(histMap[k]); }
        histMap[k].snaps++;
        histMap[k].last = m[1];
      }
    });
    history.sort((a, b) => (b.last > a.last ? 1 : -1));
    res.json({ ok: true, clients, tracking, history, updatedAt });
  });

  /* ---------- 软件分发（服务器存放安装包，采集端下载静默安装） ---------- */
  const distAssign = new Map();    // deviceId -> { pkgId, name, args, url }
  const packages = () => readJson(DIST_META, {});
  const statuses = () => readJson(DIST_STATUS, {});
  const saveStatus = (obj) => writeJson(DIST_STATUS, obj);

  app.get('/api/rmm/dist/packages', requirePerm('settings.edit'), (req, res) => {
    res.json({ ok: true, packages: packages(), statuses: statuses(), assignments: [...distAssign.entries()].map(([k, v]) => ({ id: k, pkgId: v.pkgId, name: v.name })) });
  });

  app.put('/api/rmm/dist/upload/:pkgId', requirePerm('settings.edit'), express.raw({ limit: '800mb' }), (req, res) => {
    const pkgId = String(req.params.pkgId || '').replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 40);
    const file = String(req.query.file || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
    if (!pkgId || !file) return res.status(400).json({ ok: false, error: '参数不完整' });
    if (!req.body || !req.body.length) return res.status(400).json({ ok: false, error: '空文件' });
    const dir = path.join(DIST_DIR, pkgId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), req.body);
    const meta = packages();
    meta[pkgId] = { id: pkgId, file, name: String(req.query.label || file).slice(0, 80), args: String(req.query.args || '').slice(0, 200), size: req.body.length, at: Date.now() };
    writeJson(DIST_META, meta);
    audit(req, 'dist_publish', { type: 'system', id: pkgId, name: meta[pkgId].name }, '发布软件包：' + file + '（' + Math.round(req.body.length / 1024) + ' KB）');
    res.json({ ok: true, pkg: meta[pkgId] });
  });

  app.delete('/api/rmm/dist/:pkgId', requirePerm('settings.edit'), (req, res) => {
    const pkgId = String(req.params.pkgId || '').replace(/[^A-Za-z0-9_\-]/g, '');
    const meta = packages();
    if (!meta[pkgId]) return res.status(404).json({ ok: false, error: '不存在' });
    delete meta[pkgId];
    writeJson(DIST_META, meta);
    try { fs.rmSync(path.join(DIST_DIR, pkgId), { recursive: true, force: true }); } catch (e) {}
    audit(req, 'dist_publish', { type: 'system', id: pkgId }, '删除软件包');
    res.json({ ok: true });
  });
  app.post('/api/rmm/dist/assign', requirePerm('settings.edit'), (req, res) => {
    const b = req.body || {};
    const pkg = packages()[String(b.pkgId || '')];
    if (!pkg) return res.status(404).json({ ok: false, error: '软件包不存在' });
    const ids = Array.isArray(b.devices) ? b.devices.filter((x) => /^[A-Za-z0-9_\-]{1,64}$/.test(x)) : [];
    if (!ids.length) return res.status(400).json({ ok: false, error: '未选择设备' });
    ids.forEach((id) => distAssign.set(id, { pkgId: pkg.id, name: pkg.name, args: String(b.args || pkg.args || ''), url: '/api/agent/dist-download/' + pkg.id }));
    audit(req, 'dist_assign', { type: 'system', id: pkg.id, name: pkg.name },
      '下发软件包到 ' + ids.length + ' 台设备');
    res.json({ ok: true, assigned: ids.length });
  });

  app.get('/api/agent/dist-poll', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const id = String(req.query.id || '');
    const a = distAssign.get(id);
    if (!a) return res.json({ ok: true, pkgId: '' });
    res.json({ ok: true, pkgId: a.pkgId, name: a.name, args: a.args, url: a.url });
  });

  app.get('/api/agent/dist-download/:pkgId', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const pkg = packages()[String(req.params.pkgId || '')];
    if (!pkg) return res.status(404).json({ ok: false, error: '不存在' });
    const f = path.join(DIST_DIR, pkg.id, pkg.file);
    if (!fs.existsSync(f)) return res.status(404).json({ ok: false, error: '文件不存在' });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', fs.statSync(f).size);
    fs.createReadStream(f).pipe(res);
  });

  app.post('/api/agent/dist-status', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const b = req.body || {};
    const id = String(b.id || '');
    if (!id) return res.status(400).json({ ok: false });
    const st = statuses();
    st[id] = { pkgId: String(b.pkgId || ''), code: Number(b.code), at: Date.now() };
    saveStatus(st);
    distAssign.delete(id);
    aux.addLog({ userId: 'system', username: hostOf(id), name: hostOf(id), role: 'device',
      action: 'dist_run', targetType: 'device', targetId: id, targetName: hostOf(id),
      detail: '软件分发安装完成，退出码 ' + st[id].code, ip: '' });
    broadcast({ type: 'agent-event', hostname: hostOf(id), text: '软件分发完成（退出码 ' + st[id].code + '）' });
    res.json({ ok: true });
  });
};
