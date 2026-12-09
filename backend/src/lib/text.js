'use strict';
/* 通用文本与容量换算 */
const GB = 1073741824;
function toGB(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * GB) : 0;
}
function txt(v, len) {
  return String(v == null ? '' : v).trim().slice(0, len || 120);
}

module.exports = { toGB, txt, GB };
