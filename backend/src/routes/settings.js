'use strict';
/** 系统设置、存储路径、邮件测试、打印留痕 */
const fs = require('fs');
const { ROLES } = require('../auxdata');
const path = require('path');

module.exports = function mount(ctx) {
  const { app, ROOT, DIRS, config, saveConfigFile, resolveDir, requireAuth, requirePerm,
    audit, publicUser, alertMod, ONLINE_TIMEOUT_MS, VERSION, mailer, store, shutdown, flush } = ctx;
  const { mergedOptions } = require('../services/options')({ store, config });
  const DATA_DIR = DIRS.data;
  const LOGS_DIR = DIRS.logs;
  const SCREENS_DIR = DIRS.screens;
  const ACTIVITY_DIR = DIRS.activity;

app.get('/api/settings', requireAuth, (req, res) => {
  const isAdmin = req.user && req.user.role === 'admin';
  const smtp = config.smtp || {};
  res.json({
    ok: true,
    user: publicUser(req.user),
    settings: {
      title: config.title,
      org: config.org || '苏州首鑫达网络科技有限公司',
      phone: config.phone || '',
      cardNote: config.cardNote || '',
      agentToken: isAdmin ? config.agentToken : '',
      agentServer: config.agentServer || '',
      port: config.port,
      onlineTimeout: ONLINE_TIMEOUT_MS,
      version: VERSION,
      hasPassword: !!config.password,
      options: mergedOptions(),
      roles: Object.values(ROLES).map((r) => ({ key: r.key, name: r.name, desc: r.desc })),
      smtp: isAdmin ? {
        enabled: !!smtp.enabled, host: smtp.host || '', port: smtp.port || (smtp.secure ? 465 : 25),
        secure: !!smtp.secure, user: smtp.user || '', hasPass: !!smtp.pass,
        from: smtp.from || '', fromName: smtp.fromName || '', to: smtp.to || [],
        alertMail: smtp.alertMail !== false,
      } : null,
      thermal: alertMod.thermalCfg(),
      storage: isAdmin ? {
        config: config.storage || {},
        effective: DIRS,
      } : null,
      backup: isAdmin ? {
        enabled: (config.backup || {}).enabled !== false,
        dir: (config.backup || {}).dir || '',
        time: (config.backup || {}).time || '02:00',
        keep: Number((config.backup || {}).keep) || 14,
      } : null,
    },
  });
});

app.post('/api/settings', requirePerm('settings.edit'), (req, res) => {
  const b = req.body || {};
  const changed = [];
  if (b.title !== undefined) {
    const t = String(b.title).trim().slice(0, 60);
    if (t) { config.title = t; changed.push('系统名称'); }
  }
  if (b.org !== undefined) { config.org = String(b.org).trim().slice(0, 60); changed.push('单位名称'); }
  if (b.phone !== undefined) { config.phone = String(b.phone).trim().slice(0, 40); changed.push('报修电话'); }
  if (b.cardNote !== undefined) { config.cardNote = String(b.cardNote).trim().slice(0, 120); changed.push('资料卡备注'); }
  if (b.smtp && req.user && req.user.role === 'admin') {
    const s = b.smtp;
    const old = config.smtp || (config.smtp = {});
    if (s.enabled !== undefined) old.enabled = !!s.enabled;
    if (s.host !== undefined) old.host = String(s.host).trim().slice(0, 120);
    if (s.port !== undefined) old.port = Number(s.port) || 25;
    if (s.secure !== undefined) old.secure = !!s.secure;
    if (s.user !== undefined) old.user = String(s.user).trim().slice(0, 120);
    if (s.pass) old.pass = String(s.pass).slice(0, 120); // 留空表示不修改
    if (s.from !== undefined) old.from = String(s.from).trim().slice(0, 120);
    if (s.fromName !== undefined) old.fromName = String(s.fromName).trim().slice(0, 60);
    if (s.to !== undefined) old.to = (Array.isArray(s.to) ? s.to : String(s.to).split(/[,;，；\s]+/))
      .map((x) => String(x).trim()).filter((x) => /.+@.+\..+/.test(x)).slice(0, 10);
    if (s.alertMail !== undefined) old.alertMail = !!s.alertMail;
    changed.push('邮件推送设置');
  }
  if (b.thermal !== undefined) {
    const t = b.thermal || {};
    const old = config.thermal || (config.thermal = {});
    if (t.enabled !== undefined) old.enabled = !!t.enabled;
    if (t.mail !== undefined) old.mail = !!t.mail;
    for (const k of ['cpu', 'gpu', 'mem', 'disk', 'board', 'cooldownMin']) {
      if (t[k] !== undefined) {
        const n = Number(t[k]);
        if (Number.isFinite(n)) old[k] = n;
      }
    }
    changed.push('硬件温度告警阈值');
  }
  saveConfigFile();
  audit(req, 'settings_update', { type: 'settings', name: '系统设置' }, '更新：' + (changed.join('、') || '无变更'));
  res.json({ ok: true, title: config.title });
});

/* 兼容旧接口 */
app.post('/api/settings/title', requirePerm('settings.edit'), (req, res) => {
  const title = String((req.body || {}).title || '').trim().slice(0, 60);
  if (title) { config.title = title; saveConfigFile(); }
  audit(req, 'settings_update', { type: 'settings', name: '系统名称' }, '改为：' + title);
  res.json({ ok: true, title: config.title });});

/* ---------------------- 存储路径（数据 / 日志 / 截图 / 行为记录） ---------------------- */
async function copyTree(src, dst) {
  if (path.resolve(src) === path.resolve(dst)) return;
  try { await fs.promises.mkdir(dst, { recursive: true }); } catch (_) { return; }
  let list = [];
  try { list = await fs.promises.readdir(src, { withFileTypes: true }); } catch (_) { return; }
  for (const e of list) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) { await copyTree(s, d); }
    else if (e.isFile()) {
      try { await fs.promises.copyFile(s, d, fs.constants.COPYFILE_EXCL); } catch (_) {}
    }
  }
}

