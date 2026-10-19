'use strict';
/* 重置测试实例 admin 密码为 test1234（仅测试库） */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const file = path.join(__dirname, '..', '..', 'v41test', 'data', 'aux.json');
const db = JSON.parse(fs.readFileSync(file, 'utf8'));
const admin = (db.users || []).find((u) => u.username === 'admin');
const salt = crypto.randomBytes(8).toString('hex');
const hash = crypto.scryptSync('test1234', salt, 64).toString('hex');
admin.pwd = salt + ':' + hash;
fs.writeFileSync(file, JSON.stringify(db, null, 1));
console.log('admin pwd reset for test instance');
