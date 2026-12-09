'use strict';
/** 一次性迁移：把旧版 data/*.json 导入 SQLite，原文件改名 .migrated 留档 */
const fs = require('fs');
const path = require('path');
const repo = require('./repo');

module.exports = function migrate(db, dataDir) {
  const done = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
  if (done) return;

  const p = (f) => path.join(dataDir, f);
  const read = (f) => {
    try { return JSON.parse(fs.readFileSync(p(f), 'utf8')); } catch (_) { return null; }
  };
  const archive = (f) => {
    try { fs.renameSync(p(f), p(f) + '.migrated'); } catch (_) {}
  };

  if (fs.existsSync(p('devices.json'))) {
    const raw = read('devices.json');
    if (raw && raw.devices) repo.sync('devices', Object.values(raw.devices), new Map());
    archive('devices.json');
  }

  if (fs.existsSync(p('aux.json'))) {
    const a = read('aux.json') || {};
    repo.sync('users', a.users || [], new Map());
    repo.sync('sessions', Object.entries(a.sessions || {}).map(([sid, s]) => Object.assign({ sid }, s)), new Map());
    if ((a.logs || []).length) repo.appendLogs(a.logs, 20000);
    repo.sync('forms', a.forms || [], new Map());
    repo.sync('stocktakes', a.stocktakes || [], new Map());
    repo.sync('consumables', a.consumables || [], new Map());
    repo.sync('budgets', Object.entries(a.budgets || {}).map(([year, row]) => Object.assign({ year }, row)), new Map());
    if (a.monitor) repo.settingSet('monitor', a.monitor);
    if (a.seq) repo.settingSet('seq', a.seq);
    archive('aux.json');
  }

  for (const [file, name] of [['printers.json', 'printers'], ['alerts.json', 'alerts'], ['maintenance.json', 'maintenance']]) {
    if (!fs.existsSync(p(file))) continue;
    const v = read(file);
    if (v != null) repo.docSet(name, v);
    archive(file);
  }

  db.prepare("INSERT OR REPLACE INTO meta (key,value) VALUES ('schema_version','1')").run();
};
