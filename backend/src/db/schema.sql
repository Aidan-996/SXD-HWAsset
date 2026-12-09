-- SQLite 结构（v5.1）：主实体一行一条，嵌套结构以 JSON 列保存；
-- 高频筛选字段单独建列并加索引，便于以后写 SQL 报表。
CREATE TABLE IF NOT EXISTS devices (
  id          TEXT PRIMARY KEY,
  hostname    TEXT,
  department  TEXT,
  owner       TEXT,
  last_seen   INTEGER,
  updated_at  INTEGER,
  json        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_devices_dept ON devices(department);
CREATE INDEX IF NOT EXISTS idx_devices_seen ON devices(last_seen);

CREATE TABLE IF NOT EXISTS users (
  id        TEXT PRIMARY KEY,
  username  TEXT UNIQUE,
  role      TEXT,
  enabled   INTEGER,
  json      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  sid      TEXT PRIMARY KEY,
  user_id  TEXT,
  exp      INTEGER,
  json     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(exp);

CREATE TABLE IF NOT EXISTS logs (
  id        TEXT PRIMARY KEY,
  at        INTEGER,
  action    TEXT,
  username  TEXT,
  json      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_logs_at ON logs(at);
CREATE INDEX IF NOT EXISTS idx_logs_action ON logs(action);

CREATE TABLE IF NOT EXISTS forms (
  id          TEXT PRIMARY KEY,
  created_at  INTEGER,
  status      TEXT,
  json        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stocktakes (
  id          TEXT PRIMARY KEY,
  created_at  INTEGER,
  status      TEXT,
  json        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS consumables (
  id    TEXT PRIMARY KEY,
  name  TEXT,
  json  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budgets (
  year  TEXT PRIMARY KEY,
  json  TEXT NOT NULL
);

-- 打印机 / 告警 / 维修保养 / 监控配置 / 序列号等单文档数据
CREATE TABLE IF NOT EXISTS docs (
  name  TEXT PRIMARY KEY,
  json  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key    TEXT PRIMARY KEY,
  value  TEXT
);

CREATE TABLE IF NOT EXISTS meta (
  key    TEXT PRIMARY KEY,
  value  TEXT
);