app.get('/api/settings/storage', requirePerm('settings.edit'), (req, res) => {
  res.json({ ok: true, config: config.storage || {}, effective: DIRS, root: ROOT });
});

app.post('/api/settings/storage', requirePerm('settings.edit'), async (req, res) => {
  const b = req.body || {};
  const pick = (v) => String(v === undefined || v === null ? '' : v).trim().slice(0, 240);
  const next = {
    dataDir: pick(b.dataDir),
    logsDir: pick(b.logsDir),
    screensDir: pick(b.screensDir),
    activityDir: pick(b.activityDir),
  };
  const effData = next.dataDir ? resolveDir(next.dataDir, path.join(ROOT, 'data')) : path.join(ROOT, 'data');
  const effLogs = next.logsDir ? resolveDir(next.logsDir, path.join(ROOT, 'logs')) : path.join(ROOT, 'logs');
  const effScreens = next.screensDir ? resolveDir(next.screensDir, path.join(effData, 'screens')) : path.join(effData, 'screens');
  const effAct = next.activityDir ? resolveDir(next.activityDir, path.join(effData, 'activity')) : path.join(effData, 'activity');

  for (const [label, p] of [['数据目录', effData], ['日志目录', effLogs], ['屏幕截图目录', effScreens], ['行为记录目录', effAct]]) {
    if (path.resolve(p) === path.resolve(ROOT)) {
      return res.status(400).json({ ok: false, error: label + '不能设为程序根目录' });
    }
    try {
      fs.mkdirSync(p, { recursive: true });
      fs.writeFileSync(path.join(p, '.wtest'), 'ok');
      fs.unlinkSync(path.join(p, '.wtest'));
    } catch (e) {
      return res.status(400).json({ ok: false, error: label + '不可写：' + e.message });
    }
  }

  if (b.migrate) {
    // 先落盘并 checkpoint，确保拷贝到的主库文件包含最近的改动；-wal/-shm 不参与拷贝
    try { if (typeof flush === 'function') flush(); } catch (_) {}
    try { require('../db').get().pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
    await copyTree(DATA_DIR, effData);
    await copyTree(LOGS_DIR, effLogs);
    await copyTree(SCREENS_DIR, effScreens);
    await copyTree(ACTIVITY_DIR, effAct);
  }

  config.storage = next;
  try { saveConfigFile(); }
  catch (e) { return res.status(500).json({ ok: false, error: '保存配置失败：' + e.message }); }
  audit(req, 'storage_update', { type: 'settings', name: '存储路径' },
    '数据=' + effData + '；日志=' + effLogs + '；截图=' + effScreens + (b.migrate ? '（已迁移）' : ''));
  res.json({ ok: true, needRestart: true, effective: { data: effData, logs: effLogs, screens: effScreens, activity: effAct } });
});

/* 重启服务（改完存储路径等配置后立即生效；由计划任务自动拉起） */
app.post('/api/restart', requirePerm('settings.edit'), (req, res) => {
  audit(req, 'service_restart', { type: 'settings', name: '服务端' }, '通过设置页重启服务');
  res.json({ ok: true, message: '服务正在重启，约 10 秒后自动恢复' });
  setTimeout(() => { if (typeof shutdown === 'function') shutdown(1); else process.exit(1); }, 800);
});

/* ---------------------- SMTP 邮件设置 ---------------------- */
app.post('/api/mail/test', requirePerm('settings.edit'), async (req, res) => {
  const b = req.body || {};
  /* 以已保存配置为底，表单值覆盖；授权码留空则沿用已保存的 */
  const saved = config.smtp || {};
  const cfg = Object.assign({}, saved, b.smtp || {});
  if (!cfg.pass) cfg.pass = saved.pass || '';
  if (!cfg.pass) {
    return res.status(400).json({ ok: false, error: '请填写 SMTP 授权码（留空时请先在设置里保存过授权码）' });
  }
  /* to 既可能是数组也可能是「a@x.com, b@y.com」这样的字符串，统一成数组 */
  const rawTo = b.to || cfg.to || [];
  const to = (Array.isArray(rawTo) ? rawTo : String(rawTo).split(/[,;、\s]+/))
    .map((x) => String(x).trim()).filter(Boolean);
  if (!cfg.host || !cfg.from || !to.length) {
    return res.status(400).json({ ok: false, error: '请先填写 SMTP 服务器、发件人和收件人' });
  }
  try {
    await mailer.sendOnce(cfg, {
      to,
      subject: '【测试邮件】' + (config.title || 'IT资产管理系统'),
      html: '<div style="font-family:Microsoft YaHei,sans-serif"><h2 style="color:#0f172a">✉️ 邮件推送配置成功</h2>'
        + '<p style="color:#475569">这是 ' + (config.title || 'IT资产管理系统') + ' 发出的测试邮件。</p>'
        + '<p style="color:#94a3b8;font-size:12px">' + new Date().toLocaleString('zh-CN') + '</p></div>',
    });
    audit(req, 'mail_test', { type: 'settings', name: '邮件推送' }, '测试邮件发送成功：' + to.join(','));
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: '发送失败：' + e.message });
  }
});

/* 打印留痕（标签 / 资料卡 / 单据，由前端批量打印时调用一次） */
app.post('/api/audit/print', requireAuth, (req, res) => {
  const b = req.body || {};
  audit(req, 'qr_print', { type: b.kind || 'print', name: b.title || '打印' },
    '打印 ' + (Number(b.count) || 0) + ' 份' + (b.names ? '：' + String(b.names).slice(0, 180) : ''));
  res.json({ ok: true });
});


};
