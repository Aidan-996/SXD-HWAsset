'use strict';
/**
 * 数据备份与恢复
 * - 每天定时把 data 下的 JSON、签名单据 PNG（data/signs）与 config.json 复制到备份目录
 *   （不打包，直接可读、可直接恢复）
 * - 保留最近 N 份，自动清理更早的
 * - 支持手动立即备份、从任意一份备份恢复（恢复前会先自动备份当前数据）
 */
const fs = require('fs');
const path = require('path');
const db = require('./db');

module.exports = function mountBackup(ctx) {
  const { app, config, requirePerm, audit, ROOT, dirs, saveConfig, flush } = ctx;
  const DATA_DIR = dirs.data;
  const CONFIG_FILE = path.join(ROOT, 'config.json');

  const DEFAULTS = { enabled: true, dir: '', time: '02:00', keep: 14 };
  /* 同一秒内连续备份时追加序号，避免目录撞名把上一份备份覆盖 */
  const NAME_RE = /^data-\d{8}-\d{6}(?:-\d+)?$/;
  const cfg = () => Object.assign({}, DEFAULTS, config.backup || {});
  const saveCfg = () => {
    try {
      if (saveConfig) saveConfig();
      else fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf8');
    } catch (_) {}
  };

  function backupRoot() {
    const raw = String(cfg().dir || '').trim();
    if (!raw) return path.join(ROOT, 'backup');
    if (/^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('\\\\')) return path.normalize(raw);
    return path.join(ROOT, raw);
  }

  const pad = (n) => String(n).padStart(2, '0');
  function stamp(d) {
    const t = d || new Date();
    return t.getFullYear() + pad(t.getMonth() + 1) + pad(t.getDate()) + '-' + pad(t.getHours()) + pad(t.getMinutes()) + pad(t.getSeconds());
  }
  const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

  function dirSize(p) {
    let total = 0;
    let list = [];
    try { list = fs.readdirSync(p, { withFileTypes: true }); } catch (_) { return 0; }
    for (const e of list) {
      const fp = path.join(p, e.name);
      try {
        if (e.isDirectory()) total += dirSize(fp);
        else total += fs.statSync(fp).size;
      } catch (_) {}
    }
    return total;
  }

  /* 递归复制目录，返回复制的文件数（用于签名图片这类非 JSON 数据） */
  function copyDirInto(src, dest) {
    let n = 0;
    try {
      fs.mkdirSync(dest, { recursive: true });
      for (const e of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, e.name);
        const d = path.join(dest, e.name);
        if (e.isDirectory()) n += copyDirInto(s, d);
        else if (e.isFile()) { try { fs.copyFileSync(s, d); n += 1; } catch (_) {} }
      }
    } catch (_) {}
    return n;
  }

  /* --------------------------- 执行备份 --------------------------- */
  function runBackup(trigger) {
    /* 先把内存中尚未落库的改动写进数据库，否则快照可能少最近 1-2 秒的操作 */
    try { if (typeof flush === 'function') flush(); } catch (_) {}
    const root = backupRoot();
    fs.mkdirSync(root, { recursive: true });
    let name = 'data-' + stamp();
    let seq = 1;
    while (fs.existsSync(path.join(root, name))) {
      seq += 1;
      name = 'data-' + stamp() + '-' + seq;
    }
    const dest = path.join(root, name);
    fs.mkdirSync(dest, { recursive: true });

    let files = 0;
    let bytes = 0;
    /* SQLite 一致性快照（VACUUM INTO），比直接拷贝数据库文件安全 */
    const dbDest = path.join(dest, 'hwasset.db');
    try {
      db.get().exec("VACUUM INTO '" + dbDest.replace(/'/g, "''") + "'");
      files += 1;
      bytes += fs.statSync(dbDest).size;
    } catch (e) {
      console.error('[backup] 数据库快照失败：' + e.message);
      try { fs.copyFileSync(db.file(), dbDest); files += 1; bytes += fs.statSync(dbDest).size; } catch (_) {}
    }
    try { fs.copyFileSync(CONFIG_FILE, path.join(dest, 'config.json')); files += 1; bytes += fs.statSync(CONFIG_FILE).size; } catch (_) {}
    /* 签名单据的 PNG 在库里存的是文件名，图片本体单独备份；截图体积大不纳入。 */
    const signsDir = path.join(DATA_DIR, 'signs');
    if (fs.existsSync(signsDir)) {
      files += copyDirInto(signsDir, path.join(dest, 'signs'));
      bytes += dirSize(signsDir);
    }

    const meta = { name, at: Date.now(), trigger: trigger || 'manual', files, bytes, version: config.version || '' };
    fs.writeFileSync(path.join(dest, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');

    prune(root);
    try { fs.writeFileSync(path.join(root, '.last-run'), ymd(new Date()) + ' ' + new Date().toLocaleString('zh-CN'), 'utf8'); } catch (_) {}
    return meta;
  }

  function prune(root) {
    let keep = Number(cfg().keep) || 14;
    keep = Math.max(1, Math.min(365, keep));
    let dirs = [];
    try {
      dirs = fs.readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isDirectory() && NAME_RE.test(e.name))
        .map((e) => e.name)
        .sort()
        .reverse();
    } catch (_) { return; }
    for (const name of dirs.slice(keep)) {
      try { fs.rmSync(path.join(root, name), { recursive: true, force: true }); } catch (_) {}
    }
  }

  function lastRun() {
    try { return fs.readFileSync(path.join(backupRoot(), '.last-run'), 'utf8').split(' ')[0] || ''; } catch (_) { return ''; }
  }

  function list() {
    const root = backupRoot();
    if (!fs.existsSync(root)) return [];
    const out = [];
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (!e.isDirectory() || !NAME_RE.test(e.name)) continue;
      const p = path.join(root, e.name);
      let meta = null;
      try { meta = JSON.parse(fs.readFileSync(path.join(p, 'meta.json'), 'utf8')); } catch (_) {}
      out.push({
        name: e.name,
        at: meta && meta.at ? meta.at : fs.statSync(p).mtimeMs,
        trigger: (meta && meta.trigger) || '',
        files: (meta && meta.files) || 0,
        bytes: (meta && meta.bytes) || dirSize(p),
      });
    }
    out.sort((a, b) => (a.name < b.name ? 1 : -1));
    return out;
  }

  /* --------------------------- 自动定时 --------------------------- */
  let running = false;
  function tick() {
    const c = cfg();
    if (!c.enabled || running) return;
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(c.time || '02:00'));
    if (!m) return;
    const hh = Math.max(0, Math.min(23, Number(m[1])));
    const mm = Math.max(0, Math.min(59, Number(m[2])));
    const now = new Date();
    if (now.getHours() !== hh || now.getMinutes() !== mm) return;
    if (lastRun() === ymd(now)) return;
    running = true;
    try { runBackup('auto'); } catch (e) { console.error('自动备份失败：' + e.message); }
    running = false;
  }
  setInterval(tick, 30 * 1000);

  /* --------------------------- 接口 --------------------------- */
  app.get('/api/settings/backup', requirePerm('settings.edit'), (req, res) => {
    const items = list();
    res.json({
      ok: true,
      config: cfg(),
      dir: backupRoot(),
      dataDir: DATA_DIR,
      lastRun: lastRun(),
      total: items.reduce((s, x) => s + (x.bytes || 0), 0),
      items: items.slice(0, 30),
      dataSize: dirSize(DATA_DIR),
    });
  });

  app.post('/api/settings/backup', requirePerm('settings.edit'), (req, res) => {
    const b = req.body || {};
    const old = config.backup || (config.backup = {});
    if (b.enabled !== undefined) old.enabled = !!b.enabled;
    if (b.dir !== undefined) {
      const raw = String(b.dir).trim();
      if (raw) {
        const target = /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('\\\\') ? path.normalize(raw) : path.join(ROOT, raw);
        try {
          fs.mkdirSync(target, { recursive: true });
          fs.writeFileSync(path.join(target, '.wtest'), 'ok');
          fs.unlinkSync(path.join(target, '.wtest'));
        } catch (e) {
          return res.status(400).json({ ok: false, error: '备份目录不可写：' + e.message });
        }
      }
      old.dir = raw;
    }
    if (b.time !== undefined) {
      const t = String(b.time).trim();
      if (!/^\d{1,2}:\d{2}$/.test(t)) return res.status(400).json({ ok: false, error: '备份时间格式应为 HH:MM' });
      old.time = t;
    }
    if (b.keep !== undefined) old.keep = Math.max(1, Math.min(365, Number(b.keep) || 14));
    saveCfg();
    let meta = null;
    if (b.runNow) { try { meta = runBackup('manual'); } catch (e) { return res.status(500).json({ ok: false, error: e.message }); } }
    audit(req, 'backup_config', { type: 'settings', name: '数据备份' },
      '设置：' + (old.enabled ? '每日 ' + old.time : '已关闭') + '，保留 ' + old.keep + ' 份' + (meta ? '，并立即备份' : ''));
    res.json({ ok: true, config: cfg(), dir: backupRoot(), created: meta });
  });

  app.post('/api/settings/backup/run', requirePerm('settings.edit'), (req, res) => {
    try {
      const meta = runBackup('manual');
      audit(req, 'backup_run', { type: 'settings', name: '数据备份' }, '手动备份：' + meta.name);
      res.json({ ok: true, created: meta });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  app.post('/api/settings/backup/restore', requirePerm('settings.edit'), (req, res) => {
    const name = String((req.body || {}).name || '').trim();
    if (!NAME_RE.test(name)) return res.status(400).json({ ok: false, error: '备份名称无效' });
    const src = path.join(backupRoot(), name);
    if (!fs.existsSync(src)) return res.status(404).json({ ok: false, error: '备份不存在或已被清理' });
    try {
      runBackup('before-restore'); // 恢复前先保住当前数据
      const dbSrc = path.join(src, 'hwasset.db');
      let n = 0;
      if (fs.existsSync(dbSrc)) {
        db.close();                                  // 先释放句柄和 WAL
        const target = db.file();
        fs.copyFileSync(dbSrc, target);
        for (const suffix of ['-wal', '-shm']) {
          try { fs.unlinkSync(target + suffix); } catch (_) {}
        }
        n += 1;
      } else {
        throw new Error('该备份不含数据库文件（可能是旧版 JSON 备份），请手工导入');
      }
      const signsSrc = path.join(src, 'signs');
      if (fs.existsSync(signsSrc)) n += copyDirInto(signsSrc, path.join(DATA_DIR, 'signs'));
      audit(req, 'backup_restore', { type: 'settings', name: '数据备份' }, '恢复备份：' + name + '（' + n + ' 项）');
      res.json({ ok: true, restored: n, needRestart: true });
      // 让计划任务把服务拉起来，恢复立即生效
      setTimeout(() => { try { process.exit(1); } catch (_) {} }, 1200);
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  app.post('/api/settings/backup/delete', requirePerm('settings.edit'), (req, res) => {
    const name = String((req.body || {}).name || '').trim();
    if (!NAME_RE.test(name)) return res.status(400).json({ ok: false, error: '备份名称无效' });
    const target = path.join(backupRoot(), name);
    if (!fs.existsSync(target)) return res.status(404).json({ ok: false, error: '备份不存在' });
    try {
      fs.rmSync(target, { recursive: true, force: true });
      audit(req, 'backup_delete', { type: 'settings', name: '数据备份' }, '删除备份：' + name);
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  return { runBackup, list };
};
