'use strict';
/** 应用组装：Express、WebSocket、路由与各业务模块挂载 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const { ROLES, ACTIONS, PERMS, ROLE_PERMS, permsOf, hasPerm } = require('./auxdata');
const deviceView = require('./services/device-view');
const { summarize, buildStats, pushUsage } = deviceView;
const { txt, toGB } = require('./lib/text');
const { fmtTime } = require('./lib/fmt');
const runtime = require('./runtime');
const { logLine } = require('./lib/log');

module.exports = function createApp(ctx) {
  const {
    config, store, aux, DIRS, ROOT, PUBLIC_DIR, VERSION, TRUST_PROXY,
    auth, saveConfigFile, resolveDir,
  } = ctx;

  deviceView.bind(store);

  const app = express();
  app.disable('x-powered-by');
  if (TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS) || 1);
  app.use(express.json({ limit: '4mb' }));

  const server = http.createServer(app);

  /* ---------------- WebSocket：实时推送 ---------------- */
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (!req.url.startsWith('/ws')) return socket.destroy();
    if (!auth.userOf(req)) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });
  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.send(JSON.stringify({ type: 'hello', serverTime: Date.now(), onlineTimeout: ctx.ONLINE_TIMEOUT_MS }));
  });
  setInterval(() => {
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) return ws.terminate();
      ws.isAlive = false;
      ws.ping();
    });
  }, 30000);
  function broadcast(obj) {
    const msg = JSON.stringify(obj);
    wss.clients.forEach((ws) => {
      if (ws.readyState === 1) { try { ws.send(msg); } catch (_) {} }
    });
  }

  /* ---------------- 在线状态 ---------------- */
  const presence = require('./services/presence')({ store, aux, broadcast });

  /* ---------------- 基础路由 ---------------- */
  require('./routes/auth')({
    app, config, aux, VERSION, audit: auth.audit, clientIp: auth.clientIp,
    publicUser: auth.publicUser, userOf: auth.userOf, sidOf: auth.sidOf,
    requireAuth: auth.requireAuth, loginFails: auth.loginFails, loginLocked: auth.loginLocked,
    LOGIN_MAX_FAIL: auth.LOGIN_MAX_FAIL, LOGIN_LOCK_MS: auth.LOGIN_LOCK_MS,
    SESSION_TTL: auth.SESSION_TTL,
  });

  /* ---------------- 告警模块先挂载：采集端上报要用到 alertMod ---------------- */
  const mailer = require('./mailer');
  const alertMod = require('./alerts')({
    app, fs, path, crypto: require('crypto'), config, store, aux, ROLES, ACTIONS,
    requireAuth: auth.requireAuth, requireWrite: auth.requireWrite, requireRole: auth.requireRole,
    requirePerm: auth.requirePerm, audit: auth.audit, broadcast, mailer,
    summarize, txt, toGB, fmtTime, publicUser: auth.publicUser, dirs: DIRS,
  });
  runtime.alertMod = alertMod;

  /* ---------------- 采集端、设备、扫码页、字典、设置 ---------------- */
  const identity = require('./lib/assetIdentity').createGuard(require('./db').get(), store, (id, name, detail) => {
    try {
      aux.addLog({ userId: 'system', username: 'system', name: '系统', role: 'admin', action: 'asset_conflict',
        targetType: 'device', targetId: id, targetName: name, detail, ip: '' });
    } catch (_) { console.error('资产冲突已隔离，写入审计记录失败'); }
  });
  require('./routes/vcenter')({ app, store, identity, requireAuth: auth.requireAuth, requirePerm: auth.requirePerm });
  require('./routes/agent')({
    identity,
    app, config, store, aux, alertMod, broadcast, summarize, pushUsage, presence,
  });
  require('./routes/devices')({
    app, config, store, requireAuth: auth.requireAuth, requirePerm: auth.requirePerm,
    audit: auth.audit, broadcast, summarize, pushUsage, buildStats, hasPerm,
    ONLINE_TIMEOUT_MS: ctx.ONLINE_TIMEOUT_MS,
  });
  require('./routes/public')({ app, store, config });
  require('./routes/rmm')({
    app, config, store, aux, broadcast, dirs: DIRS,
    requireAuth: auth.requireAuth, requirePerm: auth.requirePerm, audit: auth.audit,
  });
  require('./routes/catalog')({
    app, store, config, saveConfigFile, requireAuth: auth.requireAuth,
    requirePerm: auth.requirePerm, audit: auth.audit, broadcast,
  });
  require('./routes/settings')({
    app, ROOT, DIRS, config, saveConfigFile, resolveDir,
    requireAuth: auth.requireAuth, requirePerm: auth.requirePerm, audit: auth.audit,
    publicUser: auth.publicUser, alertMod, ONLINE_TIMEOUT_MS: ctx.ONLINE_TIMEOUT_MS,
    VERSION, mailer, store, shutdown: ctx.shutdown, flush: ctx.flush,
  });

  /* ---------------- 业务扩展模块 ---------------- */
  require('./routes/extras')({
    app, fs, crypto: require('crypto'), config, store, aux, ROLES, ACTIONS,
    requireAuth: auth.requireAuth, requireWrite: auth.requireWrite, requireRole: auth.requireRole,
    requirePerm: auth.requirePerm, audit: auth.audit,
    PERMS, ROLE_PERMS, permsOf, hasPerm,
    summarize, txt, toGB, fmtTime, publicUser: auth.publicUser, broadcast, pushUsage,
  });
  require('./monitor')({
    app, fs, path, crypto: require('crypto'), config, store, aux, ROLES, ACTIONS,
    requireAuth: auth.requireAuth, requireWrite: auth.requireWrite, requireRole: auth.requireRole,
    requirePerm: auth.requirePerm, audit: auth.audit, broadcast, dirs: DIRS,
  });
  require('./printers')({
    app, fs, path, crypto: require('crypto'), config, store, aux,
    requireAuth: auth.requireAuth, requirePerm: auth.requirePerm, audit: auth.audit,
    broadcast, mailer, dirs: DIRS,
  });
  require('./backup')({ app, config, requirePerm: auth.requirePerm, audit: auth.audit, ROOT, dirs: DIRS, saveConfig: saveConfigFile, flush: ctx.flush });
  require('./remote')({
    app, config, store, requirePerm: auth.requirePerm, audit: auth.audit, broadcast,
    hasPerm, ROOT, dirs: DIRS, saveConfig: saveConfigFile,
  });
  require('./maintenance')({
    app, store, requireAuth: auth.requireAuth, requirePerm: auth.requirePerm,
    audit: auth.audit, broadcast, dirs: DIRS,
  });

  /* ---------------- 静态资源与兜底 ---------------- */
  app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });
  app.use('/api', (req, res) => {
    res.status(404).json({ ok: false, error: '接口不存在：' + req.method + ' ' + req.path });
  });
  app.use((err, req, res, next) => {
    const msg = (err && err.stack) || String(err || '');
    try { logLine('请求处理异常 ' + req.method + ' ' + req.originalUrl + '：' + msg); } catch (_) {}
    if (res.headersSent) return next(err);
    const isApi = String(req.path || '').startsWith('/api/');
    const tooLarge = err && (err.type === 'entity.too.large' || err.code === 'LIMIT_FILE_SIZE');
    const badJson = err && err.type === 'entity.parse.failed';
    const code = tooLarge ? 413 : badJson ? 400 : 500;
    const text = tooLarge ? '提交内容过大' : badJson ? '提交的数据格式不正确' : '服务器内部错误，请查看运行日志';
    if (isApi) return res.status(code).json({ ok: false, error: text });
    res.status(code).type('text/plain; charset=utf-8').send(text);
  });

  /* 定期广播概览统计（多端同步在线率） */
  setInterval(() => {
    if (wss.clients.size) broadcast({ type: 'stats', stats: buildStats() });
  }, 10000);

  return { app, server, wss, broadcast, alertMod, presence };
};
