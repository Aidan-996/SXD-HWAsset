'use strict';
/**
 * 数据库入口：SQLite（better-sqlite3，同步 API）。
 * - 数据文件：<data>/hwasset.db，WAL 模式
 * - 首次启动自动从旧的 data/*.json 导入（导入后原文件改名 .migrated 留档）
 */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

let db = null;
let dbFile = '';

function open(dataDir) {
  if (db) return db;
  fs.mkdirSync(dataDir, { recursive: true });
  dbFile = path.join(dataDir, 'hwasset.db');
  db = new Database(dbFile);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  require('./migrate')(db, dataDir);
  return db;
}

function get() {
  if (!db) throw new Error('数据库尚未初始化');
  return db;
}

function file() {
  return dbFile;
}

function close() {
  if (!db) return;
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
  db.close();
  db = null;
}

module.exports = { open, get, file, close };
