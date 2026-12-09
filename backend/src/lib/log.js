'use strict';
/* 运行日志：控制台 + logs/server.log */
const fs = require('fs');
const path = require('path');

let file = '';

function init(filePath) {
  file = filePath;
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch (_) {}
}

function logLine(msg) {
  console.log(msg);
  try {
    fs.appendFileSync(file, '[' + new Date().toLocaleString('zh-CN') + '] ' + msg + '\r\n');
  } catch (_) {}
}

module.exports = { init, logLine };
