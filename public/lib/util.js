'use strict';
/* 前端通用工具：HTML 转义 / 容量与时间格式化 / 轻提示 */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function gb(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return '—';
  const g = n / 1073741824;
  return (g >= 100 ? Math.round(g) : Math.round(g * 10) / 10) + ' GB';
}
function tb(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1073741824 * 1024) return gb(n);
  return (Math.round((n / 1099511627776) * 10) / 10) + ' TB';
}
function pct(v) { return Math.max(0, Math.min(100, Number(v) || 0)); }
function timeAgo(ts) {
  if (!ts) return '从未';
  const d = Date.now() - ts;
  if (d < 0) return '刚刚';
  if (d < 10000) return '刚刚';
  if (d < 60000) return Math.floor(d / 1000) + ' 秒前';
  if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前';
  if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前';
  const dt = new Date(ts);
  return `${dt.getMonth() + 1}月${dt.getDate()}日`;
}
function dt(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function uptime(sec) {
  sec = Number(sec) || 0;
  if (!sec) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分钟`;
}
function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), ms);
}
