'use strict';
/* 直接改测试实例 SQLite 里的 admin 密码（与服务端 scrypt 格式一致） */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');

module.exports = function setAdminPwd(instDir, pwd, username) {
  const name = username || 'admin';
  const file = path.join(instDir, 'data', 'hwasset.db');
  if (!fs.existsSync(file)) throw new Error('测试实例数据库不存在：' + file);
  const db = new Database(file);
  try {
    const row = db.prepare('SELECT json FROM users WHERE username=?').get(name);
    if (!row) throw new Error('没有 ' + name + ' 账号');
    const u = JSON.parse(row.json);
    const salt = crypto.randomBytes(8).toString('hex');
    u.pwd = salt + ':' + crypto.scryptSync(pwd, salt, 64).toString('hex');
    if (u.role !== 'admin') u.role = 'admin';
    db.prepare('UPDATE users SET role=?, json=? WHERE username=?').run(u.role, JSON.stringify(u), name);
  } finally {
    db.close();
  }
};
