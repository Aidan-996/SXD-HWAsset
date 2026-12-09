'use strict';
/**
 * 数据访问层：只在这里写 SQL。
 * 业务模块通过 store / aux 的内存视图读，写操作最终落到这些函数。
 */
const { get } = require('./index');

const SPEC = {
  devices: {
    key: 'id',
    cols: [
      ['hostname', (o) => o.hostname || ''],
      ['department', (o) => (o.asset && o.asset.department) || ''],
      ['owner', (o) => (o.asset && o.asset.owner) || ''],
      ['last_seen', (o) => Number(o.lastSeen) || 0],
      ['updated_at', () => Date.now()],
    ],
  },
  users: {
    key: 'id',
    cols: [
      ['username', (o) => o.username || ''],
      ['role', (o) => o.role || ''],
      ['enabled', (o) => (o.enabled === false ? 0 : 1)],
    ],
  },
  sessions: {
    key: 'sid',
    cols: [
      ['user_id', (o) => o.userId || ''],
      ['exp', (o) => Number(o.exp) || 0],
    ],
  },
  forms: {
    key: 'id',
    cols: [
      ['created_at', (o) => Number(o.createdAt) || 0],
      ['status', (o) => o.status || ''],
    ],
  },
  stocktakes: {
    key: 'id',
    cols: [
      ['created_at', (o) => Number(o.createdAt) || 0],
      ['status', (o) => o.status || ''],
    ],
  },
  consumables: {
    key: 'id',
    cols: [['name', (o) => o.name || '']],
  },
  budgets: {
    key: 'year',
    cols: [],
  },
};

function columnsOf(spec) {
  const names = [spec.key].concat(spec.cols.map((c) => c[0])).concat(['json']);
  return names;
}

function upsertSql(table, spec) {
  const names = columnsOf(spec);
  const ph = names.map(() => '?').join(',');
  const sets = names.filter((n) => n !== spec.key).map((n) => `${n}=excluded.${n}`).join(',');
  return `INSERT INTO ${table} (${names.join(',')}) VALUES (${ph})
          ON CONFLICT(${spec.key}) DO UPDATE SET ${sets}`;
}

/** 读取整表为对象数组 */
function load(table) {
  const spec = SPEC[table];
  if (!spec) throw new Error('未知数据表：' + table);
  return get().prepare(`SELECT json FROM ${table}`).all().map((r) => JSON.parse(r.json));
}

/**
 * 把内存中的集合同步到数据库：只写入发生变化或新增的行，删除内存里已不存在的行。
 * @param {string} table 表名
 * @param {Array} items 对象数组
 * @param {Map<string,string>} saved 上次写入时的 key -> JSON（调用方持有，用于增量判断）
 * @returns {Map<string,string>} 新的快照
 */
function sync(table, items, saved) {
  const spec = SPEC[table];
  if (!spec) throw new Error('未知数据表：' + table);
  const d = get();
  const next = new Map();
  const changed = [];
  for (const it of items) {
    const key = String(it[spec.key]);
    const json = JSON.stringify(it);
    next.set(key, json);
    if (saved.get(key) !== json) changed.push({ key, it, json });
  }
  const removed = [];
  for (const k of saved.keys()) if (!next.has(k)) removed.push(k);
  if (!changed.length && !removed.length) return next;

  const stmt = d.prepare(upsertSql(table, spec));
  const del = d.prepare(`DELETE FROM ${table} WHERE ${spec.key}=?`);
  d.transaction(() => {
    for (const { key, it, json } of changed) {
      const values = [key].concat(spec.cols.map((c) => c[1](it))).concat([json]);
      stmt.run(...values);
    }
    for (const key of removed) del.run(key);
  })();
  return next;
}

/** 日志只追加：新 id 插入，超出保留条数时删最旧 */
function appendLogs(rows, max) {
  const d = get();
  const stmt = d.prepare('INSERT OR IGNORE INTO logs (id,at,action,username,json) VALUES (?,?,?,?,?)');
  d.transaction(() => {
    for (const r of rows) {
      stmt.run(String(r.id), Number(r.at) || 0, r.action || '', r.username || '', JSON.stringify(r));
    }
    if (max) {
      d.prepare('DELETE FROM logs WHERE id NOT IN (SELECT id FROM logs ORDER BY at DESC LIMIT ?)').run(max);
    }
  })();
}

function loadLogs() {
  return get().prepare('SELECT json FROM logs ORDER BY at ASC').all().map((r) => JSON.parse(r.json));
}

function docGet(name, fallback) {
  const row = get().prepare('SELECT json FROM docs WHERE name=?').get(name);
  if (!row) return fallback;
  try { return JSON.parse(row.json); } catch (_) { return fallback; }
}

function docSet(name, value) {
  get().prepare('INSERT INTO docs (name,json) VALUES (?,?) ON CONFLICT(name) DO UPDATE SET json=excluded.json')
    .run(name, JSON.stringify(value || {}));
}

function settingGet(key, fallback) {
  const row = get().prepare('SELECT value FROM settings WHERE key=?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch (_) { return fallback; }
}

function settingSet(key, value) {
  get().prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, JSON.stringify(value));
}

module.exports = {
  SPEC, load, sync, appendLogs, loadLogs, docGet, docSet, settingGet, settingSet,
};
