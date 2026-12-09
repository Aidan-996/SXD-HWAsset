'use strict';
/* 重置测试实例 admin 密码为 test1234（仅测试库） */
const path = require('path');
require('./lib/set-admin-pwd')(path.join(__dirname, '..', 'v41test'), 'test1234');
console.log('admin pwd reset for test instance');
