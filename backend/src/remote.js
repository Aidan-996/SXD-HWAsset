'use strict';
/**
 * 远程协助（远程桌面）
 * ------------------------------------------------------------
 * 管理员在网页发起协助 → 采集端轮询到会话 → 持续上传屏幕帧 →
 * 网页展示实时画面，并可以把鼠标 / 键盘 / 文字回传给采集端执行。
 *
 * 全程零第三方依赖，帧数据只保存在内存里，不落盘，会话结束即释放。
 */
const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
module.exports = function mountRemote(ctx) {
  const { app, config, store, requirePerm, audit, broadcast, hasPerm } =
    Object.assign({ broadcast: () => {}, hasPerm: () => false }, ctx);

  /* 版本号比较：4.10.0 > 4.9.0（不能用字符串直接比） */
  function cmpVer(a, b) {
    const pa = String(a || '0').split('.').map((x) => parseInt(x, 10) || 0);
    const pb = String(b || '0').split('.').map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i] || 0;
      const y = pb[i] || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }

  /* 会话可见性：发起人本人、系统管理员、或被授予远程控制权限的人 */
  function canSee(s, u) {
    if (!s || !u) return false;
    if (u.role === 'admin') return true;
    if (s.createdById && s.createdById === u.id) return true;
    return hasPerm(u, 'remote.control');
  }

  const sessions = new Map(); // sid -> session
  const byDevice = new Map(); // deviceId -> sid
  const FRAME_LIMIT = '8mb';
  const INPUT_MAX = 400;

  function cfg() {
    const c = (config && config.remote) || {};
    return {
      enabled: c.enabled !== false,
      /* 1280 宽在 1080p 屏上仍清晰，但采集端截图+JPEG 编码耗时比 1600 少约 40%，明显更跟手 */
      maxWidth: Math.max(640, Math.min(3840, Number(c.maxWidth) || 1280)),
      quality: Math.max(30, Math.min(90, Number(c.quality) || 50)),
      /* 目标帧率给到 12：采集端会按"本帧耗时"自动扣减等待时间，
         性能好的电脑能跑到 10fps 左右，老机器则受自身采集耗时限制，不会硬撑 */
      fps: Math.max(1, Math.min(20, Number(c.fps) || 12)),
      timeoutSec: Math.max(20, Math.min(600, Number(c.timeoutSec) || 120)),
    };
  }

  function agentOk(req) {
    const tk = req.headers['x-agent-token'] || req.query.token;
    return !!(config.agentToken && tk === config.agentToken);
  }
  /* 被控端目前都是 Windows，但允许 POSIX 绝对路径便于测试与将来扩展 */
  function isAbsPath(p) {
    return /^[A-Za-z]:[\\/]/.test(p) || /^\\\\/.test(p) || /^\//.test(p);
  }
  function safeId(v) {
    return String(v || '').replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 64);
  }
  function devOf(id) {
    return (store.devices && store.devices[id]) || null;
  }
  function devHost(id) {
    const d = devOf(id);
    return (d && d.hostname) || id;
  }

  function sessionStatus(s) {
    if (s.ended) return 'ended';
    const now = Date.now();
    if (!s.lastPollAt) return 'pending';
    const t = cfg().timeoutSec * 1000;
    if (now - s.lastPollAt > t) return 'paused';
    return 'active';
  }

  function pub(s) {
    return {
      ok: true,
      sid: s.id,
      deviceId: s.deviceId,
      hostname: devHost(s.deviceId),
      user: (function () { try { const d = store.get(s.deviceId); return (d && d.user) || ''; } catch (e) { return ''; } })(),
      control: !!s.control,
      status: sessionStatus(s),
      startedAt: s.createdAt,
      lastPollAt: s.lastPollAt || 0,
      lastFrameAt: s.lastFrameAt || 0,
      seq: s.seq || 0,
      w: (s.frame && s.frame.w) || 0,
      h: (s.frame && s.frame.h) || 0,
      fps: cfg().fps,
    };
  }

  function wakeWaiters(s) {
    if (!s || !s.waiters || !s.waiters.length) return;
    const list = s.waiters.splice(0, s.waiters.length);
    for (const fn of list) { try { fn(); } catch (_) {} }
  }

  function endSession(s, reason) {
    if (!s || s.ended) return;
    s.ended = true;
    s.endedAt = Date.now();
    try { fs.appendFileSync('/tmp/rmm-debug.log', 'ENDED ' + s.id + ' reason=' + reason + ' t=' + new Date().toISOString() + '\n'); } catch (e) {}

    s.frame = null;
    s.inputs = [];
    wakeWaiters(s);
    if (byDevice.get(s.deviceId) === s.id) byDevice.delete(s.deviceId);
    try { broadcast({ type: 'remote-end', sid: s.id, deviceId: s.deviceId, reason: reason || 'ended' }); } catch (_) {}
  }

  function activeFor(deviceId) {
    const sid = byDevice.get(deviceId);
    if (!sid) return null;
    const s = sessions.get(sid);
    if (!s || s.ended) { byDevice.delete(deviceId); return null; }
    return s;
  }

  /* -------------------- 网页端：发起 / 查看 / 控制 -------------------- */

  app.post('/api/remote/start', requirePerm('remote.control'), (req, res) => {
    const c = cfg();
    if (!c.enabled) return res.status(400).json({ ok: false, error: '远程协助功能已关闭' });
    const deviceId = safeId((req.body || {}).deviceId);
    const dev = devOf(deviceId);
    if (!dev) return res.status(404).json({ ok: false, error: '设备不存在' });
    if (dev.manual) return res.status(400).json({ ok: false, error: '这是台账登记设备，未安装采集端，无法远程协助' });
    if (!store.isOnline(dev)) return res.status(400).json({ ok: false, error: '设备当前离线，请先确认电脑已开机并联网' });

    const old = activeFor(deviceId);
    if (old) {
      old.control = (req.body || {}).control !== false;
      return res.json(Object.assign(pub(old), { reused: true }));
    }

    const sid = crypto.randomBytes(12).toString('hex');
    const s = {
      id: sid,
      deviceId,
      control: (req.body || {}).control !== false,
      createdAt: Date.now(),
      createdBy: (req.user && (req.user.name || req.user.username)) || '',
      createdById: (req.user && req.user.id) || '',
      lastPollAt: 0,
      lastFrameAt: 0,
      seq: 0,
      frame: null,
      inputs: [],
      waiters: [],
      ended: false,
    };
    sessions.set(sid, s);
    byDevice.set(deviceId, sid);
    audit(req, 'remote_start', { type: 'device', id: deviceId, name: devHost(deviceId) },
      s.control ? '发起远程协助（可控制）' : '发起远程协助（仅查看）');
    broadcast({ type: 'remote-start', sid, deviceId });
    res.json(pub(s));
  });

  /* 切换当前会话的控制权限（仅拥有 remote.control 的账号可操作） */
  app.post('/api/remote/:sid/control', requirePerm('remote.control'), (req, res) => {
    const s = sessions.get(safeId(req.params.sid));
    if (!s || s.ended) return res.status(404).json({ ok: false, error: '会话已结束' });
    if (!canSee(s, req.user)) return res.status(403).json({ ok: false, error: '无权操作该远程会话' });
    s.control = !!(req.body && req.body.control);
    try {
      audit(req, 'remote_control', { type: 'device', id: s.deviceId, name: devHost(s.deviceId) },
        s.control ? '开启远程协助控制' : '关闭远程协助控制（仅查看）');
    } catch (_) {}
    res.json(pub(s));
  });

  app.get('/api/remote/sessions', requirePerm('remote.view'), (req, res) => {
    const rows = [];
    sessions.forEach((s) => {
      if (s.ended) return;
      if (!canSee(s, req.user)) return;
      rows.push(pub(s));
    });
    res.json({ ok: true, sessions: rows });
  });

  app.get('/api/remote/:sid', requirePerm('remote.view'), (req, res) => {
    const s = sessions.get(safeId(req.params.sid));
    if (!s) return res.status(404).json({ ok: false, error: '会话不存在或已结束' });
    if (!canSee(s, req.user)) return res.status(403).json({ ok: false, error: '无权查看该远程会话' });
    res.json(pub(s));
  });

  /* 最新一帧（内存直出，不落盘）
     ?after=<seq>&wait=1 时长轮询：没有更新帧就挂起最多 1.2 秒，一有新帧立即返回，
     解决"网页端每 160ms 盲目重下一张旧图"造成的延迟与带宽浪费。 */
  app.get('/api/remote/:sid/frame', requirePerm('remote.view'), (req, res) => {
    const s = sessions.get(safeId(req.params.sid));
    if (!s) return res.status(204).end();
    // 先校验归属，再看有没有画面：否则可以通过 204/403 的差异探测别人的会话是否存在
    if (!canSee(s, req.user)) return res.status(403).end();

    const after = parseInt(req.query.after, 10) || 0;
    const longWait = String(req.query.wait || '') === '1';

    const seqNo = () => String(s.seq || 0);
    const sendEmpty = () => {
      if (res.headersSent || res.writableEnded) return;
      res.set('Cache-Control', 'no-store');
      res.set('X-Frame-Seq', seqNo());
      res.status(204).end();
    };
    const sendFrame = () => {
      if (res.headersSent || res.writableEnded) return;
      if (s.ended || !s.frame || !s.frame.buf) return sendEmpty();
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.set('X-Frame-Seq', String(s.frame.seq || s.seq || 0));
      res.set('X-Frame-W', String(s.frame.w || 0));
      res.set('X-Frame-H', String(s.frame.h || 0));
      res.type('image/jpeg').send(s.frame.buf);
    };

    // 已经有比客户端更新的帧（或首帧请求），立刻返回
    if (!longWait || !after || (s.seq || 0) > after) return sendFrame();

    let done = false;
    const cleanup = () => {
      const i = s.waiters.indexOf(wake);
      if (i >= 0) s.waiters.splice(i, 1);
    };
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      cleanup();
      sendEmpty(); // 超时无新帧：返回 204，客户端保持当前画面并继续等
    }, 1200);
    const wake = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sendFrame();
    };
    s.waiters.push(wake);
    res.on('close', () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      cleanup();
    });
  });

  /* 鼠标 / 键盘 / 文字事件：入队，等采集端下一次取帧时回传 */
  app.post('/api/remote/:sid/input', requirePerm('remote.control'), (req, res) => {
    const s = sessions.get(safeId(req.params.sid));
    if (!s || s.ended) return res.status(404).json({ ok: false, error: '会话已结束' });
    if (!canSee(s, req.user)) return res.status(403).json({ ok: false, error: '无权操作该远程会话' });
    if (!s.control) return res.status(403).json({ ok: false, error: '当前会话为仅查看模式' });
    const list = Array.isArray((req.body || {}).events) ? req.body.events : [];
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      const t = String(e.t || '');
      if (['m', 'c', 'k', 'w', 'txt'].indexOf(t) < 0) continue;
      if (s.inputs.length >= INPUT_MAX) s.inputs.shift();
      s.inputs.push(e);
    }
    res.json({ ok: true, queued: s.inputs.length });
  });

  app.post('/api/remote/:sid/end', requirePerm('remote.view'), (req, res) => {
    const s = sessions.get(safeId(req.params.sid));
    if (!s) return res.json({ ok: true });
    if (!canSee(s, req.user)) return res.status(403).json({ ok: false, error: '无权结束该远程会话' });
    const wasActive = !s.ended;
    endSession(s, 'user');
    if (wasActive) {
      audit(req, 'remote_end', { type: 'device', id: s.deviceId, name: devHost(s.deviceId) }, '结束远程协助');
    }
    setTimeout(() => sessions.delete(s.id), 60000);
    res.json({ ok: true });
  });

  /* -------------------- 采集端接口 -------------------- */

  /* 采集端轮询：有没有需要我接管的会话 */
  app.get('/api/agent/remote', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const deviceId = safeId(req.query.device || req.query.id);
    if (!deviceId) return res.status(400).json({ ok: false, error: '缺少设备标识' });
    const s = activeFor(deviceId);
    if (!s) {
      const fq = takeFileReq(deviceId);
      return res.json({ ok: true, mode: 'idle', fileReq: fq });
    }
    s.lastPollAt = Date.now();
    const c = cfg();
    res.json({
      ok: true,
      mode: 'active',
      sid: s.id,
      control: !!s.control,
      intervalMs: Math.round(1000 / c.fps),
      maxWidth: c.maxWidth,
      quality: c.quality,
      inputs: s.inputs.splice(0, s.inputs.length),
    });
  });

  /* 采集端上传屏幕帧，响应里带回待执行的输入事件 */
  app.post('/api/agent/remote/frame',
    express.raw({ type: () => true, limit: FRAME_LIMIT }),
    (req, res) => {
      if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
      const s = sessions.get(safeId(req.query.sid));
      if (!s || s.ended) return res.json({ ok: true, active: false, reason: 'ended' });
      const buf = Buffer.isBuffer(req.body) ? req.body : null;
      if (!buf || buf.length < 200) return res.status(400).json({ ok: false, error: '画面内容为空' });

      const now = Date.now();
      s.lastPollAt = now;
      s.lastFrameAt = now;
      s.seq = (s.seq || 0) + 1;
      s.frame = {
        buf,
        w: Number(req.query.w) || 0,
        h: Number(req.query.h) || 0,
        seq: s.seq,
        at: now,
      };
      // 有新帧了，立刻唤醒所有挂起的长轮询请求（网页端零等待拿到画面）
      wakeWaiters(s);
      const inputs = s.inputs.splice(0, s.inputs.length);
      res.json({ ok: true, active: true, seq: s.seq, inputs, fileReq: takeFileReq(s.deviceId) });
    });

  /* 采集端主动报告会话结束（例如用户点了断开） */
  app.post('/api/agent/remote/close', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const s = sessions.get(safeId((req.body || {}).sid || req.query.sid));
    if (s) { try { fs.appendFileSync('/tmp/rmm-debug.log', 'CLOSE ' + s.id + ' reason=' + ((req.body || {}).reason || 'agent') + ' t=' + new Date().toISOString() + '\n'); } catch (e) {} endSession(s, (req.body || {}).reason || 'agent'); }
    res.json({ ok: true });
  });

  /* -------------------- 远程文件浏览 -------------------- */
  const fileReqs = new Map();   // reqId -> {id, deviceId, type, path, dispatched, done, result, error, tmp, size, name}
  const FILE_WAIT_MS = 12000;

  function newFileReq(deviceId, type, p, target) {
    const id = crypto.randomBytes(10).toString('hex');
    const r = { id, deviceId, type, path: p, target: String(target || ''), createdAt: Date.now(), dispatched: false, done: false, result: null, error: '', tmp: '', size: 0, name: '', message: '' };
    fileReqs.set(id, r);
    return r;
  }

  /* 从待办队列取一条发给采集端（不重复投递） */
  function takeFileReq(deviceId) {
    let found = null;
    fileReqs.forEach((r) => {
      if (!found && !r.done && !r.dispatched && r.deviceId === deviceId) found = r;
    });
    if (found) found.dispatched = true;
    return found ? { reqId: found.id, type: found.type, path: found.path, target: found.target } : null;
  }

  function fileGuard(deviceId) {
    const dev = devOf(deviceId);
    if (!dev) return '设备不存在';
    if (dev.manual) return '台账登记设备未安装采集端';
    if (!store.isOnline(dev)) return '设备当前离线';
    return '';
  }

  function waitFile(r, res, onDone) {
    const t0 = Date.now();
    let finished = false;
    const stop = () => {
      finished = true;
      clearInterval(timer);
    };
    const timer = setInterval(() => {
      if (finished) return;
      if (!fileReqs.has(r.id)) {
        stop();
        if (!res.headersSent) res.status(410).json({ ok: false, error: '请求已失效，请重试' });
        return;
      }
      if (r.done) {
        stop();
        fileReqs.delete(r.id);
        if (res.headersSent || res.writableEnded) return;
        if (r.error) return res.status(502).json({ ok: false, error: r.error });
        return onDone(r, res);
      }
      if (Date.now() - t0 > FILE_WAIT_MS) {
        stop();
        fileReqs.delete(r.id);
        // 远程文件能力自采集端 v4.0.0 起提供；旧版采集端会静默忽略指令，表现为超时
        const dev = devOf(r.deviceId);
        const ver = (dev && dev.agentVersion) || '';
        const old = ver && cmpVer(ver, '4.0.0') < 0;
        if (!res.headersSent) {
          return res.status(504).json({ ok: false, error: old
            ? '对方电脑采集端版本过旧（v' + ver + '），不支持远程文件。请在那台电脑上用最新安装包重新运行 install.bat 升级'
            : '对方电脑没有响应，请确认设备在线并已升级到最新版采集端' });
        }
      }
    }, 200);
    // 浏览器提前断开时停止轮询，避免无意义的定时器与写已关闭响应
    res.on('close', stop);
  }

  /* 网页端：列出目录（path 为空 = 列出所有磁盘） */
  app.get('/api/remote-files/:deviceId', requirePerm('remote.files'), (req, res) => {
    const deviceId = safeId(req.params.deviceId);
    const g = fileGuard(deviceId);
    if (g) return res.status(400).json({ ok: false, error: g });
    const p = String(req.query.path || '').slice(0, 500);
    const r = newFileReq(deviceId, 'list', p);
    waitFile(r, res, (rr, rs) => rs.json({ ok: true, path: rr.path, items: rr.result || [] }));
  });

  /* 网页端：下载文件（采集端先上传到服务端临时文件，再流式回给浏览器） */
  app.get('/api/remote-files/:deviceId/download', requirePerm('remote.files'), (req, res) => {
    const deviceId = safeId(req.params.deviceId);
    const g = fileGuard(deviceId);
    if (g) return res.status(400).json({ ok: false, error: g });
    const p = String(req.query.path || '').slice(0, 800);
    if (!p) return res.status(400).json({ ok: false, error: '缺少文件路径' });
    const r = newFileReq(deviceId, 'download', p);
    waitFile(r, res, (rr, rs) => {
      try { audit(req, 'remote_file', { type: 'device', id: deviceId, name: devHost(deviceId) }, '下载远程文件：' + rr.path); } catch (_) {}
      let st = null;
      try { st = fs.statSync(rr.tmp); } catch (_) {}
      rs.set('Cache-Control', 'no-store');
      rs.set('Content-Type', 'application/octet-stream');
      rs.set('Content-Disposition', "attachment; filename=\"file.bin\"; filename*=UTF-8''" + encodeURIComponent(rr.name || 'file'));
      if (st) rs.set('Content-Length', String(st.size));
      const stream = fs.createReadStream(rr.tmp);
      const cleanup = () => { try { fs.unlinkSync(rr.tmp); } catch (_) {} };
      stream.pipe(rs);
      stream.on('close', cleanup);
      rs.on('close', () => { try { stream.destroy(); } catch (_) {} cleanup(); });
    });
  });

  /* 网页端：删除远程文件 / 文件夹 */
  app.post('/api/remote-files/:deviceId/delete', requirePerm('remote.files'), (req, res) => {
    const deviceId = safeId(req.params.deviceId);
    const g = fileGuard(deviceId);
    if (g) return res.status(400).json({ ok: false, error: g });
    const ver = (devOf(deviceId) || {}).agentVersion || '';
    if (ver && cmpVer(ver, '4.1.0') < 0) {
      return res.status(400).json({ ok: false, error: '对方采集端 v' + ver + ' 不支持删除，请在那台电脑上用最新安装包升级到 v4.1.0 及以上' });
    }
    const p = String((req.body || {}).path || '').slice(0, 800);
    if (!p || !isAbsPath(p)) return res.status(400).json({ ok: false, error: '只能删除绝对路径' });
    const r = newFileReq(deviceId, 'delete', p);
    waitFile(r, res, (rr, rs) => {
      try { audit(req, 'remote_file', { type: 'device', id: deviceId, name: devHost(deviceId) }, '删除远程文件：' + rr.path); } catch (_) {}
      rs.json({ ok: true, message: rr.message || '已删除' });
    });
  });

  /* 网页端：把远程文件 / 文件夹复制到远程另一目录 */
  app.post('/api/remote-files/:deviceId/copy', requirePerm('remote.files'), (req, res) => {
    const deviceId = safeId(req.params.deviceId);
    const g = fileGuard(deviceId);
    if (g) return res.status(400).json({ ok: false, error: g });
    const ver = (devOf(deviceId) || {}).agentVersion || '';
    if (ver && cmpVer(ver, '4.1.0') < 0) {
      return res.status(400).json({ ok: false, error: '对方采集端 v' + ver + ' 不支持复制，请在那台电脑上用最新安装包升级到 v4.1.0 及以上' });
    }
    const b = req.body || {};
    const p = String(b.path || '').slice(0, 800);
    const target = String(b.target || '').slice(0, 800);
    if (!p || !isAbsPath(p)) return res.status(400).json({ ok: false, error: '只能复制绝对路径' });
    if (!target || !isAbsPath(target)) return res.status(400).json({ ok: false, error: '请先进入目标文件夹再粘贴' });
    if (target.replace(/\\+$/, '').toLowerCase() === p.replace(/\\+$/, '').toLowerCase()) {
      return res.status(400).json({ ok: false, error: '目标目录与源位置相同，请切换到其它文件夹' });
    }
    const r = newFileReq(deviceId, 'copy', p, target);
    waitFile(r, res, (rr, rs) => {
      try { audit(req, 'remote_file', { type: 'device', id: deviceId, name: devHost(deviceId) }, '复制远程文件：' + rr.path + ' → ' + rr.target); } catch (_) {}
      rs.json({ ok: true, message: rr.message || '已复制' });
    });
  });

  /* 采集端：回传目录列表 */
  app.post('/api/agent/remote/file-result', express.json({ limit: '8mb' }), (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const b = req.body || {};
    const r = fileReqs.get(safeId(b.reqId));
    if (!r || r.done) return res.json({ ok: true, stale: true });
    if (b.error) {
      r.error = String(b.error).slice(0, 300);
      r.done = true;
      return res.json({ ok: true });
    }
    r.message = String(b.message || '').slice(0, 300);
    const items = Array.isArray(b.items) ? b.items : [];
    r.result = items.slice(0, 5000).map((it) => ({
      n: String(it.name || '').slice(0, 255),
      d: !!it.isDir,
      drv: !!it.drive,
      lbl: String(it.label || '').slice(0, 64),
      s: Number(it.size) || 0,
      free: Number(it.free) || 0,
      m: String(it.mtime || '').slice(0, 20),
    }));
    r.done = true;
    res.json({ ok: true });
  });

  /* 采集端：上传要下载的文件内容（流式落盘，避免 300MB 全部驻留内存） */
  app.post('/api/agent/remote/file-upload', (req, res) => {
    if (!agentOk(req)) return res.status(403).json({ ok: false, error: '采集端密钥无效' });
    const r = fileReqs.get(safeId(req.query.reqId));
    if (!r || r.done || r.type !== 'download') return res.status(410).json({ ok: false, error: '下载请求已失效，请重试' });

    const MAX = 320 * 1024 * 1024;
    const tmp = path.join(os.tmpdir(), 'hwa-file-' + r.id + '.bin');
    const ws = fs.createWriteStream(tmp);
    let bytes = 0;
    let tooBig = false;
    let failed = false;

    const fail = (msg, code) => {
      if (failed) return;
      failed = true;
      try { ws.destroy(); } catch (_) {}
      try { fs.unlinkSync(tmp); } catch (_) {}
      r.error = msg;
      r.done = true;
      if (!res.headersSent) res.status(code || 500).json({ ok: false, error: msg });
    };

    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX && !tooBig) {
        tooBig = true;
        fail('文件超过 320MB，服务端已中断接收', 413);
        try { req.destroy(); } catch (_) {}
      }
    });
    req.on('aborted', () => fail('上传被中断'));
    req.on('error', () => fail('上传被中断'));
    ws.on('error', () => fail('服务端暂存文件失败'));
    ws.on('finish', () => {
      if (failed) return;
      if (!bytes) {
        try { fs.unlinkSync(tmp); } catch (_) {}
        r.error = '文件内容为空';
        r.done = true;
        return res.status(400).json({ ok: false, error: '文件内容为空' });
      }
      r.tmp = tmp;
      r.size = bytes;
      r.name = path.basename(String(r.path || 'file')).slice(0, 200);
      r.done = true;
      res.json({ ok: true, size: bytes });
    });
    req.pipe(ws);
  });

  /* 会话保活 / 超时清理 */
  setInterval(() => {
    const now = Date.now();
    sessions.forEach((s) => {
      if (s.ended) {
        if (now - (s.endedAt || 0) > 120000) sessions.delete(s.id);
        return;
      }
      if (!s.lastPollAt && now - s.createdAt > 90000) {
        endSession(s, 'timeout'); // 采集端一直没响应
        return;
      }
      if (s.lastPollAt && now - s.lastPollAt > 180000) endSession(s, 'timeout');
      if (now - s.createdAt > 3 * 3600 * 1000) endSession(s, 'timeout');
    });
    /* 清理过期的文件请求 */
    fileReqs.forEach((r, k) => {
      if (r.done) { if (r.tmp) { try { fs.unlinkSync(r.tmp); } catch (_) {} } fileReqs.delete(k); return; }
      if (now - r.createdAt > 60000) fileReqs.delete(k);
    });
  }, 15000).unref?.();

  /* 设置项：远程画质 / 帧率 / 是否开启 */
  app.get('/api/settings/remote', requirePerm('settings.edit'), (req, res) => {
    res.json({ ok: true, config: cfg(), raw: (config && config.remote) || {} });
  });
  app.post('/api/settings/remote', requirePerm('settings.edit'), (req, res) => {
    const b = req.body || {};
    const num = (v, def, min, max) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return def;
      return Math.max(min, Math.min(max, Math.round(n)));
    };
    /* 未传的字段沿用当前生效值。以前 fps 默认写死 5、上限 10，与 cfg() 的默认 12 不一致，
       只改画质不传 fps 会把帧率悄悄降下来。 */
    const cur = cfg();
    config.remote = {
      enabled: b.enabled !== false,
      maxWidth: num(b.maxWidth, cur.maxWidth, 640, 3840),
      quality: num(b.quality, cur.quality, 30, 90),
      fps: num(b.fps, cur.fps, 1, 20),
      timeoutSec: num(b.timeoutSec, cur.timeoutSec, 20, 600),
    };
    try {
      if (ctx.saveConfig) ctx.saveConfig();
      else fs.writeFileSync(path.join(ctx.ROOT || path.resolve(__dirname, '..', '..'), 'config.json'), JSON.stringify(config, null, 2), 'utf8');
    } catch (_) {}
    audit(req, 'settings_update', { type: 'settings', name: '远程协助' },
      '画质 ' + config.remote.maxWidth + 'px / ' + config.remote.quality + '% / ' + config.remote.fps + 'fps');
    res.json({ ok: true, config: cfg() });
  });
};
