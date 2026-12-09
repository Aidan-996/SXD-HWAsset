'use strict';
/* 硬件资产管理系统 · 前端 */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const state = {
  devices: [],
  stats: null,
  settings: null,
  user: null,
  roles: [],
  filter: 'all',
  search: '',
  fLocNone: false,
  route: { name: 'overview', id: null },
  history: [],
  current: null,
  ws: null,
  wsTimer: null,
  lastChartDraw: 0,
  renderLock: 0,
  /* 路由 → 权限点映射，由服务端 /api/session 下发（权限键只在服务端定义） */
  routePerms: {},
  /* 在线超时阈值（毫秒）：由服务端 /api/devices 的 onlineTimeout 下发，兜底 6 分钟 */
  onlineTimeout: 360000,
};

/* 通用工具（esc / gb / dt / toast 等）见 lib/util.js；api() 见 lib/api.js */
