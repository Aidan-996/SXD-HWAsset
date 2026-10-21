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
  /* 在线超时阈值（毫秒）：由服务端 /api/devices 的 onlineTimeout 下发，兜底 6 分钟 */
  onlineTimeout: 360000,
};

/* ------------------------- 工具 ------------------------- */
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

async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, Object.assign({
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
    }, opts));
  } catch (e) {
    /* 网络层失败：服务端没在运行 / 断网 */
    throw new Error('无法连接服务器，请确认服务端程序正在运行（双击「1-启动服务端」），刷新页面重试');
  }
  let data = null;
  try { data = await res.json(); } catch (_) { data = { ok: false, error: '服务端返回异常' }; }
  if (res.status === 401) { showLogin(); throw new Error('未登录'); }
  if (!res.ok || data.ok === false) throw new Error((data && data.error) || '请求失败');
  return data;
}

/* ------------------------- 登录 ------------------------- */
function showLogin() {
  $('#login').classList.remove('hidden');
  $('#app').classList.add('hidden');
  setTimeout(() => $('#loginUser') && $('#loginUser').focus(), 60);
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = $('#loginUser').value.trim() || 'admin';
  const password = $('#loginPwd').value;
  try {
    const r = await api('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    $('#loginErr').textContent = '';
    $('#loginPwd').value = '';
    state.user = r.user;
    await startApp();
  } catch (err) {
    $('#loginErr').textContent = err.message === '未登录' ? '用户名或密码错误' : err.message;
  }
});

$('#logoutBtn').addEventListener('click', async () => {
  try { await api('/api/logout', { method: 'POST' }); } catch (_) {}
  if (state.ws) state.ws.close();
  showLogin();
});

/* 设置父级菜单：点击切换子菜单展开/收起；点击文字仍跳转 */
document.querySelectorAll('.nav-parent').forEach((a) => {
  a.addEventListener('click', (e) => {
    const wrap = a.closest('.nav-item-wrap');
    if (!wrap) return;
    // 如果已处于 settings 路由，则点击父级仅切换展开；否则默认行为跳转（hashchange 里会自动展开）
    if (state.route && state.route.name === 'settings') {
      e.preventDefault();
      wrap.classList.toggle('open');
    }
  });
  // 点击箭头图标时只切换展开，不跳转
  const caret = a.querySelector('.nav-caret');
  if (caret) {
    caret.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const wrap = a.closest('.nav-item-wrap');
      if (wrap) wrap.classList.toggle('open');
    });
  }
});

/* ------------------------- 启动 ------------------------- */
async function boot() {
  await syncTitle();
  try {
    const s = await api('/api/session');
    if (s.ok) {
      state.user = s.user;
      state.roles = s.roles || [];
      await startApp();
    } else {
      showLogin();
    }
  } catch (_) {
    showLogin();
  }
}

/* 登录页也使用服务端配置的系统名称 */
async function syncTitle() {
  try {
    const r = await fetch('/api/ping', { credentials: 'same-origin' }).then((x) => x.json());
    if (r && r.name) {
      const t = $('#loginTitle');
      if (t) t.textContent = r.name;
      document.title = r.name;
    }
  } catch (_) {}
}

async function startApp() {
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  // 顶栏与侧栏用户信息
  const u = state.user || {};
  const initial = (u.name || u.username || '?').trim().charAt(0);
  const ta = $('#topAvatar'); if (ta) ta.textContent = initial;
  const ma = $('#meAvatar'); if (ma) ma.textContent = initial;
  const mn = $('#meName'); if (mn) mn.textContent = u.name || u.username || '—';
  const mr = $('#meRole'); if (mr) mr.textContent = u.roleName || '';
  // 侧栏底部用户卡片：有权限进设置页，无权限打开个人账号弹层（改密码 / 签名档）
  const meCard = $('#meCard');
  if (meCard && !meCard.dataset.bound) {
    meCard.dataset.bound = '1';
    meCard.style.cursor = 'pointer';
    meCard.title = '我的账号';
    meCard.addEventListener('click', () => {
      if (canPerm('settings.edit')) location.hash = '#/settings';
      else openMyAccountModal();
    });
  }
  applyRoleUI();
  await Promise.all([loadDevices(), loadSettings(), loadStats()]);
  const org = $('#topbarOrgName');
  if (org) org.textContent = (state.settings && (state.settings.org || state.settings.title)) || org.textContent;
  const brandT = $('#brandTitle');
  if (brandT) brandT.textContent = 'IT资产管理';
  // 拉取权限点定义并定时同步自身权限（管理员改权限后无需重新登录）
  if (typeof ensurePerms === 'function') await ensurePerms();
  connectWS();
  routeFromHash();
  tickClock();
  setInterval(tickClock, 1000);
  setInterval(refreshStatus, 5000);
  setInterval(syncMyPerms, 60000);
}

/* 权限可能被管理员调整：定期同步，变了就刷新界面 */
async function syncMyPerms() {
  try {
    const s = await api('/api/session');
    if (!s || !s.ok || !s.user) return;
    const a = JSON.stringify((state.user && state.user.perms) || []);
    const b = JSON.stringify(s.user.perms || []);
    if (a === b && state.user && s.user.role === state.user.role) return;
    state.user = s.user;
    applyRoleUI();
    const ae = document.activeElement;
    const typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
    if (!typing) { toast('权限已更新'); render(); }
  } catch (_) { /* 忽略 */ }
}

/* 按权限点显示/隐藏导航与按钮（后端返回细粒度权限清单） */
function rolesOf() {
  return {
    admin: 3,
    operator: 2,
    viewer: 1,
  };
}
function myLevel() {
  return state.user ? (rolesOf()[state.user.role] || 1) : 1;
}
function isAdmin() { return !!(state.user && state.user.role === 'admin'); }
/** 是否拥有某个权限点，如 canPerm('device.delete') */
function canPerm(key) {
  if (!state.user) return false;
  if (state.user.role === 'admin') return true;
  return Array.isArray(state.user.perms) && state.user.perms.indexOf(key) >= 0;
}
/** 任意写权限（用于列表页是否需要展示操作列等通用场景） */
function canWrite() {
  return ['device.create', 'device.edit', 'device.delete', 'device.transfer', 'device.qr',
    'device.import', 'form.create', 'form.sign', 'form.return', 'form.void',
    'printer.manage'].some(canPerm);
}
// 只读账号：给表单控件加 disabled（保持版式，不可编辑）
function roAttr(perm) { return canPerm(perm || 'device.edit') ? '' : 'disabled'; }
function routeTitle(r) {
  return { stockin: '扫码入库', forms: '领用 / 借用单据', form: '领用 / 借用单据', logs: '操作日志', users: '用户管理', consumables: '打印机设备', screens: '屏幕监控', screen: '屏幕回放', remote: '远程协助', activity: '员工行为', thermal: '温度监控', settings: '设置', locations: '使用位置', maintain: '维修 / 保养' }[r] || '该页面';
}

function applyRoleUI() {
  $$('.nav [data-perm], .tabbar [data-perm]').forEach((el) => {
    el.classList.toggle('hidden', !canPerm(el.getAttribute('data-perm')));
  });
  $$('.nav [data-perm-any], .tabbar [data-perm-any]').forEach((el) => {
    const keys = String(el.getAttribute('data-perm-any')).split(',').map((s) => s.trim());
    el.classList.toggle('hidden', !keys.some(canPerm));
  });
  // 兼容旧标记
  const lv = myLevel();
  $$('[data-min]').forEach((el) => {
    const need = el.getAttribute('data-min');
    const ok = need === 'admin' ? lv >= 3 : need === 'write' ? lv >= 2 : true;
    el.classList.toggle('hidden', !ok);
  });
  $$('[data-write-only]').forEach((el) => el.classList.toggle('hidden', !canWrite()));
  $$('[data-admin-only]').forEach((el) => el.classList.toggle('hidden', !isAdmin()));

  const u = state.user || {};
  const av = $('#meAvatar');
  const nm = $('#meName');
  const rl = $('#meRole');
  if (av) av.textContent = (u.name || u.username || '?').slice(0, 1);
  if (nm) nm.textContent = u.name || u.username || '未登录';
  if (rl) rl.textContent = (u.roleName || '') + (u.department ? ' · ' + u.department : '');
}

async function loadDevices() {
  const d = await api('/api/devices');
  if (d.onlineTimeout) state.onlineTimeout = d.onlineTimeout;
  state.devices = d.devices || [];
  updateNav();
  render();
}

async function loadStats() {
  try {
    const r = await api('/api/stats');
    state.stats = r.stats;
  } catch (_) {}
}

async function loadSettings() {
  try {
    const s = await api('/api/settings');
    state.settings = s.settings;
    if (s.settings && s.settings.title) {
      $('#brandTitle').textContent = s.settings.title;
      document.title = s.settings.title;
    }
  } catch (_) {}
}

function updateNav() {
  const n = state.devices.length;
  const on = state.devices.filter((d) => d.online).length;
  const el = $('#navDeviceCount');
  if (el) el.textContent = n;
  void on;
}

/* 侧栏「硬件告警」未读角标 */
let alertDotTimer = null;
function refreshAlertDot() {
  if (alertDotTimer) return; // 合并短时间内的多次刷新
  alertDotTimer = setTimeout(async () => {
    alertDotTimer = null;
    if (!canPerm('alert.view')) return;
    try {
      const r = await api('/api/alerts?unread=1');
      setAlertDot(r.unread || 0);
    } catch (_) {}
  }, 300);
}
function setAlertDot(n) {
  const link = document.querySelector('a[data-nav="alerts"]');
  if (!link) return;
  let dot = link.querySelector('.nav-dot');
  if (n > 0) {
    if (!dot) {
      dot = document.createElement('span');
      dot.className = 'nav-dot';
      link.appendChild(dot);
    }
    dot.textContent = n > 99 ? '99+' : String(n);
  } else if (dot) dot.remove();
}

/* ------------------------- 实时连接 ------------------------- */
function connectWS() {
  if (state.ws && state.ws.readyState <= 1) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  let ws;
  try { ws = new WebSocket(`${proto}://${location.host}/ws`); } catch (_) { return; }
  state.ws = ws;

  ws.onopen = () => setConn(true);
  ws.onclose = () => {
    setConn(false);
    clearTimeout(state.wsTimer);
    state.wsTimer = setTimeout(connectWS, 3000);
  };
  ws.onerror = () => { try { ws.close(); } catch (_) {} };
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (_) { return; }
    handleMessage(msg);
  };
}

function setConn(ok) {
  const el = $('#connState');
  el.classList.toggle('on', ok);
  el.classList.toggle('off', !ok);
  el.querySelector('span').textContent = ok ? '实时连接正常' : '连接断开，正在重连';
}

function handleMessage(msg) {
  if (msg.type === 'update' || msg.type === 'new-device') {
    const dev = msg.device;
    if (!dev) return;
    const i = state.devices.findIndex((d) => d.id === dev.id);
    if (i >= 0) state.devices[i] = dev;
    else state.devices.push(dev);
    updateNav();

    if (msg.type === 'new-device') toast('新设备接入：' + dev.hostname);

    if (state.route.name === 'devices') {
      if (i >= 0 && $('tr[data-id="' + cssEscape(dev.id) + '"]')) patchRow(dev);
      else if (matchesFilter(dev)) renderDevicesView(true);
    } else if (state.route.name === 'device' && state.route.id === dev.id) {
      state.current = dev;
      applyLive(dev);
    } else if (state.route.name === 'overview') {
      scheduleOverviewPatch();
    }
  } else if (msg.type === 'stats') {
    state.stats = msg.stats;
    if (state.route.name === 'overview') patchOverview(msg.stats);
  } else if (msg.type === 'device-online') {
    toast('🟢 ' + msg.hostname + ' 已恢复在线');
    if (state.route.name === 'devices') refreshDeviceRows();
  } else if (msg.type === 'device-offline') {
    toast('⚪ ' + msg.hostname + ' 已离线（超过 5 分钟未上报）');
    if (state.route.name === 'devices') refreshDeviceRows();
  } else if (msg.type === 'device-alert') {
    const a = msg.alert || {};
    if (a.kind === 'thermal') {
      toast('🌡️ 温度异常：' + (a.hostname || '') + ' —— ' + (a.text || ''), 'warn', 9000);
    } else {
      toast('⚠️ 硬件变更告警：' + (a.hostname || '') + ' ' + (a.part || '') + '——' + (a.text || ''), 'warn', 8000);
    }
    refreshAlertDot();
    if (state.route.name === 'alerts') renderAlertsView();
    if (state.route.name === 'thermal' && window.__thermalReload) window.__thermalReload();
  } else if (msg.type === 'alert-read') {
    refreshAlertDot();
  } else if (msg.type === 'removed') {
    state.devices = state.devices.filter((d) => d.id !== msg.id);
    updateNav();
    if (state.route.name === 'devices') renderDevicesView(true);
  }
}

function cssEscape(s) { return String(s).replace(/["\\]/g, '\\$&'); }

function scheduleOverviewPatch() {
  const now = Date.now();
  if (now - state.renderLock < 1200) return;
  state.renderLock = now;
  api('/api/stats').then((r) => {
    state.stats = r.stats;
    if (state.route.name === 'overview') patchOverview(r.stats);
  }).catch(() => {});
}

/* ------------------------- 路由 ------------------------- */
window.addEventListener('hashchange', routeFromHash);

function routeFromHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const qi = raw.indexOf('?');
  const h = qi >= 0 ? raw.slice(0, qi) : raw;
  const qs = new URLSearchParams(qi >= 0 ? raw.slice(qi + 1) : '');
  const parts = h.split('/').filter(Boolean);
  if (parts[0] === 'devices' && parts[1]) state.route = { name: 'device', id: decodeURIComponent(parts[1]) };
  else if (parts[0] === 'devices') state.route = { name: 'devices', id: null };
  else if (parts[0] === 'thermal') state.route = { name: 'thermal', id: null };
  else if (parts[0] === 'print') state.route = { name: 'print', ids: parts.slice(1).join('/').split(',').filter(Boolean).map(decodeURIComponent) };
  else if (parts[0] === 'cards') state.route = { name: 'cards', ids: parts.slice(1).join('/').split(',').filter(Boolean).map(decodeURIComponent) };
  else if (parts[0] === 'stockin') state.route = { name: 'stockin', id: null };
  else if (parts[0] === 'forms' && parts[1]) state.route = { name: 'form', id: decodeURIComponent(parts[1]) };
  else if (parts[0] === 'formlist') state.route = { name: 'formlist', id: null };
  else if (parts[0] === 'forms') state.route = { name: 'forms', id: null };
  else if (parts[0] === 'consumables') state.route = { name: 'consumables', id: null };
  else if (parts[0] === 'screens' && parts[1]) state.route = { name: 'screen', id: decodeURIComponent(parts[1]) };
  else if (parts[0] === 'screens') state.route = { name: 'screens', id: null };
  else if (parts[0] === 'remote') state.route = { name: 'remote', id: null };
  else if (parts[0] === 'activity') state.route = { name: 'activity', id: null };
  else if (parts[0] === 'alerts') state.route = { name: 'alerts', id: null };
  else if (parts[0] === 'logs') state.route = { name: 'logs', id: null };
  else if (parts[0] === 'users') state.route = { name: 'users', id: null };
  else if (parts[0] === 'more') state.route = { name: 'more', id: null };
  else if (parts[0] === 'settings' && parts[1]) state.route = { name: 'settings', id: null, sub: parts[1] };
  else if (parts[0] === 'settings') {
    // 无子路由时重定向到默认子页，避免一整页过长
    location.hash = '#/settings/account';
    return;
  }
  else if (parts[0] === 'locations') state.route = { name: 'locations', id: null };
  else if (parts[0] === 'maintain') state.route = { name: 'maintain', id: null };
  else state.route = { name: 'overview', id: null };
  render();
}

function render() {
  $$('.nav a, .tabbar a').forEach((a) => {
    const key = a.getAttribute('data-nav');
    let active = (key === state.route.name) ||
      (state.route.name === 'device' && key === 'devices') ||
      (state.route.name === 'form' && key === 'forms') ||
      (state.route.name === 'cards' && key === 'devices');
    // settings 子菜单：父级不带 active，由子项承接
    if (state.route.name === 'settings') {
      if (key === 'settings') {
        // 父级只在无子路由时高亮
        active = !state.route.sub;
      } else if (key && key.startsWith('settings-')) {
        active = key === 'settings-' + (state.route.sub || '');
      }
    }
    a.classList.toggle('active', active);
  });

  // 设置父级：路由进入 settings 时自动展开子菜单
  const settingsWrap = document.querySelector('[data-nav-wrap="settings"]');
  if (settingsWrap) {
    settingsWrap.classList.toggle('open', state.route.name === 'settings');
  }

  const r = state.route.name;
  // ---- 路由级权限守卫（防止手动改 hash 绕过导航限制）----
  // 路由级权限：按细粒度权限点拦截，直接改网址也进不去
  const NEED = {
    stockin: 'device.import',
    consumables: 'printer.view',
    forms: 'form.create', form: 'form.create', formlist: 'form.create',
    logs: 'log.view', users: 'user.manage',
    screens: 'monitor.view', screen: 'monitor.view', remote: 'remote.view',
    activity: 'monitor.activity',
    alerts: 'alert.view', thermal: 'alert.view',
    settings: 'settings.edit',
    locations: 'settings.edit',
    maintain: 'repair.view',
    cards: 'device.qr',
  };
  const need = NEED[r];
  if (need && !canPerm(need)) {
    // 无权限：连页面都不进入，直接退回首页（侧栏入口也已隐藏）
    if (state.route.name !== 'overview') {
      toast('没有访问「' + routeTitle(r) + '」的权限');
      location.hash = '#/overview';
    }
    return;
  }

  if (r === 'overview') renderOverview();
  else if (r === 'devices') renderDevicesView();
  else if (r === 'device') renderDevice(state.route.id);
  else if (r === 'print') renderPrintView(state.route.ids || []);
  else if (r === 'cards') renderCardsView(state.route.ids || []);
  else if (r === 'stockin') renderStockinView();
  else if (r === 'forms') renderFormsView();
  else if (r === 'formlist') renderFormListView();
  else if (r === 'form') renderFormView(state.route.id);
  else if (r === 'consumables') renderConsumablesView();
  else if (r === 'screens') renderScreensView();
  else if (r === 'screen') renderScreensView(state.route.id);
  else if (r === 'remote') renderRemoteView();
  else if (r === 'activity') renderActivityView();
  else if (r === 'thermal') renderThermalView();
  else if (r === 'alerts') renderAlertsView();
  else if (r === 'logs') renderLogsView();
  else if (r === 'users') renderUsersView();
  else if (r === 'more') renderMoreView();
  else if (r === 'settings') renderSettings();
  else if (r === 'locations') renderLocationsView();
  else if (r === 'maintain') renderMaintainView();

  window.scrollTo({ top: 0, behavior: 'instant' in document.documentElement.style ? 'instant' : 'auto' });
}

function setTitle(t, sub) {
  $('#pageTitle').textContent = t;
  document.title = (state.settings && state.settings.title) || t;
}

/* ------------------------- 首页数据看板 ------------------------- */
function pctCls(v) {
  const n = Number(v) || 0;
  if (n >= 85) return 'hot';
  if (n >= 60) return 'warm';
  return 'ok';
}

/* 单条性能条：标签 + 进度 + 数值 */
function perfRow(label, val) {
  const n = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
  return `<div class="pf"><span class="pf-l">${label}</span>
    <div class="pf-track"><i class="pf-fill ${pctCls(n)}" style="width:${n}%"></i></div>
    <b class="pf-v ${pctCls(n)}">${n}%</b></div>`;
}

/* 温度小徽章：超过阈值自动走黄 / 红 */
function tempChip(label, v, limit) {
  const n = Math.round((Number(v) || 0) * 10) / 10;
  if (!n) return `<span class="temp-chip none">${label} —</span>`;
  const lv = typeof tempLevel === 'function' ? tempLevel(n, limit) : 0;
  const cls = lv >= 2 ? 'danger' : lv === 1 ? 'warn' : 'ok';
  return `<span class="temp-chip ${cls}" title="${label} ${n}℃（告警阈值 ${limit}℃）">${label} ${n}°</span>`;
}

function renderOverview() {
  setTitle('首页');
  const all = state.devices || [];
  const onlineList = all.filter((d) => d.online && !d.manual);
  const online = onlineList.length;
  const manualN = all.filter((d) => d.manual).length;
  const offline = Math.max(0, all.length - online);
  const avg = (arr, f) => (arr.length ? Math.round(arr.reduce((s, d) => s + (Number(f(d)) || 0), 0) / arr.length) : 0);
  const avgCpu = avg(onlineList, (d) => d.metrics && d.metrics.cpu);
  const avgMem = avg(onlineList, (d) => d.metrics && d.metrics.memUsedPct);
  const avgDisk = avg(onlineList, (d) => d.metrics && d.metrics.diskUsedPct);
  const rate = all.length ? Math.round((online / all.length) * 100) : 0;
  const ts = typeof thermalStats === 'function' ? thermalStats() : { total: 0, over: 0, warm: 0, hot: null };
  const tCfg = typeof thermalCfgOf === 'function' ? thermalCfgOf() : { cpu: 80, gpu: 85, mem: 80, disk: 55, board: 70 };

  /* 温度分布：按每台设备的最高温分档 */
  const buckets = [
    { name: '正常 <60℃', min: 0, max: 60, color: '#16a34a', n: 0 },
    { name: '偏高 60-75℃', min: 60, max: 75, color: '#f59e0b', n: 0 },
    { name: '过热 75-85℃', min: 75, max: 85, color: '#ea580c', n: 0 },
    { name: '危险 ≥85℃', min: 85, max: 999, color: '#dc2626', n: 0 },
  ];
  const withT = onlineList.filter((d) => d.thermal && Number(d.thermal.hottest) > 0);
  withT.forEach((d) => {
    const v = Number(d.thermal.hottest);
    const b = buckets.find((x) => v >= x.min && v < x.max);
    if (b) b.n++;
  });

  /* 位置分布 */
  const locMap = new Map();
  all.forEach((d) => {
    const l = String((d.asset && d.asset.location) || '').trim() || '未设置位置';
    locMap.set(l, (locMap.get(l) || 0) + 1);
  });
  const locDist = [...locMap.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n).slice(0, 7);

  /* 部门分布 */
  const deptMap = new Map();
  all.forEach((d) => {
    const l = String((d.asset && d.asset.department) || '').trim() || '未分部门';
    deptMap.set(l, (deptMap.get(l) || 0) + 1);
  });
  const deptDist = [...deptMap.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n).slice(0, 6);

  /* 风险排序：温度超限优先，其次 CPU + 内存占用 */
  const risk = (d) => (d.thermal && d.thermal.level ? d.thermal.level * 100 : 0) +
    (Number(d.metrics && d.metrics.cpu) || 0) + (Number(d.metrics && d.metrics.memUsedPct) || 0);
  const ranked = onlineList.slice().sort((a, b) => risk(b) - risk(a));
  const topRows = ranked.slice(0, 10);

  const now = new Date();
  const h = now.getHours();
  const greet = h < 6 ? '凌晨好' : h < 9 ? '早上好' : h < 12 ? '上午好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
  const week = '日一二三四五六'.charAt(now.getDay());
  const dateText = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 星期${week}`;
  const me = state.user || {};

  $('#view').innerHTML = `
    <div class="hello hello-dash">
      <div>
        <h2>${greet}，${esc(me.name || me.username || '朋友')} 👋</h2>
        <span class="date">${dateText} · 全公司电脑运行看板</span>
      </div>
      <div class="hello-actions">
        ${canPerm('device.create') ? `<button class="qbtn primary" onclick="openManualModal()">${ico('plus', 15)} 新增资产</button>` : ''}
        ${canPerm('device.import') ? `<a class="qbtn" href="#/stockin">${ico('scan', 15)} 扫码登记</a>` : ''}
        ${canPerm('form.create') ? `<a class="qbtn" href="#/forms">${ico('sign', 15)} 领用借出</a>` : ''}
        ${canPerm('alert.view') ? `<a class="qbtn" href="#/thermal">${ico('warn', 15)} 温度监控</a>` : ''}
      </div>
    </div>

    <div class="kpis kpis-6">
      <div class="kpi blue">
        <div class="kpi-top"><span class="kpi-ico">${ico('box', 18)}</span><span class="kpi-name">资产总数</span></div>
        <div class="kpi-value" data-k="total">${all.length}<small>台</small></div>
        <div class="kpi-foot">采集端 ${all.length - manualN} 台 · 台账 ${manualN} 台</div>
      </div>
      <div class="kpi green">
        <div class="kpi-top"><span class="kpi-ico">${ico('monitor', 18)}</span><span class="kpi-name">在线设备</span></div>
        <div class="kpi-value" data-k="online">${online}<small>台</small></div>
        <div class="kpi-foot">离线 <b data-k="offline">${offline}</b> 台 · 在线率 <b data-k="rate">${rate}%</b></div>
      </div>
      <div class="kpi indigo">
        <div class="kpi-top"><span class="kpi-ico">${ico('cpu', 18)}</span><span class="kpi-name">平均 CPU</span></div>
        <div class="kpi-value" data-k="avg">${avgCpu}<small>%</small></div>
        <div class="kpi-foot">${avgCpu >= 80 ? '整体负载偏高' : avgCpu >= 50 ? '负载中等' : '整体负载平稳'}</div>
      </div>
      <div class="kpi violet">
        <div class="kpi-top"><span class="kpi-ico">${ico('chip', 18)}</span><span class="kpi-name">平均内存</span></div>
        <div class="kpi-value" data-k="avgmem">${avgMem}<small>%</small></div>
        <div class="kpi-foot">磁盘平均占用 ${avgDisk}%</div>
      </div>
      <div class="kpi ${ts.over ? 'red' : 'amber'}">
        <div class="kpi-top"><span class="kpi-ico">${ico('warn', 18)}</span><span class="kpi-name">温度超限</span></div>
        <div class="kpi-value">${ts.over}<small>台</small></div>
        <div class="kpi-foot">${ts.total ? '在监测 ' + ts.total + ' 台 · 偏高 ' + ts.warm + ' 台' : '暂无温度数据'}</div>
      </div>
      <div class="kpi slate">
        <div class="kpi-top"><span class="kpi-ico">${ico('clock2', 18)}</span><span class="kpi-name">借用中</span></div>
        <div class="kpi-value" id="kpiBorrow">…</div>
        <div class="kpi-foot" id="kpiBorrowFoot">含待归还的借用设备</div>
      </div>
    </div>

    <div class="card dash-perf">
      <div class="card-head">
        <h3>${ico('cpu', 16)} 性能与温度总览</h3>
        <span class="sub">按风险排序 · 实时采集数据</span>
        <a class="btn btn-sm" href="#/devices">查看全部 ${all.length} 台</a>
      </div>
      <div class="dash-perf-head">
        <span>设备 / 使用人</span><span>CPU / 内存 / 磁盘 占用</span><span>温度</span>
      </div>
      <div class="dash-perf-body">
        ${topRows.length ? topRows.map((d) => {
          const th = d.thermal || {};
          const lvl = Number(th.level) || 0;
          return `<div class="dash-row" onclick="location.hash='#/devices/${encodeURIComponent(d.id)}'">
            <div class="dr-host">
              <span class="live-dot ${d.online ? 'on' : 'off'}"></span>
              <div>
                <b>${esc(d.hostname)}</b>
                <em>${esc((d.asset && d.asset.owner) || '未指定')} · ${esc((d.asset && d.asset.location) || '未设置位置')}</em>
              </div>
            </div>
            <div class="dr-perf">
              ${perfRow('CPU', d.metrics && d.metrics.cpu)}
              ${perfRow('内存', d.metrics && d.metrics.memUsedPct)}
              ${perfRow('磁盘', d.metrics && d.metrics.diskUsedPct)}
            </div>
            <div class="dr-temp">
              ${lvl >= 2 ? '<span class="badge danger" style="margin-bottom:4px">超限</span>' : ''}
              ${tempChip('CPU', th.cpu, tCfg.cpu)}
              ${tempChip('显卡', th.gpu, tCfg.gpu)}
              ${tempChip('硬盘', th.disk, tCfg.disk)}
            </div>
          </div>`;
        }).join('') : `<div class="empty" style="margin:40px auto"><h4>还没有在线设备</h4><p>在需要纳管的电脑上运行采集端安装包后，这里会显示实时性能与温度</p></div>`}
      </div>
    </div>

    <div class="dash-3">
      <div class="card">
        <div class="card-head"><h3>${ico('monitor', 16)} 在线状态</h3></div>
        <div class="dash-donut">
          ${donutSvg([{ name: '在线', value: online }, { name: '离线', value: Math.max(0, all.length - online) }], 132)}
          <div class="dash-legend">
            <div><i style="background:#2563eb"></i>在线 <b>${online}</b> 台</div>
            <div><i style="background:#cbd5e1"></i>离线 <b>${Math.max(0, all.length - online)}</b> 台</div>
            <div class="muted" style="font-size:12px;margin-top:6px">采集端 5 分钟心跳，超 6 分钟判离线</div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${ico('warn', 16)} 温度分布</h3><span class="sub">${withT.length} 台有传感器数据</span></div>
        <div class="temp-buckets">
          ${withT.length ? `
            <div class="stack-bar">
              ${buckets.filter((b) => b.n).map((b) => `<i style="width:${(b.n / withT.length) * 100}%;background:${b.color}" title="${b.name} ${b.n} 台"></i>`).join('')}
            </div>
            ${buckets.map((b) => `<div class="legend-row"><span><i style="background:${b.color}"></i>${b.name}</span><b>${b.n} 台</b></div>`).join('')}
          ` : '<div class="muted" style="padding:16px 0">暂未采集到温度数据（需采集端完成一次上报）</div>'}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${ico('tag', 16)} 位置分布</h3><a class="btn btn-sm" href="#/locations">管理位置</a></div>
        <div class="dist-bars">
          ${locDist.length ? locDist.map((x) => `
            <div class="dist-row">
              <span class="dist-name" title="${esc(x.name)}">${esc(x.name)}</span>
              <div class="dist-track"><i style="width:${Math.round(x.n * 100 / Math.max(1, all.length))}%"></i></div>
              <b>${x.n}</b>
            </div>`).join('') : '<div class="muted">暂无设备</div>'}
        </div>
      </div>
    </div>

    <div class="dash-2">
      <div class="card">
        <div class="card-head"><h3>${ico('users', 16)} 部门分布</h3><span class="sub">按设备数量</span></div>
        <div class="dist-bars">
          ${deptDist.length ? deptDist.map((x) => `
            <div class="dist-row">
              <span class="dist-name" title="${esc(x.name)}">${esc(x.name)}</span>
              <div class="dist-track"><i class="alt" style="width:${Math.round(x.n * 100 / Math.max(1, all.length))}%"></i></div>
              <b>${x.n}</b>
            </div>`).join('') : '<div class="muted">暂无设备</div>'}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>${ico('clock2', 16)} 到期提醒</h3><span class="sub">借用设备归还日期</span></div>
        <div class="card-body"><div id="dueList"><div class="muted">加载中…</div></div></div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head"><h3>${ico('clock', 16)} 最近操作</h3>${canPerm('log.view') ? '<a class="btn btn-sm" href="#/logs">全部日志</a>' : ''}</div>
      <div class="card-body"><div id="recentOps"><div class="muted">加载中…</div></div></div>
    </div>
  `;

  // 借用中数量 + 到期提醒
  api('/api/forms?status=signed&type=borrow').then((r) => {
    const forms = (r.forms || []).filter((f) => f.type === 'borrow');
    const totalBorrow = forms.reduce((s, f) => s + (f.items || []).length, 0);
    const kb = $('#kpiBorrow'); if (kb) kb.textContent = totalBorrow;

    const nowT = Date.now();
    const rows = [];
    for (const f of forms) {
      for (const it of f.items || []) {
        const dev = store_devices_lookup(it.id);
        const stillOut = dev && dev.asset && dev.asset.owner === f.applicant;
        if (!stillOut) continue;
        const daysLeft = f.expectReturn ? Math.ceil((f.expectReturn - nowT) / 86400000) : null;
        rows.push({ f, it, daysLeft });
      }
    }
    rows.sort((a, b) => (a.daysLeft == null ? 9e9 : a.daysLeft) - (b.daysLeft == null ? 9e9 : b.daysLeft));
    const kf = $('#kpiBorrowFoot');
    const overdue = rows.filter((x) => x.daysLeft != null && x.daysLeft < 0).length;
    if (kf) kf.textContent = overdue ? `${overdue} 台已逾期，请及时归还` : '均在归还期限内';
    const box = $('#dueList');
    if (!box) return;
    box.innerHTML = rows.length ? rows.slice(0, 6).map((x) => {
      const dl = x.daysLeft;
      const badge = dl == null ? '<span class="badge">长期借用</span>'
        : dl < 0 ? `<span class="badge danger">已逾期 ${-dl} 天</span>`
        : dl === 0 ? '<span class="badge warn">今天到期</span>'
        : `<span class="badge blue">剩 ${dl} 天</span>`;
      return `<div class="feed-row" onclick="location.hash='#/forms/${encodeURIComponent(x.f.id)}'">
        <div class="feed-avatar">${ico('monitor', 16)}</div>
        <div class="feed-main">
          <div class="feed-name">${esc(x.it.hostname || x.it.model || '设备')}</div>
          <div class="feed-sub">${esc(x.f.applicant)} · ${esc(x.f.department || '—')} · 借出 ${x.f.signedAt ? dt(x.f.signedAt).slice(0, 10) : '—'}</div>
        </div>
        ${badge}
      </div>`;
    }).join('') : '<div class="muted" style="padding:14px 0;text-align:center">☑ 暂无即将到期的借用</div>';
  }).catch(() => {
    const kb = $('#kpiBorrow'); if (kb) kb.textContent = '0';
    const box = $('#dueList'); if (box) box.innerHTML = '<div class="muted">暂无借用记录</div>';
  });

  // 最近操作：有日志权限的看审计日志，其他人看设备动态
  const ops = $('#recentOps');
  if (canPerm('log.view')) {
    api('/api/logs?size=8').then((r) => {
      ops.innerHTML = (r.rows || []).length ? r.rows.map((row) => `
        <div class="feed-row" style="cursor:default">
          <div class="feed-avatar">${ico('users', 16)}</div>
          <div class="feed-main">
            <div class="feed-name">${esc(row.name || row.username)} · ${esc(row.actionName)}</div>
            <div class="feed-sub">${esc(row.targetName || row.detail || '')}</div>
          </div>
          <div class="feed-time">${timeAgo(row.at)}</div>
        </div>`).join('') : '<div class="muted">暂无操作记录</div>';
    }).catch(() => { ops.innerHTML = '<div class="muted">暂无操作记录</div>'; });
  } else {
    const stats = state.stats || computeStatsFallback();
    ops.innerHTML = stats.recent && stats.recent.length
      ? stats.recent.map(feedRow).join('')
      : '<div class="muted">还没有设备接入</div>';
  }
}

/* 按 id 在本地设备缓存中查找（找不到返回 null） */
function store_devices_lookup(id) {
  return (state.devices || []).find((d) => d.id === id) || null;
}

function computeStatsFallback() {
  const all = state.devices;
  const online = all.filter((d) => d.online);
  const osMap = new Map();
  all.forEach((d) => {
    const k = (d.os || '未知').replace(/Microsoft /, '').split(' ').slice(0, 2).join(' ');
    osMap.set(k, (osMap.get(k) || 0) + 1);
  });
  return {
    total: all.length, online: online.length, offline: all.length - online.length,
    onlineRate: all.length ? Math.round((online.length / all.length) * 100) : 0,
    avgCpu: online.length ? Math.round(online.reduce((s, d) => s + d.metrics.cpu, 0) / online.length) : 0,
    avgMem: online.length ? Math.round(online.reduce((s, d) => s + d.metrics.memUsedPct, 0) / online.length) : 0,
    osDist: [...osMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
    memDist: [{ name: '≤8GB', value: 0 }, { name: '16GB', value: 0 }, { name: '32GB', value: 0 }, { name: '≥64GB', value: 0 }],
    recent: all.slice().sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 6),
    highLoad: [],
  };
}

function patchOverview(stats) {
  if (!stats || state.route.name !== 'overview') return;
  const set = (k, v) => { const el = $(`[data-k="${k}"]`); if (el) el.innerHTML = v; };
  set('total', stats.total + '<small>台</small>');
  set('online', stats.online + '<small>台</small>');
  set('offline', stats.offline + '<small>台</small>');
  set('rate', stats.onlineRate + '%');
  set('avg', stats.avgCpu + '%<small>CPU</small>');
  set('avgmem', stats.avgMem + '%');

  const bars = $('[data-bars]');
  if (bars) bars.innerHTML = barsHtml(stats.memDist, stats.total);
  const feed = $('[data-feed]');
  if (feed && stats.recent) feed.innerHTML = stats.recent.map(feedRow).join('') || '<div class="muted">还没有设备接入</div>';
  const load = $('[data-load]');
  if (load) load.innerHTML = (stats.highLoad && stats.highLoad.length)
    ? stats.highLoad.map(loadRow).join('') : '<div class="muted">所有在线设备负载正常</div>';
}

const PALETTE = ['#2563eb', '#60a5fa', '#0ea5e9', '#818cf8', '#a5b4fc', '#cbd5e1', '#7dd3fc'];

function donutSvg(data, size = 148) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const stroke = 17;
  const r = (size - stroke) / 2 - 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const cx = size / 2;
  const rings = data.map((d, i) => {
    const len = (d.value / total) * c;
    const seg = `<circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="${PALETTE[i % PALETTE.length]}"
      stroke-width="${stroke}" stroke-dasharray="${len - 1.5} ${c - len + 1.5}"
      stroke-dashoffset="${-offset}" stroke-linecap="butt"></circle>`;
    offset += len;
    return seg;
  }).join('');
  return `<div class="donut" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}" style="transform:rotate(-90deg)">
      <circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="#eef2f8" stroke-width="${stroke}"></circle>
      ${rings}
    </svg>
    <div class="donut-center"><b>${total}</b><span>台设备</span></div>
  </div>`;
}

function barsHtml(dist, total) {
  const max = Math.max(1, ...dist.map((d) => d.value));
  return dist.map((d) => `
    <div class="bar-row">
      <div class="bar-top"><span>${esc(d.name)}</span><b>${d.value} 台</b></div>
      <div class="bar-track"><div class="bar-fill" style="width:${(d.value / max) * 100}%"></div></div>
    </div>`).join('') + `<div class="muted" style="font-size:12px;margin-top:2px">合计 ${total} 台</div>`;
}

function feedRow(d) {
  return `<div class="feed-row" onclick="location.hash='#/devices/${encodeURIComponent(d.id)}'">
    <div class="feed-avatar">${ico('monitor', 16)}</div>
    <div class="feed-main">
      <div class="feed-name">${esc(d.hostname)}</div>
      <div class="feed-sub">${esc(d.owner || '未指定使用人')} · ${esc(d.ip || '无 IP')}</div>
    </div>
    <div class="feed-time">${timeAgo(d.lastSeen)}</div>
  </div>`;
}

function loadRow(d) {
  const cpu = Math.round(d.metrics.cpu);
  const mem = Math.round(d.metrics.memUsedPct);
  return `<div class="feed-row" onclick="location.hash='#/devices/${encodeURIComponent(d.id)}'">
    <div class="feed-avatar">${ico('cpu', 16)}</div>
    <div class="feed-main">
      <div class="feed-name">${esc(d.hostname)}</div>
      <div class="feed-sub">${esc(d.owner || d.loginUser || '未指定使用人')}</div>
    </div>
    <div class="feed-time">
      <span class="badge ${cpu > 60 ? 'danger' : ''}">CPU ${cpu}%</span>
      <span class="badge ${mem > 85 ? 'danger' : ''}" style="margin-left:4px">内存 ${mem}%</span>
    </div>
  </div>`;
}

/* ------------------------- 资产管理 ------------------------- */
/* 只刷新表格行，不重建搜索框——中文输入法组字时整页重渲染会打断输入 */
function refreshDeviceRows() {
  const box = $('#deviceRows');
  if (!box) return;
  const list = state.devices.filter(matchesFilter);
  box.innerHTML = list.length ? list.map(deviceRow).join('') : emptyRows();
  const cnt = $('.toolbar-count');
  if (cnt) cnt.textContent = `已选 ${state.devSel.size} 台 · 共 ${list.length} 台`;
  const all = $('#selAll');
  if (all) { all.checked = state.devSel.size > 0 && list.length > 0 && state.devSel.size >= list.length; }
  bindDeviceRows();
}

function matchesFilter(d) {
  if (state.fType) {
    if (['laptop', 'desktop', 'server', 'aio', 'manual'].includes(state.fType)) {
      if (state.fType === 'laptop' && d.deviceTypeKey !== 'laptop') return false;
      if (state.fType === 'desktop' && d.deviceTypeKey !== 'desktop') return false;
      if (state.fType === 'server' && d.deviceTypeKey !== 'server') return false;
      if (state.fType === 'aio' && d.deviceTypeKey !== 'aio') return false;
      if (state.fType === 'manual' && !d.manual) return false;
    } else {
      // 管理员自定义分类：按资产类型 / 设备类型名称匹配
      const t = (d.asset && d.asset.type) || d.deviceType || '';
      if (t !== state.fType) return false;
    }
  }
  if (state.fDept && ((d.asset && d.asset.department) || '') !== state.fDept) return false;
  if (state.fLocNone && String((d.asset && d.asset.location) || '').trim()) return false;
  if (state.filter === 'online' && !d.online) return false;
  if (state.filter === 'offline' && d.online) return false;
  const q = state.search.trim().toLowerCase();
  if (!q) return true;
  const serial = (d.hardware && d.hardware.system && d.hardware.system.serial) || '';
  const hay = [d.hostname, d.ip, d.mac, d.owner, d.loginUser, d.cpu.model, d.gpu, d.asset.department,
    d.asset.location, d.asset.assetNo, d.asset.phone, d.os, d.deviceType, d.deviceVendor, d.deviceModel, serial].join(' ').toLowerCase();
  return hay.includes(q);
}

function devDepartments() {
  const set = new Set();
  state.devices.forEach((d) => { const v = (d.asset && d.asset.department) || ''; if (v) set.add(v); });
  const o = (state.settings && state.settings.options) || {};
  (o.departments || []).forEach((v) => set.add(v));
  return [...set].sort();
}

/* 管理员自定义的分类 / 状态 / 位置选项（服务端合并了默认项） */
function optAll() {
  const o = (state.settings && state.settings.options) || {};
  return {
    types: o.types && o.types.length ? o.types : ['台式机', '笔记本', '一体机', '服务器', '手动录入'],
    statuses: o.statuses && o.statuses.length ? o.statuses : ['在用', '借用中', '闲置', '备用', '维修中', '已报废'],
    departments: o.departments || [],
    locations: o.locations || [],
  };
}

/* 位置下拉建议：把位置字典写入 datalist，供手动新增 / 转交弹窗使用 */
function syncLocDatalist() {
  const dl = $('#locDatalist');
  if (!dl) return;
  dl.innerHTML = (optAll().locations || []).map((v) => `<option value="${esc(v)}"></option>`).join('');
}

/* 使用位置下拉：已有位置 + 历史值，允许为空 */
function locationOptionsHtml(cur, emptyText) {
  const c = (cur || '').trim();
  const list = optAll().locations.slice();
  if (c && !list.includes(c)) list.unshift(c);
  return `<option value="">${esc(emptyText || '未设置位置')}</option>` +
    list.map((v) => `<option value="${esc(v)}" ${v === c ? 'selected' : ''}>${esc(v)}</option>`).join('');
}
const BUILTIN_TYPE_KEYS = ['desktop', 'laptop', 'server', 'aio', 'manual'];

/* 筛选下拉里直接新增 分类 / 状态 / 部门 / 位置 */
async function addOptionFlow(kind) {
  const names = { type: '分类', status: '状态', dept: '部门', location: '使用位置' };
  const v = (prompt('请输入新的' + names[kind] + '名称（最多 20 个字）') || '').trim();
  if (!v) { renderDevicesView(true); return; }
  try {
    await api('/api/options', { method: 'POST', body: JSON.stringify({ kind, value: v, action: 'add' }) });
    await loadSettings();
    toast('已新增' + names[kind] + '：' + v);
  } catch (e) {
    toast(e.message);
  }
  renderDevicesView(true);
}

/* 电脑资产管理页标签（温度监控已独立到侧栏「温度监控」） */
function devTabsHtml(active) {
  const listN = (state.devices || []).length;
  return `<div class="dev-tabs">
    <button class="dev-tab ${active === 'list' ? 'on' : ''}" data-devtab="list">
      ${ico('box', 15)} <span>资产列表</span><em>${listN}</em>
    </button>
  </div>`;
}

function bindDevTabs() {
  $$('[data-devtab]').forEach((b) => b.addEventListener('click', () => {
    if (state.route.name !== 'devices') location.hash = '#/devices';
  }));
}

function renderDevicesView(keepScroll) {
  setTitle('电脑资产管理');
  /* 正在搜索框里打字时不整页重建，只刷表格，避免输入被打断 */
  if (keepScroll && document.activeElement && document.activeElement.id === 'searchInput' && $('#deviceRows')) {
    refreshDeviceRows();
    return;
  }
  if (!state.devSel) state.devSel = new Set();
  state.devSel.forEach((id) => { if (!state.devices.find((d) => d.id === id)) state.devSel.delete(id); });
  const sc = keepScroll ? window.scrollY : 0;
  const list = state.devices.filter(matchesFilter);
  const depts = devDepartments();
  const O = optAll();
  const typeOpts = [['', '全部分类'], ['desktop', '台式机'], ['laptop', '笔记本'], ['aio', '一体机'], ['server', '服务器'], ['manual', '手动录入']]
    .concat(O.types.filter((t) => !['台式机', '笔记本', '一体机', '服务器', '手动录入'].includes(t)).map((t) => [t, t]));
  const statusOpts = ['', 'online', 'offline'];
  const canOpt = canPerm('settings.edit');
  const selN = state.devSel.size;

  $('#view').innerHTML = `
    ${devTabsHtml('list')}
    <div class="filter-card card">
      <div class="filter-row">
        <div class="search">
          ${ico('search', 16)}
          <input id="searchInput" placeholder="搜索名称 / 使用人姓名 / 品牌 / 型号 / 序列号" value="${esc(state.search)}">
        </div>
        <select class="fsel" id="fType">
          ${typeOpts.map(([v, t]) => `<option value="${v}" ${(state.fType || '') === v ? 'selected' : ''}>${t}</option>`).join('')}
          ${canOpt ? '<option value="__add__">＋ 新增分类…</option>' : ''}
        </select>
        <select class="fsel" id="fStatus">
          ${statusOpts.map((v) => `<option value="${v}" ${((state.filter === 'online' || state.filter === 'offline') ? state.filter : '') === v ? 'selected' : ''}>${v === 'online' ? '在线（已开机）' : v === 'offline' ? '离线（已关机）' : '全部状态'}</option>`).join('')}
        </select>
        <select class="fsel" id="fDept">
          <option value="">全部部门</option>
          ${depts.map((v) => `<option value="${esc(v)}" ${state.fDept === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}
          ${canOpt ? '<option value="__add__">＋ 新增部门…</option>' : ''}
        </select>
        <div class="spacer"></div>
        ${state.fLocNone ? '<button class="filter-chip" id="clearLocNone">仅看未设置位置 ✕</button>' : ''}
        <div class="toolbar-count">已选 ${selN} 台 · 共 ${list.length} 台</div>
      </div>
      <div class="filter-row ops">
        <div class="spacer"></div>
        ${canPerm('device.export') ? `<button class="qbtn" id="exportBtn">${ico('excel', 15)} 导出Excel清单</button>` : ''}
        ${canPerm('device.qr') ? `
          <button class="qbtn" id="cardAllBtn" ${list.length ? '' : 'disabled'}>${ico('qr', 15)} 导出二维码卡</button>
          <button class="qbtn" id="printAllBtn" ${list.length ? '' : 'disabled'}>${ico('tag', 15)} 批量打印标签</button>` : ''}
        ${canPerm('device.create') ? `<button class="qbtn primary" id="addDeviceBtn">${ico('plus', 15)} 新增资产</button>` : ''}
      </div>
    </div>

    <div class="card table-card">
      <div class="table-scroll">
        <table>
          <thead><tr>
            <th style="width:36px"><input type="checkbox" id="selAll" ${list.length && selN === list.length ? 'checked' : ''}></th>
            <th>资产名称</th><th>资产编号</th><th>品牌 / 型号</th><th>序列号</th><th>分类</th>
            <th>规格 / 配置</th><th>使用部门</th><th>状态</th><th>使用人</th><th>使用位置</th><th>使用状态</th><th>负载 / 温度</th><th>操作</th>
          </tr></thead>
          <tbody id="deviceRows">
            ${list.length ? list.map(deviceRow).join('') : emptyRows()}
          </tbody>
        </table>
      </div>
    </div>
  `;

  // 下拉当前值
  $('#fStatus').value = (state.filter === 'online' || state.filter === 'offline') ? state.filter : '';
  $('#fDept').value = state.fDept || '';

  bindDevTabs();

  const cln = $('#clearLocNone');
  if (cln) cln.addEventListener('click', () => { state.fLocNone = false; renderDevicesView(true); });

  const input = $('#searchInput');
  let searchTimer = null;
  input.addEventListener('compositionstart', () => { input.dataset.composing = '1'; });
  input.addEventListener('compositionend', () => {
    delete input.dataset.composing;
    state.search = input.value;
    if (!searchTimer) searchTimer = setTimeout(refreshDeviceRows, 60);
  });
  input.addEventListener('input', (e) => {
    state.search = e.target.value;
    if (input.dataset.composing) return; // 输入法组字中不打断
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(refreshDeviceRows, 120);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && searchTimer) { clearTimeout(searchTimer); refreshDeviceRows(); }
    if (e.key === 'Escape') {
      input.value = ''; state.search = '';
      if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
      refreshDeviceRows();
    }
  });
  $('#fType').addEventListener('change', (e) => {
    if (e.target.value === '__add__') { addOptionFlow('type'); return; }
    state.fType = e.target.value; renderDevicesView(true);
  });
  $('#fStatus').addEventListener('change', (e) => {
    state.filter = e.target.value; renderDevicesView(true);
  });
  $('#fDept').addEventListener('change', (e) => {
    if (e.target.value === '__add__') { addOptionFlow('dept'); return; }
    state.fDept = e.target.value; renderDevicesView(true);
  });
  $('#selAll').addEventListener('change', (e) => {
    const ids = state.devices.filter(matchesFilter).map((d) => d.id);
    state.devSel = new Set(e.target.checked ? ids : []);
    renderDevicesView(true);
  });
  const addBtn = $('#addDeviceBtn');
  if (addBtn) addBtn.addEventListener('click', () => openManualModal());
  const exportBtn = $('#exportBtn');
  if (exportBtn) exportBtn.addEventListener('click', () => { window.location.href = '/api/devices/export'; });
  const printAll = $('#printAllBtn');
  if (printAll) printAll.addEventListener('click', () => {
    const ids = [...state.devSel.length ? state.devSel : new Set(state.devices.filter(matchesFilter).map((d) => d.id))];
    if (!ids.length) { toast('当前列表没有设备'); return; }
    if (ids.length > 30 && !confirm(`即将生成 ${ids.length} 张标签，数量较多，确定继续吗？`)) return;
    location.hash = '#/print/' + ids.map(encodeURIComponent).join(',');
  });
  const cardAll = $('#cardAllBtn');
  if (cardAll) cardAll.addEventListener('click', () => {
    const ids = [...state.devSel.length ? state.devSel : new Set(state.devices.filter(matchesFilter).map((d) => d.id))];
    if (!ids.length) { toast('当前列表没有设备'); return; }
    if (ids.length > 30 && !confirm(`即将生成 ${ids.length} 张资料卡，确定继续吗？`)) return;
    location.hash = '#/cards/' + ids.map(encodeURIComponent).join(',');
  });
  bindDeviceRows();
  if (keepScroll) window.scrollTo({ top: sc });
}

function bindDeviceRows() {
  $$('#deviceRows tr[data-id]').forEach((tr) => {
    const id = tr.dataset.id;
    const cb = tr.querySelector('input[type=checkbox]');
    if (cb) cb.addEventListener('click', (e) => e.stopPropagation());
    if (cb) cb.addEventListener('change', () => {
      if (!state.devSel) state.devSel = new Set();
      if (cb.checked) state.devSel.add(id); else state.devSel.delete(id);
      tr.classList.toggle('sel', cb.checked);
      const cnt = $('.toolbar-count');
      if (cnt) {
        const total = state.devices.filter(matchesFilter).length;
        cnt.textContent = `已选 ${state.devSel.size} 台 · 共 ${total} 台`;
      }
      const all = $('#selAll');
      if (all) all.checked = state.devSel.size > 0 && state.devSel.size >= state.devices.filter(matchesFilter).length;
    });
    tr.addEventListener('click', () => { location.hash = '#/devices/' + encodeURIComponent(id); });
    const vw = tr.querySelector('[data-act="view"]');
    if (vw) vw.addEventListener('click', (e) => {
      e.stopPropagation();
      location.hash = '#/devices/' + encodeURIComponent(id);
    });
    const dp = tr.querySelector('[data-act="dept"]');
    if (dp) dp.addEventListener('click', (e) => { e.stopPropagation(); openDeptModal([id]); });
    const stb = tr.querySelector('[data-act="status"]');
    if (stb) stb.addEventListener('click', (e) => { e.stopPropagation(); openStatusModal([id]); });
    const tf = tr.querySelector('[data-act="transfer"]');
    if (tf) tf.addEventListener('click', (e) => {
      e.stopPropagation();
      const d = state.devices.find((x) => x.id === id);
      if (d) openTransferModal(d);
    });
    const lo = tr.querySelector('[data-act="loan"]');
    if (lo) lo.addEventListener('click', (e) => { e.stopPropagation(); openNewFormModal('receive', [id]); });
    const ed = tr.querySelector('[data-act="edit"]');
    if (ed) ed.addEventListener('click', (e) => {
      e.stopPropagation();
      const d = state.devices.find((x) => x.id === id);
      if (d) location.hash = '#/devices/' + encodeURIComponent(id);
    });
    const del = tr.querySelector('[data-act="del"]');
    if (del) del.addEventListener('click', async (e) => {
      e.stopPropagation();
      const d = state.devices.find((x) => x.id === id);
      if (!d || !confirm('确定要删除设备「' + d.hostname + '」吗？')) return;
      try {
        await api('/api/devices/' + encodeURIComponent(id), { method: 'DELETE' });
        toast('设备已删除');
        loadDevices().then(() => renderDevicesView());
      } catch (err) { toast(err.message); }
    });
  });
}

function emptyRows() {
  return `<tr><td colspan="12"><div class="empty">
    <h4>没有符合条件的资产</h4>
    <p>给电脑安装采集端自动纳管，或点击右上角「新增资产」登记闲置电脑</p>
  </div></td></tr>`;
}

function usageBar(v) {
  const p = pct(v);
  const cls = p >= 85 ? 'high' : p >= 60 ? 'mid' : '';
  return `<div class="usage"><div class="track"><div class="fill ${cls}" style="width:${p}%"></div></div><em>${Math.round(p)}%</em></div>`;
}

function rateShort(kb) {
  const n = Number(kb) || 0;
  if (n < 1) return '0';
  if (n < 1024) return (n < 10 ? n.toFixed(1) : String(Math.round(n))) + 'K';
  return (n / 1024).toFixed(1) + 'M';
}

function netCell(rx, tx) {
  const r = Number(rx) || 0;
  const t = Number(tx) || 0;
  return `<div class="net" title="接收 ${r.toFixed(1)} KB/s · 发送 ${t.toFixed(1)} KB/s">
    <span class="rx">↓${rateShort(r)}</span><span class="tx">↑${rateShort(t)}</span></div>`;
}

function deviceRow(d) {
  const a = d.asset || {};
  const assetSt = a.status || '在用';
  const stCls = { '在用': 'on', '借用中': 'blue', '备用': 'blue', '闲置': '', '维修中': 'warn', '已报废': 'danger' }[assetSt] || '';
  const serial = (d.hardware && d.hardware.system && d.hardware.system.serial) || '';
  const typeText = d.manual ? (a.type || '手动录入') : (d.deviceType || '待采集');
  const typeCls = d.deviceTypeKey && ['laptop', 'desktop', 'server', 'aio'].includes(d.deviceTypeKey) ? d.deviceTypeKey : '';
  const brandModel = [a.vendor || (d.hardware && d.hardware.system && d.hardware.system.manufacturer) || d.deviceVendor,
    a.model || (d.hardware && d.hardware.system && d.hardware.system.model) || d.deviceModel]
    .filter(Boolean).join(' ') || '—';
  const cfg = d.manual
    ? ([d.cpu && d.cpu.model ? cpuFull(d.cpu.model) : '', d.memory && d.memory.total && gb(d.memory.total) !== '—' ? gb(d.memory.total) + ' 内存' : '', a.type || ''].filter(Boolean).join(' · ') || '未填写配置')
    : [cpuFull(d.cpu.model),
      gb(d.memory.total) !== '—' ? gb(d.memory.total) + ' 内存' : '',
      d.diskCount ? d.diskCount + ' 盘' : '',
      d.gpu || ''].filter(Boolean).join(' · ');
  /* 温度超限角标：只有超过阈值才出现，避免表格太挤 */
  const th = d.thermal || {};
  const thVal = th.hottest ? (Math.round(th.hottest * 10) / 10) : 0;
  const tempBadge = (!d.manual && th.level >= 2)
    ? `<span class="badge danger" title="${esc('温度' + (th.levelText || '超限') + '，最高 ' + thVal + '℃，点击设备查看各部温度')}">${thVal}℃</span>`
    : '';
  /* 行内硬件温度：CPU / 显卡 / 内存 / 硬盘 / 主板 全部直接显示，按阈值着色 */
  const tCfg = thermalCfgOf();
  const hasTemp = !d.manual && [th.cpu, th.gpu, th.mem, th.disk, th.board].some((v) => Number(v) > 0);
  const tcell = (label, v, lim) => {
    const n = Number(v) || 0;
    const lv = tempLevel(n, lim);
    const color = n > 0 ? (TEMP_COLOR[lv] || '#334155') : '#c3ccd9';
    return `<span class="rt-t" style="color:${color}" title="${label} ${n > 0 ? n + '℃' : '无传感器'}（告警阈值 ${lim}℃）">${label} ${n > 0 ? Math.round(n * 10) / 10 + '°' : '—'}</span>`;
  };
  const tempsGrid = hasTemp ? `<div class="rt-temps">
      ${tcell('CPU', th.cpu, tCfg.cpu)}${tcell('显卡', th.gpu, tCfg.gpu)}
      ${tcell('内存', th.mem, tCfg.mem)}${tcell('硬盘', th.disk, tCfg.disk)}
      ${tcell('主板', th.board, tCfg.board)}
    </div>` : '';
  const checked = state.devSel && state.devSel.has(d.id) ? 'checked' : '';
  return `<tr data-id="${esc(d.id)}" class="${checked ? 'sel' : ''}">
    <td class="c-check"><input type="checkbox" ${checked}></td>
    <td class="c-host">
      <div class="cell-host">
        <div class="avatar">${ico('monitor', 16)}</div>
        <div><b>${esc(d.hostname)}</b><span>${esc(d.manual ? '资产台账 · 未接入' : (d.ip || '—'))}</span></div>
      </div>
    </td>
    <td><span class="mono" style="font-size:12px">${esc(a.assetNo || '—')}</span></td>
    <td style="max-width:150px"><span style="display:block;font-size:12px;color:var(--muted)" title="${esc(brandModel)}">${esc(brandModel)}</span></td>
    <td style="max-width:110px"><span class="mono" style="font-size:11.5px;color:var(--muted);display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(serial || '')}">${esc(serial || '—')}</span></td>
    <td>${typeCls ? `<span class="dtype ${typeCls}">${esc(typeText)}</span>` : `<span style="font-size:12.5px;color:var(--muted)">${esc(typeText)}</span>`}</td>
    <td style="max-width:300px"><span style="display:block;font-size:12px;color:var(--muted);line-height:1.5" title="${esc(cfg)}">${esc(cfg)}</span></td>
    <td style="white-space:nowrap">${esc(a.department || '—')}</td>
    <td class="c-stat" style="white-space:nowrap">${d.manual
      ? '<span class="badge blue">手动录入</span>'
      : `<span class="badge ${d.online ? 'on' : 'off'}" data-online title="${d.online ? '电脑已开机，心跳正常' : '电脑已关机或断网，超过 6 分钟未收到心跳'}"><i class="dot ${d.online ? 'on' : 'off'}"></i>${d.online ? '在线' : '离线'}</span>`}${(!d.manual && tempBadge) ? `<div style="margin-top:3px">${tempBadge}</div>` : ''}</td>
    <td class="c-user" style="white-space:nowrap"><div style="font-weight:500">${esc(a.owner || '未指定')}</div><div style="font-size:11.5px;color:var(--muted-2);white-space:nowrap">${esc(a.phone || '')}</div></td>
    <td style="white-space:nowrap"><span class="loc-chip" title="${esc(a.location || '未设置位置')}">${ico('tag', 12)} ${esc(a.location || '—')}</span></td>
    <td class="c-asset-st" style="white-space:nowrap"><span class="badge ${stCls}" title="使用状态">${esc(assetSt)}</span></td>
    <td class="c-real">${d.manual
      ? '<span class="muted" style="font-size:12px">未接入</span>'
      : `<div style="min-width:96px">${usageBar(d.metrics.cpu)}<div style="height:4px"></div>${usageBar(d.metrics.memUsedPct)}${tempsGrid}
        </div>`}</td>
    <td class="c-ops" onclick="event.stopPropagation()">
      <div class="row-ops">
        <button class="rbtn" data-act="view" title="查看电脑信息">查看电脑信息</button>
        ${canPerm('device.edit') ? `<button class="rbtn" data-act="dept" title="更改使用部门">更改使用部门</button>` : ''}
        ${canPerm('device.edit') ? `<button class="rbtn" data-act="status" title="更改电脑使用状态">更改电脑使用状态</button>` : ''}
        ${canPerm('device.transfer') ? `<button class="rbtn" data-act="transfer" title="更换使用人">更换使用人</button>` : ''}
        ${canPerm('form.create') ? `<button class="rbtn" data-act="loan" title="领用 / 借用">领用借出</button>` : ''}
        ${canPerm('device.qr') ? `<a class="rbtn" href="#/cards/${encodeURIComponent(d.id)}" title="二维码资料卡">二维码卡</a>` : ''}
        ${d.manual && canPerm('device.edit') ? `<button class="rbtn" data-act="edit" title="编辑配置">编辑</button>` : ''}
        ${canPerm('device.delete') ? `<button class="rbtn danger" data-act="del" title="删除">删除</button>` : ''}
      </div>
    </td>
  </tr>`;
}

/* ------------------- 二维码 / 流转记录 / 标签打印 ------------------- */
function usageList(hist) {
  const list = (hist || []).slice().reverse();
  if (!list.length) {
    return '<div class="ulog-empty">暂无使用记录。转交设备或修改使用人后，这里会自动记录「谁在什么时候从谁手里接走」。</div>';
  }
  return '<ul class="ulog">' + list.map((u) => {
    const label = u.action === 'transfer' ? '转交' : u.action === 'assign' ? '分配' : u.action === 'return' ? '归还' : '记录';
    const flow = u.from
      ? `${esc(u.from)}<span class="ar">→</span><b>${esc(u.to || '')}</b>`
      : `<b>${esc(u.to || '')}</b>`;
    const extra = [u.department, u.location].filter(Boolean).join(' · ');
    return `<li>
      <div class="t">${dt(u.at)}</div>
      <div class="b"><span class="act ${esc(u.action || '')}">${label}</span>${flow}
        ${extra ? `<i>${esc(extra)}</i>` : ''}
        ${u.note ? `<em>${esc(u.note)}</em>` : ''}
        ${u.by ? `<u>操作人 ${esc(u.by)}</u>` : ''}
      </div></li>`;
  }).join('') + '</ul>';
}

async function loadQr(id) {
  const box = $('#qrBox');
  if (!box) return;
  try {
    const r = await api('/api/devices/' + encodeURIComponent(id) + '/qr?size=200');
    box.innerHTML = r.svg;
    const link = $('#qrLink');
    if (link) link.value = r.url;
  } catch (e) {
    box.innerHTML = '<div class="qr-skel" style="color:var(--danger)">二维码生成失败</div>';
  }
}

function openTransferModal(d) {
  const m = $('#transferModal');
  if (!m) return;
  const asset = d.asset || {};
  m.dataset.devId = d.id;
  $('#transferSub').textContent = d.hostname + ' · 转交后自动生成流转记录，扫码即可查到';
  $('#tfFrom').textContent = asset.owner || '未指定';
  $('#tfTo').textContent = '新使用人';
  $('#t-to').value = '';
  $('#t-department').innerHTML = deptOptionsHtml(asset.department);
  syncLocDatalist();
  $('#t-location').value = asset.location || '';
  /* 转交原因：下拉预设，选「其他」时显示自定义输入框 */
  const noteSel = $('#t-note-sel');
  const noteBox = $('#t-note-custom');
  const noteInput = $('#t-note');
  if (noteSel) {
    noteSel.value = '更换使用人';
    if (noteBox) noteBox.style.display = 'none';
    if (noteInput) noteInput.value = '';
    noteSel.onchange = () => {
      const custom = noteSel.value === '__custom__';
      if (noteBox) noteBox.style.display = custom ? '' : 'none';
      if (noteInput && !custom) noteInput.value = '';
      if (custom && noteInput) noteInput.focus();
    };
  } else if (noteInput) {
    noteInput.value = '';
  }
  $('#tErr').textContent = '';
  $('#t-to').oninput = () => { $('#tfTo').textContent = $('#t-to').value.trim() || '新使用人'; };
  m.classList.remove('hidden');
  setTimeout(() => { const el = $('#t-to'); if (el) el.focus(); }, 60);
}

function closeTransferModal() {
  const m = $('#transferModal');
  if (m) m.classList.add('hidden');
}

/* 部门下拉选项：只允许划分到已有部门，不允许手填 */
function deptOptionsHtml(cur) {
  const deps = optAll().departments.slice();
  const c = (cur || '').trim();
  if (c && !deps.includes(c)) deps.unshift(c);
  return '<option value="">未分部门</option>' +
    deps.map((d) => `<option value="${esc(d)}" ${d === c ? 'selected' : ''}>${esc(d)}</option>`).join('');
}

/* ------------------- 划分部门（列表行内 / 批量） ------------------- */
function openDeptModal(ids) {
  const m = $('#deptModal');
  if (!m || !ids || !ids.length) return;
  m.dataset.ids = JSON.stringify(ids);
  const first = state.devices.find((x) => x.id === ids[0]);
  const cur = (first && first.asset && first.asset.department) || '';
  $('#deptSub').textContent = ids.length === 1
    ? (first ? first.hostname + ' · ' : '') + '从已有部门中选择，保存后立即生效'
    : `已选 ${ids.length} 台设备 · 从已有部门中选择`;
  $('#dp-sel').innerHTML = deptOptionsHtml(ids.length === 1 ? cur : '');
  const sel = state.devSel && state.devSel.size > 0;
  const brow = $('#dp-batch-row');
  if (brow) {
    brow.classList.toggle('hidden', !sel);
    const n = $('#dp-batch-n');
    if (n) n.textContent = state.devSel.size;
    const cb = $('#dp-batch');
    if (cb) cb.checked = false;
  }
  $('#dpErr').textContent = '';
  m.classList.remove('hidden');
}

function closeDeptModal() {
  const m = $('#deptModal');
  if (m) m.classList.add('hidden');
}

/* ---- 使用状态快捷修改（列表操作列） ---- */
function openStatusModal(ids) {
  const m = $('#statusModal');
  if (!m || !ids || !ids.length) return;
  m.dataset.ids = JSON.stringify(ids);
  const first = state.devices.find((x) => x.id === ids[0]);
  const cur = (first && first.asset && first.asset.status) || '在用';
  $('#stSub').textContent = ids.length === 1
    ? (first ? first.hostname + ' · ' : '') + '选择新的使用状态，保存后立即生效'
    : `已选 ${ids.length} 台设备 · 统一修改使用状态`;
  $('#st-sel').innerHTML = optAll().statuses.map((v) =>
    `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const sel = state.devSel && state.devSel.size > 0;
  const brow = $('#st-batch-row');
  if (brow) {
    brow.classList.toggle('hidden', !sel);
    const n = $('#st-batch-n');
    if (n) n.textContent = state.devSel.size;
    const cb = $('#st-batch');
    if (cb) cb.checked = false;
  }
  $('#stErr').textContent = '';
  m.classList.remove('hidden');
}

function closeStatusModal() {
  const m = $('#statusModal');
  if (m) m.classList.add('hidden');
}

async function submitStatus() {
  const m = $('#statusModal');
  if (!m) return;
  const st = $('#st-sel').value;
  let ids = [];
  try { ids = JSON.parse(m.dataset.ids || '[]'); } catch (e) { ids = []; }
  const batchCb = $('#st-batch');
  if (batchCb && batchCb.checked && state.devSel && state.devSel.size) {
    ids = [...new Set(ids.concat([...state.devSel]))];
  }
  if (!ids.length) { $('#stErr').textContent = '没有要修改的设备'; return; }
  const btn = $('#stSave');
  btn.disabled = true;
  let ok = 0, fail = 0;
  for (const id of ids) {
    try {
      await api('/api/devices/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ status: st }) });
      ok++;
    } catch (e) { fail++; }
  }
  btn.disabled = false;
  closeStatusModal();
  if (state.devSel) { state.devSel.clear(); }
  toast(fail ? `修改完成：${ok} 台成功，${fail} 台失败` : `使用状态已改为「${st}」（${ok} 台）`);
  await loadDevices();
  if (state.route.name === 'device') await renderDevice(state.route.id);
  else renderDevicesView();
}

async function submitDept() {
  const m = $('#deptModal');
  if (!m) return;
  const dep = $('#dp-sel').value;
  let ids = [];
  try { ids = JSON.parse(m.dataset.ids || '[]'); } catch (e) { ids = []; }
  const batchCb = $('#dp-batch');
  if (batchCb && batchCb.checked && state.devSel && state.devSel.size) {
    ids = [...new Set(ids.concat([...state.devSel]))];
  }
  if (!ids.length) { $('#dpErr').textContent = '没有要划分的设备'; return; }
  const btn = $('#dpSave');
  btn.disabled = true;
  let ok = 0, fail = 0;
  for (const id of ids) {
    try {
      await api('/api/devices/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ department: dep }) });
      ok++;
    } catch (e) { fail++; }
  }
  btn.disabled = false;
  closeDeptModal();
  if (state.devSel) { state.devSel.clear(); }
  toast(fail ? `划分完成：${ok} 台成功，${fail} 台失败` : (dep ? `已划分到「${dep}」（${ok} 台）` : `已清除部门（${ok} 台）`));
  await loadDevices();
  if (state.route.name === 'device') await renderDevice(state.route.id);
  else renderDevicesView();
}

/* 转交原因：下拉选预设，或「其他」时取自定义输入 */
function transferNoteValue() {
  const sel = $('#t-note-sel');
  const input = $('#t-note');
  if (sel) return sel.value === '__custom__' ? (input ? input.value.trim() : '') : sel.value;
  return input ? input.value.trim() : '';
}

async function submitTransfer() {
  const m = $('#transferModal');
  if (!m) return;
  const id = m.dataset.devId;
  const to = $('#t-to').value.trim();
  if (!to) { $('#tErr').textContent = '请填写接收人'; return; }
  const btn = $('#tSave');
  btn.disabled = true;
  try {
    await api('/api/devices/' + encodeURIComponent(id) + '/transfer', {
      method: 'POST',
      body: JSON.stringify({
        to,
        department: $('#t-department').value.trim(),
        location: $('#t-location').value.trim(),
        note: transferNoteValue(),
      }),
    });
    closeTransferModal();
    toast('已转交给 ' + to);
    if (state.route.name === 'device' && state.route.id === id) await renderDevice(id);
    loadDevices();
  } catch (e) {
    $('#tErr').textContent = e.message;
  }
  btn.disabled = false;
}

const LABEL_SIZES = [
  { key: '60-40', name: '60 × 40 mm（常见标签机）', w: 60, h: 40 },
  { key: '70-50', name: '70 × 50 mm', w: 70, h: 50 },
  { key: '50-30', name: '50 × 30 mm（小标签）', w: 50, h: 30 },
  { key: '40-30', name: '40 × 30 mm（迷你标签）', w: 40, h: 30 },
  { key: 'a4', name: 'A4 整页（每行 3 张，70×40）', w: 0, h: 0 },
];

function labelHtml(it) {
  const d = it.d;
  const raw = it.raw || {};
  const asset = d.asset || {};
  const sys = (raw.hardware && raw.hardware.system) || {};
  let sn = sys.serial && sys.serial !== 'Default string' ? sys.serial : (d.mac || '');
  return `<div class="label">
    <div class="lb-head">
      <span class="lb-brand">苏州首鑫达 · IT 资产</span>
      <span class="lb-type">${esc(d.deviceType || asset.type || '设备')}</span>
    </div>
    <div class="lb-body">
      <div class="lb-qr">${it.qr || ''}</div>
      <div class="lb-info">
        <div class="lb-host">${esc(d.hostname)}</div>
        <div class="lb-line"><span>资产编号</span><b>${esc(asset.assetNo || '—')}</b></div>
        <div class="lb-line"><span>使用人</span><b>${esc(asset.owner || '未分配')}</b></div>
        <div class="lb-line"><span>部门</span><b>${esc(asset.department || '—')}</b></div>
        ${sn ? `<div class="lb-sn">SN ${esc(sn)}</div>` : ''}
      </div>
    </div>
  </div>`;
}

function applyLabelSize(key) {
  const sz = LABEL_SIZES.find((s) => s.key === key) || LABEL_SIZES[0];
  const sheet = $('#labelSheet');
  if (sheet) sheet.className = 'label-sheet size-' + sz.key;
  let st = document.getElementById('printPageStyle');
  if (!st) { st = document.createElement('style'); st.id = 'printPageStyle'; document.head.appendChild(st); }
  st.textContent = sz.w ? `@page{size:${sz.w}mm ${sz.h}mm;margin:0}` : '@page{size:A4;margin:8mm}';
  const skip = $('#skipCount');
  renderLabelSheet();
  if (skip) skip.value = skip.value || '0';
}

let PRINT_ITEMS = [];

function renderLabelSheet() {
  const sheet = $('#labelSheet');
  if (!sheet) return;
  const skip = Math.max(0, Math.min(30, parseInt(($('#skipCount') || {}).value, 10) || 0));
  const blanks = Array.from({ length: skip }, () => '<div class="label blank"></div>').join('');
  sheet.innerHTML = blanks + PRINT_ITEMS.map(labelHtml).join('');
}

async function renderPrintView(ids) {
  setTitle('打印资产标签', '选好尺寸后点打印，贴在设备上即可扫码');
  if (!ids.length) {
    $('#view').innerHTML = '<div class="card"><div class="empty"><h4>还没有选择设备</h4><p>请从设备列表或设备详情页点击「打印标签」</p><div style="margin-top:14px"><a class="btn" href="#/devices">返回设备列表</a></div></div></div>';
    return;
  }

  $('#view').innerHTML = '<div class="card"><div class="empty"><h4>正在准备标签…</h4><p>正在生成二维码</p></div></div>';

  const items = (await Promise.all(ids.map(async (id) => {
    try {
      const [r, q] = await Promise.all([
        api('/api/devices/' + encodeURIComponent(id)),
        api('/api/devices/' + encodeURIComponent(id) + '/qr?size=220'),
      ]);
      return { d: r.device, raw: r.raw || {}, qr: q.svg, url: q.url };
    } catch (_) { return null; }
  }))).filter(Boolean);

  PRINT_ITEMS = items;

  if (!items.length) {
    $('#view').innerHTML = '<div class="card"><div class="empty"><h4>设备加载失败</h4><p>请返回列表重试</p></div></div>';
    return;
  }

  $('#view').innerHTML = `
    <div class="print-bar no-print">
      <a class="btn" href="#/devices">${ico('back', 15)} 返回</a>
      <div class="pb-group">
        <label>标签尺寸</label>
        <select id="labelSize">
          ${LABEL_SIZES.map((s) => `<option value="${s.key}">${s.name}</option>`).join('')}
        </select>
      </div>
      <div class="pb-group">
        <label>前面留空</label>
        <input type="number" id="skipCount" value="0" min="0" max="30">
      </div>
      <div class="pb-group pb-hint">打印张数 <b>${items.length}</b></div>
      <div class="spacer"></div>
      <button class="btn btn-primary" id="doPrint">${ico('tag', 15)} 打印</button>
    </div>
    <div class="print-tip no-print">
      提示：标签打印机请先在系统里把纸张设为对应的不干胶尺寸；用 A4 不干胶纸则选「A4 整页」，
      打印时把「边距」设为默认、缩放 100%，不要勾选「适应页面」。
    </div>
    <div class="label-sheet size-60-40" id="labelSheet"></div>
  `;

  applyLabelSize('60-40');
  const sizeSel = $('#labelSize');
  if (sizeSel) sizeSel.addEventListener('change', () => applyLabelSize(sizeSel.value));
  const skipInput = $('#skipCount');
  if (skipInput) skipInput.addEventListener('input', renderLabelSheet);
  const printBtn = $('#doPrint');
  if (printBtn) printBtn.addEventListener('click', () => window.print());
}

function shortCpu(model) {
  if (!model) return '未知 CPU';
  return String(model)
    .replace(/\(R\)|\(TM\)|CPU|Processor/gi, '')
    .replace(/\s+/g, ' ').trim().slice(0, 30);
}
/* 完整型号（只去掉 (R)/(TM)/CPU 等噪声，不截断） */
function cpuFull(model) {
  if (!model) return '未知 CPU';
  return String(model)
    .replace(/\(R\)|\(TM\)|\bCPU\b|Processor/gi, '')
    .replace(/\s+/g, ' ').trim();
}
function shortOs(os) {
  if (!os) return '未知系统';
  return String(os).replace(/Microsoft\s*/i, '').replace(/\s*专业工作站版|\s*Professional|\s*Home/gi, '').slice(0, 24);
}

function patchRow(d) {
  if (d.manual) { renderDevicesView(true); return; }
  const tr = $(`tr[data-id="${cssEscape(d.id)}"]`);
  if (!tr) { renderDevicesView(true); return; }
  const badge = tr.querySelector('[data-online]') || tr.querySelector('.c-stat .badge');
  if (badge) {
    badge.className = 'badge ' + (d.online ? 'on' : 'off');
    badge.innerHTML = `<i class="dot ${d.online ? 'on' : 'off'}"></i>${d.online ? '在线' : '离线'}`;
  }
  const cpuCell = tr.querySelector('.c-cpu');
  if (cpuCell) cpuCell.innerHTML = usageBar(d.metrics.cpu);
  const memCell = tr.querySelector('.c-mem');
  if (memCell) memCell.innerHTML = usageBar(d.metrics.memUsedPct);
  const diskCell = tr.querySelector('.c-disk');
  if (diskCell) diskCell.innerHTML = usageBar(d.metrics.diskUsedPct);
  const netCellEl = tr.querySelector('.c-net');
  if (netCellEl) netCellEl.innerHTML = netCell(d.metrics.netRx, d.metrics.netTx);
  const gpuCell = tr.querySelector('.c-gpu');
  if (gpuCell) gpuCell.innerHTML = d.metrics.gpuOk ? usageBar(d.metrics.gpu) : '<span class="muted" style="font-size:12px">—</span>';
  const extraCell = tr.querySelector('.c-extra');
  if (extraCell) {
    extraCell.textContent = `硬盘 ${Math.round(pct(d.metrics.diskUsedPct))}% · ${rateShort(d.metrics.netRx)} 收 / ${rateShort(d.metrics.netTx)} 发 · 显卡 ${d.metrics.gpuOk ? Math.round(d.metrics.gpu) + '%' : '—'}`;
  }
  const timeCell = tr.querySelector('.c-time span');
  if (timeCell) timeCell.textContent = timeAgo(d.lastSeen);
  const userCell = tr.querySelector('.c-user');
  if (userCell) {
    userCell.innerHTML = `<div style="font-weight:500">${esc(d.owner || '未指定')}</div>
      <div style="font-size:11.5px;color:var(--muted-2)">${esc(d.asset.department || '—')}</div>`;
  }
}

function refreshStatus() {
  if (state.route.name !== 'devices') return;
  /* 与服务端保持一致：用服务端下发的 onlineTimeout（6 分钟）判定，
     不要写死 45 秒 —— 采集端全量上报是 5 分钟一次，45 秒会把正常在线的机器误判为离线。 */
  const tmo = state.onlineTimeout || 360000;
  state.devices.forEach((d) => {
    if (d.manual) return;                 // 台账设备不做心跳判定
    const online = Date.now() - (d.lastSeen || 0) < tmo;
    if (online !== d.online) { d.online = online; patchRow(d); }
  });
}

/* ------------------------- 设备详情 ------------------------- */
async function renderDevice(id) {
  setTitle('设备详情', '');
  let data;
  try {
    data = await api('/api/devices/' + encodeURIComponent(id));
  } catch (e) {
    $('#view').innerHTML = `<div class="card"><div class="empty"><h4>设备不存在或已被删除</h4>
      <p>${esc(e.message)}</p><div style="margin-top:14px"><a class="btn" href="#/devices">返回列表</a></div></div></div>`;
    return;
  }
  const d = data.device;
  const raw = data.raw || {};
  state.current = d;
  state.history = (data.history || []).slice(-120);
  const hw = raw.hardware || {};
  const asset = d.asset || {};
  const isManual = !!d.manual;

  setTitle(d.hostname, (d.owner || '未指定使用人') + ' · ' + (isManual ? (asset.type || '手动录入 · 未接入') : (d.ip || '无 IP')));

  $('#view').innerHTML = `
    <button class="btn btn-ghost btn-sm back-btn" onclick="location.hash='#/devices'">${ico('back', 15)} 返回设备列表</button>

    <div class="card" style="padding:20px;margin-bottom:16px">
      <div class="detail-head" style="margin-bottom:0">
        <div class="cell-host" style="gap:14px">
          <div class="avatar" style="width:46px;height:46px;border-radius:12px;flex:0 0 46px">${ico('monitor', 22)}</div>
          <div>
            <div class="detail-title">
              <h2>${esc(d.hostname)}</h2>
              ${d.deviceType ? `<span class="dtype ${d.deviceTypeKey}">${esc(d.deviceType)}</span>` : ''}
              ${isManual
                ? '<span class="badge blue">手动录入</span>'
                : `<span class="badge ${d.online ? 'on' : 'off'}" id="d-status"><i class="dot ${d.online ? 'on' : 'off'}"></i>${d.online ? '在线' : '离线'}</span>`}
              <span class="badge ${isManual ? 'warn' : 'blue'}">${esc(asset.status || '在用')}</span>
            </div>
            <div class="detail-meta">
              ${isManual ? '' : `<span>IP ${esc(d.ip || '—')}</span><span>${esc(d.os || '')}</span><span id="d-seen">最后上报 ${timeAgo(d.lastSeen)}</span>`}
              <span>${esc([d.deviceVendor, d.deviceModel].filter(Boolean).join(' ') || (isManual ? '手动登记' : '机型待采集'))}</span>
              <span>${esc(asset.department || '未分部门')}</span>
              <span>资产编号 ${esc(asset.assetNo || '—')}</span>
              <span>存放位置 ${esc(asset.location || '—')}</span>
            </div>
          </div>
        </div>
        <div class="detail-actions">
          <a class="btn" href="#/devices">${ico('back', 15)} 列表</a>
          <button class="btn" id="printLabelBtn" title="打印资产标签，含二维码">${ico('tag', 15)} 打印标签</button>
          <button class="btn" id="printCardBtn" title="打印资料卡，信息更全，贴在机身上">${ico('card', 15)} 资料卡</button>
          ${canPerm('form.create') ? `<button class="btn" id="issueBtn">${ico('sign', 15)} 领用 / 借用</button>` : ''}
          ${isManual && canPerm('device.edit') ? `<button class="btn" id="editManualBtn">${ico('edit', 15)} 编辑配置</button>` : ''}
          ${canPerm('device.delete') ? `<button class="btn" id="delBtn" style="color:var(--danger)">删除设备</button>` : ''}
        </div>
      </div>
    </div>

    ${isManual ? `
      <div class="notice">
        <div class="notice-ico">${ico('info', 18)}</div>
        <div>
          <b>该设备为手动录入的资产台账</b>
          <p>没有安装采集端，因此不显示实时运行数据。若这台电脑后续接入网络并安装采集端，会自动作为新设备出现在列表中（届时可删除本条手动记录）。</p>
        </div>
      </div>
    ` : `<div class="live-grid">
      ${gaugeCard('cpu', 'CPU 使用率', d.metrics.cpu, '#2563eb', shortCpu(d.cpu.model) + ' · ' + d.cpu.cores + '核' + d.cpu.threads + '线程')}
      ${gaugeCard('mem', '内存使用率', d.metrics.memUsedPct, '#0ea5e9', gb(d.metrics.memUsed) + ' / ' + gb(d.memory.total))}
      ${gaugeCard('disk', '磁盘占用', maxDiskPct(d), '#16a34a', diskSummary(d))}
    </div>

    <div class="card chart-card">
      <div class="card-head">
        <h3>实时负载趋势 <span class="sub">/ 最近 30 分钟</span></h3>
        <div class="chart-legend">
          <span><i style="background:#2563eb"></i>CPU</span>
          <span><i style="background:#0ea5e9"></i>内存</span>
          <span><i style="background:#e2e8f0"></i>更新时间 <b id="d-ts" style="font-weight:500">—</b></span>
        </div>
      </div>
      <div class="card-body" style="padding:10px 12px 4px">
        <svg class="spark" id="cpuMemChart"></svg>
      </div>
    </div>`}

    <div class="info-grid">
      <div>
        <div class="card" style="margin-bottom:16px">
          <div class="card-head"><h3>硬件配置</h3><span class="sub">更新于 ${d.hardwareUpdatedAt ? timeAgo(d.hardwareUpdatedAt) : '—'}</span></div>
          <div class="card-body">
            ${thermalSection(d.thermal)}
            ${hwSection('处理器', [['型号', hw.cpu && hw.cpu.model], ['核心 / 线程', (hw.cpu && hw.cpu.cores) ? hw.cpu.cores + ' 核 / ' + hw.cpu.threads + ' 线程' : ''], ['主频', hw.cpu && hw.cpu.mhz ? hw.cpu.mhz + ' MHz' : ''], ['插槽', hw.cpu && hw.cpu.socket]])}
            ${memSection(hw.memory)}
            ${diskSection(hw.disks, hw.volumes)}
            ${gpuSection(hw.gpu)}
            ${hwSection('主板与 BIOS', [['主板厂商', hw.motherboard && hw.motherboard.manufacturer], ['主板型号', hw.motherboard && hw.motherboard.product], ['主板序列号', hw.motherboard && hw.motherboard.serial], ['BIOS 版本', hw.bios && hw.bios.version], ['BIOS 日期', hw.bios && hw.bios.date]])}
            ${netSection(hw.network)}
            ${hwSection('整机', [['品牌 / 型号', [hw.system && hw.system.manufacturer, hw.system && hw.system.model].filter(Boolean).join(' ')], ['整机序列号', hw.system && hw.system.serial], ['主机 UUID', hw.system && hw.system.uuid], ['MAC 地址', d.mac], ['运行时长', uptime(d.metrics.uptime)]])}
            ${monitorSection(hw.monitors)}
          </div>
        </div>
      </div>

      <div>
        <div class="card">
          <div class="card-head"><h3>资产信息</h3><span class="sub">${canPerm('device.edit') ? '手动填写，采集端不会覆盖' : '只读查看'}</span></div>
          <div class="card-body">
            <div class="form-grid${canPerm('device.edit') ? '' : ' ro'}">
              <div class="field"><label>使用人</label><input id="f-owner" value="${esc(asset.owner || d.loginName || '')}" placeholder="姓名" ${roAttr()}></div>
              <div class="field"><label>部门</label>
                <select id="f-department" ${roAttr()}>
                  <option value="">未分部门</option>
                  ${optAll().departments.map((s) => `<option value="${esc(s)}" ${(asset.department || '').trim() === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
                  ${(asset.department || '').trim() && !optAll().departments.includes((asset.department || '').trim()) ? `<option value="${esc(asset.department.trim())}" selected>${esc(asset.department.trim())}（历史值）</option>` : ''}
                </select>
              </div>
              <div class="field"><label>资产编号</label><input id="f-assetNo" value="${esc(asset.assetNo || '')}" placeholder="如 IT-2024-001" ${roAttr()}></div>
              <div class="field"><label>使用状态</label>
                <select id="f-status" ${roAttr()}>
                  ${optAll().statuses.map((s) => `<option ${asset.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
                  ${asset.status && !optAll().statuses.includes(asset.status) ? `<option selected>${esc(asset.status)}</option>` : ''}
                </select>
              </div>
              <div class="field"><label>使用位置</label>
                <select id="f-location" ${roAttr()}>
                  ${locationOptionsHtml(asset.location, '未设置位置')}
                </select>
              </div>
              <div class="field"><label>采购价（元）</label><input id="f-price" type="number" min="0" step="0.01" value="${esc(asset.price || '')}" placeholder="设备采购价" ${roAttr()}></div>
              <div class="field"><label>入账日期</label><input id="f-purchaseDate" type="date" value="${esc(asset.purchaseDate || '')}" ${roAttr()}></div>
              <div class="field"><label>联系电话</label><input id="f-phone" value="${esc(asset.phone || '')}" placeholder="选填" ${roAttr()}></div>
              <div class="field full"><label>备注</label><textarea id="f-notes" placeholder="采购日期、保修信息、异常记录…" ${roAttr()}>${esc(asset.notes || '')}</textarea></div>
            </div>
            ${canPerm('device.edit') || canPerm('device.transfer') ? `<div style="display:flex;gap:8px;margin-top:16px">
              ${canPerm('device.edit') ? `<button class="btn btn-primary" id="saveAsset">保存资产信息</button>` : ''}
              ${canPerm('device.transfer') ? `<button class="btn" id="transferBtn">${ico('swap', 15)} 转交</button>` : ''}
              ${canPerm('device.edit') && !d.manual ? `<button class="btn" id="toIdleBtn" title="清空使用人，设备退回 IT 仓库转闲置，全程留痕">${ico('box', 15)} 回库转闲置</button>` : ''}
              ${canPerm('device.edit') ? `<button class="btn" id="resetAsset">重置</button>` : ''}
            </div>` : `<p class="ro-tip">${ico('info', 14)} 当前账号无编辑权限，如需修改资产信息请联系管理员授权。</p>`}
          </div>
        </div>

        <div class="card" style="margin-top:16px">
          <div class="card-head"><h3>资产标签二维码</h3><span class="sub">手机扫码查看详情与流转</span></div>
          <div class="card-body">
            <div class="qr-wrap">
              <div class="qr-box" id="qrBox"><div class="qr-skel">二维码生成中…</div></div>
              <div class="qr-side">
                <p class="qr-tip">扫码可查看设备配置、当前使用人以及全部流转记录，无需登录。</p>
                <input class="qr-link" id="qrLink" readonly value="生成中…">
                <div class="qr-btns">
                  <button class="btn btn-sm" id="copyQrBtn">复制链接</button>
                  ${canPerm('device.qr') ? `<button class="btn btn-sm" id="resetQrBtn" title="重置后旧标签上的二维码立即失效">重置</button>` : ''}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="card" style="margin-top:16px">
          <div class="card-head"><h3>使用与流转记录</h3><span class="sub" id="ulogCount">共 0 条</span></div>
          <div class="card-body" style="padding-top:4px;padding-bottom:10px">
            <div id="usageLog">${usageList(raw.usageHistory)}</div>
          </div>
        </div>

        <div class="card" style="margin-top:16px">
          <div class="card-head">
            <h3>${ico('wrench', 16)} 维修 / 保养记录</h3>
            ${canPerm('repair.create') ? `<button class="btn btn-sm" id="mtAddBtn">${ico('plus', 13)} 登记一条</button>` : ''}
          </div>
          <div class="card-body" style="padding-top:6px;padding-bottom:10px">
            <div id="mtDevLog">${canPerm('repair.view') ? '<div class="muted">加载中…</div>' : '<div class="muted">当前账号无查看权限</div>'}</div>
          </div>
        </div>

        <div class="card" style="margin-top:16px">
          <div class="card-head"><h3>接入信息</h3></div>
          <div class="card-body" style="padding-top:6px;padding-bottom:6px">
            ${infoRow('设备 ID', `<span class="mono" style="font-size:11.5px">${esc(d.id)}</span>`)}
            ${isManual
              ? infoRow('录入方式', '手动录入（资产台账）') + infoRow('录入时间', dt(d.firstSeen))
              : infoRow('登录用户', esc(d.loginUser || '—')) +
                infoRow('域 / 工作组', esc(d.domain || '—')) +
                infoRow('系统架构', esc(d.arch || '—')) +
                infoRow('首次接入', dt(d.firstSeen)) +
                infoRow('最后上报', dt(d.lastSeen)) +
                infoRow('累计上报', d.reportCount + ' 次') +
                infoRow('采集端版本', esc(raw.agentVersion || '—'))}
          </div>
        </div>
      </div>
    </div>
  `;

  if (!isManual) drawChart();
  const editBtn = $('#editManualBtn');
  if (editBtn) editBtn.addEventListener('click', () => openManualModal(d, raw));

  /* ---------- 维修 / 保养记录（本设备） ---------- */
  const mtAdd = $('#mtAddBtn');
  if (mtAdd) mtAdd.addEventListener('click', () => { location.hash = '#/maintain?dev=' + encodeURIComponent(d.id); });
  const mtBox = $('#mtDevLog');
  if (mtBox && canPerm('repair.view')) {
    api('/api/maintenance/device/' + encodeURIComponent(d.id)).then((r) => {
      const box = $('#mtDevLog');
      if (!box) return;
      const list = r.records || [];
      box.innerHTML = list.length ? list.slice(0, 6).map((x) => `
        <div class="mt-mini">
          <span class="mt-badge ${x.type}">${x.typeName}</span>
          <div class="mt-mini-main">
            <b>${esc(x.title)}</b>
            <span>${dt(x.at)} · ${esc(x.category || '其它')}${x.cost ? ' · ¥' + x.cost : ''}${x.operator ? ' · ' + esc(x.operator) : ''}</span>
          </div>
        </div>`).join('') + (list.length > 6 ? `<div class="muted" style="font-size:12px;padding-top:6px">还有 ${list.length - 6} 条，点「登记一条」查看完整列表</div>` : '')
        : '<div class="muted" style="font-size:12.5px">暂无维修 / 保养记录</div>';
    }).catch(() => {
      const box = $('#mtDevLog');
      if (box) box.innerHTML = '<div class="muted">记录加载失败</div>';
    });
  }

  // ---------- 标签 / 二维码 / 转交 ----------
  const printBtn = $('#printLabelBtn');
  if (printBtn) printBtn.addEventListener('click', () => { location.hash = '#/print/' + encodeURIComponent(d.id); });
  const cardBtn = $('#printCardBtn');
  if (cardBtn) cardBtn.addEventListener('click', () => { location.hash = '#/cards/' + encodeURIComponent(d.id); });
  const issueBtn = $('#issueBtn');
  if (issueBtn) issueBtn.addEventListener('click', () => openNewFormModal('receive', [d.id]));
  const transferBtn = $('#transferBtn');
  if (transferBtn) transferBtn.addEventListener('click', () => openTransferModal(d));
  const toIdleBtn = $('#toIdleBtn');
  if (toIdleBtn) toIdleBtn.addEventListener('click', async () => {
    if (!confirm('确定把「' + d.hostname + '」回库转闲置吗？\n\n将清空使用人、状态改为闲置、位置记为 IT仓库，并写入流转记录。')) return;
    try {
      await api('/api/devices/' + encodeURIComponent(d.id) + '/to-idle', { method: 'POST', body: JSON.stringify({}) });
      toast('已回库转闲置，流转记录已留痕');
      await loadDevices();
      renderDevice(d.id);
    } catch (e) { toast(e.message); }
  });
  const copyBtn = $('#copyQrBtn');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    const v = $('#qrLink').value || '';
    try { await navigator.clipboard.writeText(v); toast('扫码链接已复制'); }
    catch (_) { $('#qrLink').select(); toast('已选中链接，按 Ctrl+C 复制'); }
  });
  const resetQrBtn = $('#resetQrBtn');
  if (resetQrBtn) resetQrBtn.addEventListener('click', async () => {
    if (!confirm('重置后旧标签上的二维码将立即失效，需要重新打印标签。确定重置吗？')) return;
    try {
      await api('/api/devices/' + encodeURIComponent(d.id) + '/qr/reset', { method: 'POST' });
      toast('已重置，请重新打印标签');
      loadQr(d.id);
    } catch (e) { toast(e.message); }
  });
  // 二维码接口需要 device.qr 权限：无权限时整块隐藏，避免显示"生成失败"
  if (canPerm('device.qr')) {
    loadQr(d.id);
  } else {
    const copyBtnEl = $('#copyQrBtn');
    const qcard = copyBtnEl && copyBtnEl.closest('.card');
    if (qcard) qcard.style.display = 'none';
  }

  const delBtn = $('#delBtn');
  if (delBtn) delBtn.addEventListener('click', async () => {
    if (!confirm('确定要删除设备「' + d.hostname + '」吗？该设备下次上报时会重新出现。')) return;
    try {
      await api('/api/devices/' + encodeURIComponent(d.id), { method: 'DELETE' });
      toast('设备已删除');
      location.hash = '#/devices';
    } catch (e) { toast(e.message); }
  });

  const collect = () => ({
    owner: $('#f-owner').value.trim(),
    department: $('#f-department').value.trim(),
    assetNo: $('#f-assetNo').value.trim(),
    status: $('#f-status').value,
    location: $('#f-location').value.trim(),
    phone: $('#f-phone').value.trim(),
    notes: $('#f-notes').value.trim(),
    price: $('#f-price') ? $('#f-price').value : '',
    purchaseDate: $('#f-purchaseDate') ? $('#f-purchaseDate').value : '',
  });
  const saveBtn = $('#saveAsset');
  if (saveBtn) saveBtn.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      const r = await api('/api/devices/' + encodeURIComponent(d.id), { method: 'PATCH', body: JSON.stringify(collect()) });
      state.current = r.device;
      toast('资产信息已保存');
      setTitle(r.device.hostname, (r.device.owner || '未指定使用人') + ' · ' + (r.device.ip || ''));
    } catch (err) { toast(err.message); }
    e.target.disabled = false;
  });
  const resetAssetBtn = $('#resetAsset');
  if (resetAssetBtn) resetAssetBtn.addEventListener('click', () => renderDevice(d.id));
}

function gaugeCard(kind, name, value, color, sub) {
  const p = pct(value);
  return `<div class="card gauge-card">
    <div class="gauge" id="g-${kind}">${ringSvg(p, color)}</div>
    <div class="gauge-name">${name}</div>
    <div class="gauge-sub" id="gsub-${kind}">${esc(sub)}</div>
  </div>`;
}

function ringSvg(p, color) {
  const r = 56;
  const c = 2 * Math.PI * r;
  const off = c * (1 - pct(p) / 100);
  return `<svg viewBox="0 0 132 132" width="100%" height="100%">
    <circle cx="66" cy="66" r="${r}" fill="none" stroke="#eef2f8" stroke-width="11"></circle>
    <circle cx="66" cy="66" r="${r}" fill="none" stroke="${color}" stroke-width="11" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${off}" style="transition:stroke-dashoffset .6s cubic-bezier(.2,.8,.2,1)"></circle>
  </svg>
  <div class="gauge-center"><b>${Math.round(pct(p))}<i>%</i></b><span>${gaugeLabel(p)}</span></div>`;
}

function gaugeLabel(p) {
  if (p >= 90) return '极高';
  if (p >= 70) return '偏高';
  if (p >= 40) return '正常';
  if (p > 0) return '空闲';
  return '—';
}

function maxDiskPct(d) {
  const disks = (d.metrics && d.metrics.disks) || [];
  if (!disks.length) return 0;
  return Math.max(...disks.map((x) => Number(x.usedPct) || 0));
}
function diskSummary(d) {
  const disks = (d.metrics && d.metrics.disks) || [];
  if (!disks.length) return '—';
  return disks.slice(0, 3).map((x) => `${x.drive} ${Math.round(x.usedPct)}%`).join(' · ');
}

function applyLive(d) {
  const setRing = (kind, val, sub) => {
    const box = $('#g-' + kind);
    if (box) {
      const color = kind === 'cpu' ? '#2563eb' : kind === 'mem' ? '#0ea5e9' : '#16a34a';
      box.innerHTML = ringSvg(val, color);
    }
    const s = $('#gsub-' + kind);
    if (s && sub) s.textContent = sub;
  };
  setRing('cpu', d.metrics.cpu, shortCpu(d.cpu.model) + ' · ' + d.cpu.cores + '核' + d.cpu.threads + '线程');
  setRing('mem', d.metrics.memUsedPct, gb(d.metrics.memUsed) + ' / ' + gb(d.memory.total));
  setRing('disk', maxDiskPct(d), diskSummary(d));

  const st = $('#d-status');
  if (st) {
    st.className = 'badge ' + (d.online ? 'on' : 'off');
    st.innerHTML = `<i class="dot ${d.online ? 'on' : 'off'}"></i>${d.online ? '在线' : '离线'}`;
  }
  const seen = $('#d-seen');
  if (seen) seen.textContent = '最后上报 ' + timeAgo(d.lastSeen);

  state.history.push({ t: Date.now(), cpu: d.metrics.cpu, mem: d.metrics.memUsedPct });
  if (state.history.length > 120) state.history.splice(0, state.history.length - 120);
  const now = Date.now();
  if (now - state.lastChartDraw > 2000) { state.lastChartDraw = now; drawChart(); }
}

/* 实时曲线 */
function drawChart() {
  const svg = $('#cpuMemChart');
  if (!svg) return;
  const w = Math.max(320, svg.clientWidth || 720);
  const h = 190;
  const padL = 34, padR = 12, padT = 12, padB = 22;
  const iw = w - padL - padR;
  const ih = h - padT - padB;
  const hist = state.history;
  const ts = $('#d-ts');

  if (!hist.length) {
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.innerHTML = `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" fill="#94a3b8" font-size="12">暂无实时数据</text>`;
    return;
  }
  const newest = hist[hist.length - 1].t;
  if (ts) ts.textContent = new Date(newest).toLocaleTimeString('zh-CN', { hour12: false });

  const x = (i) => padL + (hist.length === 1 ? iw : (i / (hist.length - 1)) * iw);
  const y = (v) => padT + ih - (pct(v) / 100) * ih;

  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const v = i * 25;
    const yy = y(v);
    grid += `<line x1="${padL}" y1="${yy}" x2="${w - padR}" y2="${yy}" stroke="#eef2f8" stroke-width="1"></line>
      <text x="${padL - 8}" y="${yy + 3.5}" text-anchor="end" fill="#a8b4c4" font-size="10">${v}</text>`;
  }

  const line = (key, color, fill) => {
    const pts = hist.map((p, i) => `${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');
    const area = `${padL},${y(0)} ${pts} ${x(hist.length - 1).toFixed(1)},${y(0)}`;
    return `${fill ? `<polygon points="${area}" fill="${color}" opacity=".07"></polygon>` : ''}
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></polyline>`;
  };

  const last = hist[hist.length - 1];
  const dot = (v, color) => `<circle cx="${x(hist.length - 1)}" cy="${y(v)}" r="3.2" fill="#fff" stroke="${color}" stroke-width="2"></circle>`;

  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.innerHTML = `${grid}
    ${line('cpu', '#2563eb', true)}
    ${line('mem', '#0ea5e9', false)}
    ${dot(last.cpu, '#2563eb')}
    ${dot(last.mem, '#0ea5e9')}
    <text x="${padL}" y="${h - 5}" fill="#a8b4c4" font-size="10">30 分钟前</text>
    <text x="${w - padR}" y="${h - 5}" text-anchor="end" fill="#a8b4c4" font-size="10">现在</text>`;
}

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (state.route.name === 'device') drawChart(); }, 200);
});

/* 硬件区块渲染 */
function hwSection(title, rows) {
  const valid = rows.filter((r) => r[1] !== undefined && r[1] !== null && String(r[1]).trim() !== '');
  if (!valid.length) return '';
  return `<div style="margin-bottom:18px">
    <div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:4px">${title}</div>
    ${valid.map(([k, v]) => `<div class="spec-row"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`).join('')}
  </div>`;
}

/* 温度阈值（来自设置页） */
function thermalCfgOf() {
  const s = (state.settings && state.settings.thermal) || {};
  return {
    enabled: s.enabled !== false,
    cpu: Number(s.cpu) || 85,
    gpu: Number(s.gpu) || 85,
    mem: Number(s.mem) || 80,
    disk: Number(s.disk) || 60,
    board: Number(s.board) || 75,
  };
}

/* 0 正常 / 1 偏高 / 2 超限 / 3 严重；-1 表示该机型无此传感器 */
function tempLevel(v, limit) {
  const n = Number(v) || 0;
  if (n <= 0) return -1;
  if (!limit) return 0;
  if (n >= limit + 10) return 3;
  if (n >= limit) return 2;
  if (n >= limit - 5) return 1;
  return 0;
}

const TEMP_COLOR = ['#16a34a', '#f59e0b', '#dc2626', '#991b1b'];

function tempCardHtml(label, value, limit) {
  const lv = tempLevel(value, limit);
  if (lv < 0) {
    return `<div class="temp-card no-data"><span class="tc-l">${label}</span>
      <b class="tc-v">—</b><span class="tc-s">无传感器</span></div>`;
  }
  const color = TEMP_COLOR[lv] || '#334155';
  return `<div class="temp-card lv${lv}" style="--tc:${color}">
    <span class="tc-l">${label}</span>
    <b class="tc-v">${Math.round(Number(value) * 10) / 10}<i>℃</i></b>
    <span class="tc-s">${lv >= 2 ? '⚠ 超过阈值 ' + limit + '℃' : '阈值 ' + limit + '℃'}</span>
  </div>`;
}

/* 详情页温度区块：CPU / 显卡 / 内存 / 硬盘 / 主板 + 逐块硬盘明细 + 风扇 */
function thermalSection(t) {
  if (!t) return '';
  const cfg = thermalCfgOf();
  const cards = [
    tempCardHtml('CPU', t.cpu, cfg.cpu),
    tempCardHtml('显卡 GPU', t.gpu, cfg.gpu),
    tempCardHtml('内存 RAM', t.mem, cfg.mem),
    tempCardHtml('硬盘 Disk', t.disk, cfg.disk),
    tempCardHtml('主板 Board', t.board, cfg.board),
  ].join('');

  const disks = (t.disks || []).filter((x) => Number(x.temp) > 0);
  const diskLine = disks.length
    ? disks.map((x) => {
      const lv = tempLevel(x.temp, cfg.disk);
      return `<span class="temp-chip" style="color:${TEMP_COLOR[lv] || '#334155'}">${esc(x.name || '硬盘')} ${Math.round(x.temp)}℃</span>`;
    }).join('')
    : '';

  const fans = (t.fans || []).filter((f) => f && (Number(f.rpm) > 0 || Number(f.pct) > 0));
  const fanLine = fans.length
    ? fans.slice(0, 6).map((f) => `<span class="temp-chip">${esc(f.name || '风扇')} ${f.pct ? f.pct + '%' : Math.round(f.rpm) + ' RPM'}</span>`).join('')
    : '';

  const allZero = !Number(t.cpu) && !Number(t.gpu) && !Number(t.mem) && !Number(t.disk) && !Number(t.board);
  const badge = t.level >= 2
    ? `<span class="badge danger">${esc(t.levelText || '温度超限')} · 最高 ${Math.round((t.hottest || 0) * 10) / 10}℃</span>`
    : (allZero ? '<span class="badge off">未采集到温度</span>' : '<span class="badge on">温度正常</span>');

  return `<div class="temp-block">
    <div class="temp-head">
      <span class="temp-title">温度</span>
      <span class="temp-time">${t.at ? '采集于 ' + timeAgo(t.at) : '尚无温度数据'}</span>
      ${badge}
    </div>
    <div class="temp-grid">${cards}</div>
    ${disks.length > 1 || (disks.length === 1) ? `<div class="temp-line"><span class="tl-k">硬盘逐块</span>${diskLine}</div>` : ''}
    ${fanLine ? `<div class="temp-line"><span class="tl-k">风扇</span>${fanLine}</div>` : ''}
    ${t.note && allZero ? `<div class="temp-note">${ico('info', 13)} ${esc(t.note)}</div>` : ''}
    ${t.mem <= 0 && !allZero ? `<div class="temp-note">${ico('info', 13)} 内存温度需要主板支持 DIMM 温感（服务器/高端主板），普通办公机通常读不到</div>` : ''}
  </div>`;
}

function memSection(mem) {
  if (!mem) return '';
  const slots = mem.slots || [];
  if (!mem.total && !slots.length) return '';
  const head = `<div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:6px">内存</div>`;
  const summary = `<div class="spec-row"><span class="k">总容量</span><span class="v">${gb(mem.total)}${slots.length ? ' · 共 ' + slots.length + ' 条' : ''}</span></div>
    ${mem.type ? `<div class="spec-row"><span class="k">类型 / 频率</span><span class="v">${esc(mem.type)}${mem.speed ? ' / ' + mem.speed + ' MHz' : ''}</span></div>` : ''}`;
  if (!slots.length) return `<div style="margin-bottom:18px">${head}${summary}</div>`;
  return `<div style="margin-bottom:18px">${head}${summary}
    ${slots.map((s, i) => `<div class="spec-item"><div class="idx">${i + 1}</div><div class="body">
      <b>${gb(s.size)} ${esc(s.type || '')} ${s.speed ? s.speed + 'MHz' : ''}</b>
      <span>${esc([s.manufacturer, s.partNumber, s.serial ? 'SN ' + s.serial : '', slots.length > 1 && s.slot ? '插槽 ' + s.slot : ''].filter(Boolean).join(' · ') || '插槽 ' + (i + 1))}</span>
    </div></div>`).join('')}
  </div>`;
}

function diskSection(disks, vols) {
  if ((!disks || !disks.length) && (!vols || !vols.length)) return '';
  return `<div style="margin-bottom:18px">
    <div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:6px">存储</div>
    ${(disks || []).map((d, i) => {
      const hc = d.health === '健康' || d.smart === 'Healthy' ? '#15803d'
        : (d.health === '警告' || d.smart === 'Warning') ? '#a16207'
        : (d.health === '异常' || d.smart === 'Unhealthy') ? '#be123c' : '';
      const extra = [d.media || d.type, d.interface, d.serial ? 'SN ' + d.serial : '',
        d.health ? 'SMART ' + d.health : '', d.temp ? d.temp + '℃' : '',
        d.powerOnHours ? '通电 ' + Math.round(d.powerOnHours / 24 / 365 * 10) / 10 + ' 年' : '']
        .filter(Boolean).join(' · ');
      return `<div class="spec-item"><div class="idx">${i + 1}</div><div class="body">
      <b>${esc(d.model || '磁盘')} ${d.size ? '· ' + tb(d.size) : ''}${hc ? ` <span style="color:${hc};font-size:11.5px;font-weight:600">● ${esc(d.health || '')}</span>` : ''}</b>
      <span>${esc(extra)}</span>
    </div></div>`;
    }).join('')}
    ${(vols || []).map((v) => {
      const p = v.total ? Math.round(((v.total - v.free) / v.total) * 100) : 0;
      return `<div class="spec-row"><span class="k">分区 ${esc(v.drive)}</span>
        <span class="v">${tb(v.total - v.free)} / ${tb(v.total)} 已用（${p}%）${v.label ? ' · ' + esc(v.label) : ''}</span></div>`;
    }).join('')}
  </div>`;
}

function gpuSection(gpus) {
  if (!gpus || !gpus.length) return '';
  return `<div style="margin-bottom:18px">
    <div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:6px">显卡</div>
    ${gpus.map((g, i) => `<div class="spec-item"><div class="idx">${i + 1}</div><div class="body">
      <b>${esc(g.name || '显卡')}</b>
      <span>${esc([g.vram ? '显存 ' + gb(g.vram) : '', g.driver ? '驱动 ' + g.driver : '', g.resolution].filter(Boolean).join(' · '))}</span>
    </div></div>`).join('')}
  </div>`;
}

function netSection(nets) {
  if (!nets || !nets.length) return '';
  return `<div style="margin-bottom:18px">
    <div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:6px">网络</div>
    ${nets.slice(0, 4).map((n, i) => `<div class="spec-item"><div class="idx">${i + 1}</div><div class="body">
      <b>${esc(n.name || '网卡')}</b>
      <span>${esc([n.ip ? 'IP ' + n.ip : '', n.mac ? 'MAC ' + n.mac : '',
        n.speedMbps ? (n.speedMbps >= 1000 ? (n.speedMbps / 1000) + ' Gbps' : n.speedMbps + ' Mbps') : '',
        n.link === false ? '未连接' : (n.speedMbps ? '已连接' : '')].filter(Boolean).join(' · '))}</span>
    </div></div>`).join('')}
  </div>`;
}

function monitorSection(monitors) {
  if (!monitors || !monitors.length) return '';
  return `<div style="margin-bottom:2px">
    <div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:6px">显示器</div>
    ${monitors.map((m, i) => `<div class="spec-item"><div class="idx">${i + 1}</div><div class="body">
      <b>${esc([m.manufacturer, m.name].filter(Boolean).join(' ') || '显示器')}</b>
      <span>${esc([m.year, m.serial ? 'SN ' + m.serial : ''].filter(Boolean).join(' · '))}</span>
    </div></div>`).join('')}
  </div>`;
}

function infoRow(k, v) {
  return `<div class="setting-row"><div class="k">${esc(k)}</div><div class="v">${v}</div></div>`;
}

/* ------------------------- 设置 ------------------------- */
/* 没有「系统设置」权限的账号：从侧栏底部用户卡片进入个人账号弹层（改密码 / 签名档） */
function openMyAccountModal() {
  const u = state.user || {};
  openSheet({
    title: '我的账号',
    sub: '个人资料与登录安全',
    maxWidth: '460px',
    body: `
      <div style="padding-top:2px">
        ${infoRow('姓名', esc(u.name || '—'))}
        ${infoRow('账号', `<span class="mono">${esc(u.username || '—')}</span>`)}
        ${infoRow('角色', esc(u.roleName || '—'))}
        ${infoRow('部门', esc(u.department || '—'))}
        ${infoRow('我的权限', `<b>${(u.perms || []).length}</b> 项`)}
      </div>
      <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
        <button class="btn btn-primary" id="myPwd2">修改密码</button>
        <button class="btn" id="mySign2">设置签名档</button>
      </div>`,
    onMount(wrap) {
      const p = wrap.querySelector('#myPwd2');
      if (p) p.addEventListener('click', () => { closeSheet(); openChangePwdModal(); });
      const s = wrap.querySelector('#mySign2');
      if (s) s.addEventListener('click', () => { closeSheet(); openMySignatureModal(); });
    },
  });
}

/* ---- 分类 / 状态 / 部门自定义选项 ---- */
function optGroupHtml(kind, label, builtin, custom) {
  return `<div class="opt-group">
    <div class="opt-label">${esc(label)}</div>
    <div class="opt-tags">
      ${builtin.map((v) => `<span class="opt-tag fixed">${esc(v)}</span>`).join('')}
      ${(custom || []).map((v) => `<span class="opt-tag">${esc(v)}<i data-opt-del="${kind}" data-opt-val="${esc(v)}" title="删除">✕</i></span>`).join('')}
      ${(!(custom || []).length) ? '<span class="muted" style="font-size:12px">暂无自定义项</span>' : ''}
    </div>
    <div class="opt-add">
      <input data-opt-input="${kind}" placeholder="新增${esc(label)}，最多 20 字" maxlength="20">
      <button class="btn btn-sm" data-opt-add="${kind}">添加</button>
    </div>
  </div>`;
}
/* 部门卡片里的可删除项 = 管理员自定义 + 设备资料里聚合出来的部门 */
function optDepartments(O) {
  const custom = (O.custom || {}).departments || [];
  return Array.from(new Set((O.departments || []).concat(custom)));
}
/* 位置卡片：管理员自定义 + 设备资料里聚合出来的位置 */
function optLocations(O) {
  const custom = (O.custom || {}).locations || [];
  return Array.from(new Set((O.locations || []).concat(custom)));
}
async function optManage(kind, action, value) {
  const inp = document.querySelector(`[data-opt-input="${kind}"]`);
  const v = value !== undefined ? value : (inp && inp.value.trim());
  if (!v) { toast('请先输入内容'); return; }
  try {
    const r = await api('/api/options', { method: 'POST', body: JSON.stringify({ kind, value: v, action }) });
    state.settings.options = r.options;
    toast(action === 'remove' ? '已删除「' + v + '」' : '已添加「' + v + '」');
    renderSettings();
  } catch (e) { toast(e.message); }
}

/* ---------------------- 使用位置管理 ---------------------- */
/* ---------------------- 维修 / 保养记录 ---------------------- */
const MT = {
  type: 'all', q: '', open: false, devSel: '', clock: null,
  // 与 server/maintenance.js 的 CATEGORIES 保持一致：首屏就能选类别，服务端返回后再覆盖
  cats: {
    repair: ['硬件故障', '系统/软件', '网络问题', '外设故障', '其他'],
    maintain: ['清洁除尘', '系统优化', '更换耗材', '硬件检测', '其他'],
  },
};

function mtTypeName(t) { return t === 'maintain' ? '保养' : '维修'; }
function mtMoney(n) { const v = Number(n) || 0; return v ? '¥' + (Math.round(v * 100) / 100).toLocaleString('zh-CN') : ''; }

/* 设备搜索用的索引文本：计算机名 / 使用人姓名 / 部门 / 位置 / IP 都能搜 */
function mtDevText(d) {
  const a = d.asset || {};
  return [d.hostname, a.owner, d.loginName, d.loginUser, a.department, a.location, a.assetNo, d.ip, d.mac, d.group]
    .filter(Boolean).join(' ').toLowerCase();
}
function mtDevLabel(d) {
  const a = d.asset || {};
  return [d.hostname, a.owner || d.loginName || d.loginUser, a.location].filter(Boolean).join(' · ');
}
/* 命中片段高亮（先转义再插 mark，避免 XSS） */
function mtHl(text, q) {
  const t = String(text || '');
  if (!q || !t) return esc(t);
  const i = t.toLowerCase().indexOf(q);
  if (i < 0) return esc(t);
  return esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
}

async function renderMaintainView() {
  setTitle('维修 / 保养');
  const m = String(location.hash).match(/[?&]dev=([^&]+)/);
  MT.devSel = m ? decodeURIComponent(m[1]) : '';
  MT.open = !!MT.devSel;
  if (MT.clock) { clearInterval(MT.clock); MT.clock = null; }
  const canCreate = canPerm('repair.create');
  const canManage = canPerm('repair.manage');

  $('#view').innerHTML = `
    <div class="card mt-hero">
      <div class="mt-hero-main">
        <h2>${ico('wrench', 20)} 维修 / 保养记录</h2>
        <p>手机端即可登记 · 日期自动记录为提交时刻，无需手动填写</p>
      </div>
      ${canCreate ? `<button class="btn btn-primary mt-new" id="mtNewBtn">${ico('plus', 15)} 登记维修 / 保养</button>` : ''}
    </div>

    <div class="kpis mt-kpis" id="mtKpis">
      <div class="kpi red"><div class="kpi-top"><span class="kpi-ico">${ico('wrench', 18)}</span><span class="kpi-name">本月维修</span></div><div class="kpi-value" id="mtkRepair">—</div><div class="kpi-foot">次</div></div>
      <div class="kpi green"><div class="kpi-top"><span class="kpi-ico">${ico('check', 18)}</span><span class="kpi-name">本月保养</span></div><div class="kpi-value" id="mtkMaintain">—</div><div class="kpi-foot">次</div></div>
      <div class="kpi amber"><div class="kpi-top"><span class="kpi-ico">${ico('coin', 18)}</span><span class="kpi-name">本月费用</span></div><div class="kpi-value" id="mtkCost">—</div><div class="kpi-foot">维修 / 更换配件合计</div></div>
      <div class="kpi blue"><div class="kpi-top"><span class="kpi-ico">${ico('log', 18)}</span><span class="kpi-name">累计记录</span></div><div class="kpi-value" id="mtkTotal">—</div><div class="kpi-foot" id="mtkDevices">涉及 0 台设备</div></div>
    </div>

    <div class="card mt-form-card${MT.open ? '' : ' hidden'}" id="mtFormCard">
      <div class="card-head"><h3>${ico('edit', 16)} 登记记录</h3><span class="sub">带 * 为必填 · 时间由服务器自动记录</span></div>
      <div class="card-body">
        <form id="mtForm" class="mt-form">
          <div class="field full"><label>选择电脑 *</label>
            <div class="mt-combo" id="mtCombo">
              <div class="mt-combo-box">
                ${ico('search', 15)}
                <input id="mtDevInput" class="mt-dev-input" autocomplete="off" spellcheck="false"
                  placeholder="输入姓名或计算机名搜索，如 张伟 / MT-TEST-PC">
                <button type="button" class="mt-combo-clear hidden" id="mtDevClear" title="清除">×</button>
              </div>
              <input type="hidden" id="mtDevice">
              <div class="mt-combo-list hidden" id="mtDevList"></div>
            </div>
          </div>
          <div class="field full"><label>类型 *</label>
            <div class="mt-types" id="mtTypes">
              <button type="button" class="mt-type on" data-t="repair">${ico('wrench', 14)} 维修</button>
              <button type="button" class="mt-type" data-t="maintain">${ico('check', 14)} 保养</button>
            </div>
          </div>
          <div class="field"><label>类别</label><select id="mtCat" class="mt-sel"></select></div>
          <div class="field"><label>费用（元）</label><input id="mtCost" type="number" min="0" step="0.01" placeholder="0"></div>
          <div class="field full"><label id="mtTitleLabel">故障现象 *</label><input id="mtTitle" maxlength="120" placeholder="如：开机蓝屏 / 风扇异响 / 无法联网"></div>
          <div class="field full"><label>详细说明</label><textarea id="mtDetail" rows="2" maxlength="1000" placeholder="故障经过、检测过程、更换的配件…"></textarea></div>
          <div class="field full"><label>处理结果</label><input id="mtResult" maxlength="500" placeholder="如：更换硬盘后恢复正常 / 已清理灰尘，温度下降 8℃"></div>
          <div class="field"><label>维修单位 / 经办</label><input id="mtVendor" maxlength="80" placeholder="选填"></div>
          <div class="field"><label>登记人</label><input id="mtOperator" maxlength="40" value="${esc((state.user && (state.user.name || state.user.username)) || '')}"></div>
          <div class="field full"><label>登记时间</label>
            <div class="mt-time">${ico('clock2', 14)} <b id="mtNow">—</b><span>提交时自动记录，不可修改</span></div>
          </div>
          <div class="field full mt-form-actions">
            <button type="submit" class="btn btn-primary" id="mtSave">${ico('check', 15)} 保存记录</button>
            <button type="button" class="btn" id="mtCancel">取消</button>
          </div>
        </form>
      </div>
    </div>

    <div class="card mt-list-card">
      <div class="card-head"><h3>${ico('log', 16)} 记录列表</h3><span class="sub" id="mtCount"></span></div>
      <div class="mt-toolbar">
        <div class="mt-chips" id="mtChips">
          <button class="mt-chip on" data-f="all">全部</button>
          <button class="mt-chip" data-f="repair">维修</button>
          <button class="mt-chip" data-f="maintain">保养</button>
        </div>
        <input id="mtSearch" class="mt-search" placeholder="搜索设备 / 故障 / 经办人">
      </div>
      <div id="mtList" class="mt-list"><div class="muted" style="padding:16px">加载中…</div></div>
    </div>
  `;

  /* 表单显示 / 隐藏 */
  const formCard = $('#mtFormCard');
  // 没有登记权限就不展示表单，避免填完提交才被服务端拒绝
  if (!canCreate) formCard.classList.add('hidden');
  const toggleForm = (show) => {
    MT.open = show;
    formCard.classList.toggle('hidden', !show);
    if (show) {
      formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => { const el = $('#mtTitle'); if (el) el.focus(); }, 250);
    }
  };
  const newBtn = $('#mtNewBtn');
  if (newBtn) newBtn.addEventListener('click', () => toggleForm(true));
  const cancelBtn = $('#mtCancel');
  if (cancelBtn) cancelBtn.addEventListener('click', () => toggleForm(false));

  /* 实时时钟（展示用，真正入库时间由服务器决定） */
  const tick = () => {
    const el = $('#mtNow');
    if (!el) { clearInterval(MT.clock); MT.clock = null; return; }
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    el.textContent = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };
  tick();
  MT.clock = setInterval(tick, 1000);

  /* 类型切换：同步类别下拉与标题占位 */
  let curType = 'repair';
  const fillCats = (type) => {
    const cats = (MT.cats && MT.cats[type]) || [];
    const sel = $('#mtCat');
    if (sel) sel.innerHTML = cats.map((c) => `<option>${esc(c)}</option>`).join('');
    const lb = $('#mtTitleLabel');
    const ti = $('#mtTitle');
    if (lb) lb.textContent = type === 'repair' ? '故障现象 *' : '保养内容 *';
    if (ti) ti.placeholder = type === 'repair' ? '如：开机蓝屏 / 风扇异响 / 无法联网' : '如：季度除尘保养 / 更换导热硅脂';
  };
  $$('#mtTypes .mt-type').forEach((b) => b.addEventListener('click', () => {
    curType = b.dataset.t;
    $$('#mtTypes .mt-type').forEach((x) => x.classList.toggle('on', x === b));
    fillCats(curType);
  }));
  fillCats(curType);

  /* ---------- 选择电脑：可直接输入姓名 / 计算机名搜索的组合框 ---------- */
  const combo = $('#mtCombo');
  const devInput = $('#mtDevInput');
  const devHidden = $('#mtDevice');
  const devList = $('#mtDevList');
  const devClear = $('#mtDevClear');
  let devRows = [];
  let devIdx = -1;

  const devAll = () => (state.devices || []).slice()
    .sort((a, b) => String(a.hostname).localeCompare(String(b.hostname), 'zh-CN'));

  function devClose() {
    if (!devList) return;
    devList.classList.add('hidden');
    if (combo) combo.classList.remove('open');
  }

  function devMark(i) {
    const rows = devList.querySelectorAll('.mt-opt');
    rows.forEach((el, n) => el.classList.toggle('on', n === i));
    const cur = rows[i];
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  }

  function devRender(q) {
    if (!devList) return;
    const kw = String(q || '').trim().toLowerCase();
    devRows = devAll().filter((d) => !kw || mtDevText(d).includes(kw));
    devIdx = devRows.length ? 0 : -1;
    if (!devRows.length) {
      devList.innerHTML = '<div class="mt-combo-empty">没有匹配的电脑<br><span>试试输入使用人姓名、计算机名或部门</span></div>';
    } else {
      devList.innerHTML = devRows.slice(0, 80).map((d, i) => {
        const a = d.asset || {};
        const owner = a.owner || d.loginName || d.loginUser;
        const meta = [a.department, a.location].filter(Boolean).join(' · ');
        return `<button type="button" class="mt-opt${i === 0 ? ' on' : ''}" data-i="${i}" data-id="${esc(d.id)}">
          <span class="mt-opt-main"><b>${mtHl(d.hostname, kw)}</b>${owner ? `<em>${mtHl(owner, kw)}</em>` : ''}</span>
          <span class="mt-opt-meta">${meta ? esc(meta) : esc(d.ip || '')}</span>
        </button>`;
      }).join('') + (devRows.length > 80
        ? `<div class="mt-combo-more">还有 ${devRows.length - 80} 台，继续输入可缩小范围</div>` : '');
    }
    devList.classList.remove('hidden');
    if (combo) combo.classList.add('open');
  }

  function devPick(id) {
    const d = devAll().find((x) => x.id === id);
    if (!d) return;
    devHidden.value = d.id;
    devInput.value = mtDevLabel(d);
    devClear.classList.remove('hidden');
    devClose();
  }

  function devReset() {
    devHidden.value = '';
    devInput.value = '';
    devClear.classList.add('hidden');
    devClose();
  }

  /* 带 ?dev= 进入时预选 */
  if (MT.devSel) devPick(MT.devSel);

  devInput.addEventListener('focus', () => {
    devInput.select();
    devRender('');
  });
  devInput.addEventListener('input', () => {
    devHidden.value = '';                 // 重新输入即视为重新选择
    devClear.classList.toggle('hidden', !devInput.value);
    devRender(devInput.value);
  });
  devInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (devList.classList.contains('hidden')) { devRender(devInput.value); return; }
      if (devRows.length) { devIdx = Math.min(devRows.length - 1, devIdx + 1); devMark(devIdx); }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (devRows.length) { devIdx = Math.max(0, devIdx - 1); devMark(devIdx); }
    } else if (e.key === 'Enter') {
      if (!devList.classList.contains('hidden') && devIdx >= 0 && devRows[devIdx]) {
        e.preventDefault();
        devPick(devRows[devIdx].id);
      }
    } else if (e.key === 'Escape') {
      devClose();
      devInput.blur();
    }
  });
  devInput.addEventListener('blur', () => {
    setTimeout(() => {
      // 已重新聚焦（例如点了清除按钮后立刻再输入），不清理，避免把刚输入的内容抹掉
      if (document.activeElement === devInput || combo.contains(document.activeElement)) return;
      devClose();
      if (!devHidden.value && devInput.value.trim()) devInput.value = '';  // 未选中则清空，避免误以为已选
    }, 160);
  });
  devList.addEventListener('mousedown', (e) => {
    const btn = e.target.closest('.mt-opt');
    if (!btn) return;
    e.preventDefault();
    devPick(btn.dataset.id);
    devInput.blur();
  });
  devClear.addEventListener('mousedown', (e) => e.preventDefault());   // 不抢焦点，避免触发 blur 清理
  devClear.addEventListener('click', () => { devReset(); devInput.focus(); });
  devList.addEventListener('mouseover', (e) => {
    const btn = e.target.closest('.mt-opt');
    if (!btn) return;
    devIdx = Number(btn.dataset.i);
    devMark(devIdx);
  });

  /* 提交 */
  const form = $('#mtForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#mtSave');
    const payload = {
      deviceId: $('#mtDevice').value,
      type: curType,
      category: $('#mtCat').value,
      title: $('#mtTitle').value.trim(),
      detail: $('#mtDetail').value.trim(),
      result: $('#mtResult').value.trim(),
      cost: Number($('#mtCost').value) || 0,
      vendor: $('#mtVendor').value.trim(),
      operator: $('#mtOperator').value.trim(),
    };
    if (!payload.deviceId) {
      toast(devInput.value.trim() ? '请从搜索列表中选择一台电脑' : '请先选择电脑');
      devInput.focus();
      return;
    }
    if (!payload.title) { toast(curType === 'repair' ? '请填写故障现象' : '请填写保养内容'); return; }
    btn.disabled = true;
    btn.textContent = '保存中…';
    try {
      const r = await api('/api/maintenance', { method: 'POST', body: JSON.stringify(payload) });
      toast('已登记（' + (r.record ? dt(r.record.at) : '') + '）');
      form.reset();
      $('#mtOperator').value = (state.user && (state.user.name || state.user.username)) || '';
      fillCats(curType);
      devPick(payload.deviceId);            // 保留刚登记的电脑，连续登记同一台更方便
      await mtLoadList();
    } catch (err) {
      toast(err.message);
    }
    btn.disabled = false;
    btn.innerHTML = ico('check', 15) + ' 保存记录';
  });

  /* 列表筛选 */
  $$('#mtChips .mt-chip').forEach((b) => b.addEventListener('click', () => {
    MT.type = b.dataset.f;
    $$('#mtChips .mt-chip').forEach((x) => x.classList.toggle('on', x === b));
    mtLoadList();
  }));
  const ms = $('#mtSearch');
  let st = null;
  ms.addEventListener('input', () => {
    if (st) clearTimeout(st);
    st = setTimeout(() => { MT.q = ms.value.trim(); mtLoadList(); }, 220);
  });

  MT.canManage = canManage;
  await mtLoadList();
}

async function mtLoadList() {
  const box = $('#mtList');
  if (!box) return;
  const qs = new URLSearchParams();
  if (MT.type && MT.type !== 'all') qs.set('type', MT.type);
  if (MT.q) qs.set('q', MT.q);
  try {
    const r = await api('/api/maintenance?' + qs.toString());
    if (!$('#mtList')) return;
    const st = r.stats || {};
    MT.cats = r.categories || MT.cats;
    const set = (id, v) => { const el = $('#' + id); if (el) el.textContent = v; };
    set('mtkRepair', st.monthRepair != null ? st.monthRepair : 0);
    set('mtkMaintain', st.monthMaintain != null ? st.monthMaintain : 0);
    set('mtkCost', st.monthCost ? mtMoney(st.monthCost) : '0');
    set('mtkTotal', st.total || 0);
    const dv = $('#mtkDevices');
    if (dv) dv.textContent = '涉及 ' + (st.devices || 0) + ' 台设备';
    const cnt = $('#mtCount');
    if (cnt) cnt.textContent = (r.records || []).length + ' 条记录';

    const list = r.records || [];
    if (!list.length) {
      box.innerHTML = `<div class="empty" style="margin:36px auto"><h4>暂无记录</h4><p>${MT.q || MT.type !== 'all' ? '换个筛选条件试试' : '点击「登记维修 / 保养」开始记录'}</p></div>`;
      return;
    }
    box.innerHTML = list.map((x) => `
      <div class="mt-row">
        <span class="mt-badge ${x.type}">${esc(x.typeName)}</span>
        <div class="mt-main">
          <div class="mt-line1">
            <b class="mt-host">${esc(x.hostname)}</b>
            <span class="mt-cat">${esc(x.category || '其它')}</span>
            ${x.cost ? `<span class="mt-cost">${mtMoney(x.cost)}</span>` : ''}
          </div>
          <div class="mt-title">${esc(x.title)}</div>
          ${x.detail ? `<div class="mt-detail">${esc(x.detail)}</div>` : ''}
          ${x.result ? `<div class="mt-result">${ico('check', 12)} ${esc(x.result)}</div>` : ''}
          <div class="mt-meta">
            <span>${dt(x.at)}</span>
            ${x.operator ? '<span>登记 ' + esc(x.operator) + '</span>' : ''}
            ${x.vendor ? '<span>' + esc(x.vendor) + '</span>' : ''}
          </div>
        </div>
        ${MT.canManage ? `<button class="rbtn danger mt-del" data-del="${esc(x.id)}" title="删除记录">删除</button>` : ''}
      </div>`).join('');

    $$('#mtList [data-del]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.del;
      if (!confirm('确定删除这条维修 / 保养记录吗？删除后不可恢复。')) return;
      try {
        await api('/api/maintenance/' + encodeURIComponent(id), { method: 'DELETE' });
        toast('已删除');
        mtLoadList();
      } catch (e) { toast(e.message); }
    }));
  } catch (e) {
    box.innerHTML = `<div class="empty" style="margin:36px auto"><h4>加载失败</h4><p>${esc(e.message)}</p></div>`;
  }
}

function renderLocationsView() {
  setTitle('使用位置');
  const O = (state.settings && state.settings.options) || {};
  const custom = (O.custom || {}).locations || [];
  const locs = (O.locations || []).slice();
  const devices = state.devices || [];
  const byLoc = new Map();
  devices.forEach((d) => {
    const l = String((d.asset && d.asset.location) || '').trim();
    if (!byLoc.has(l)) byLoc.set(l, []);
    byLoc.get(l).push(d);
  });
  const unassigned = byLoc.get('') || [];
  const rows = locs.map((name) => ({ name, list: byLoc.get(name) || [], removable: custom.includes(name) }))
    .sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name, 'zh-CN'));
  const assignedN = devices.length - unassigned.length;
  const pct = devices.length ? Math.round(assignedN * 100 / devices.length) : 0;

  $('#view').innerHTML = `
    <div class="kpis loc-kpis">
      <div class="kpi blue">
        <div class="kpi-top"><span class="kpi-ico">${ico('tag', 18)}</span><span class="kpi-name">位置数量</span></div>
        <div class="kpi-value">${locs.length}</div>
        <div class="kpi-foot">可在采集端登记时下拉选择</div>
      </div>
      <div class="kpi green">
        <div class="kpi-top"><span class="kpi-ico">${ico('monitor', 18)}</span><span class="kpi-name">已标注位置</span></div>
        <div class="kpi-value">${assignedN}</div>
        <div class="kpi-foot">占全部设备 ${pct}%</div>
      </div>
      <div class="kpi amber">
        <div class="kpi-top"><span class="kpi-ico">${ico('warn', 18)}</span><span class="kpi-name">未设置位置</span></div>
        <div class="kpi-value">${unassigned.length}</div>
        <div class="kpi-foot">建议补齐，便于查找设备</div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h3>${ico('tag', 16)} 新增使用位置</h3>
        <span class="sub">如「3楼技术部A区」「2号厂房前台」，最多 80 字</span>
      </div>
      <div class="card-body">
        <div class="loc-add">
          <input id="locNew" placeholder="输入新的位置名称，例如 5楼总机房" maxlength="80">
          <button class="btn btn-primary" id="locAddBtn">${ico('plus', 15)} 添加位置</button>
        </div>
        <p class="muted" style="font-size:12px;margin-top:10px">
          位置会同步到采集端登记窗口与资产管理页的下拉菜单；也支持在资产管理页编辑设备时直接选择。
        </p>
      </div>
    </div>

    <div class="card table-card" style="margin-top:16px">
      <div class="card-head">
        <h3>位置清单</h3>
        <span class="sub">共 ${rows.length} 个位置 · 点击设备数可直接筛选设备</span>
      </div>
      <div class="table-scroll">
        <table>
          <thead><tr><th style="width:34%">位置名称</th><th>设备数</th><th>分布</th><th>使用人示例</th><th style="width:180px">操作</th></tr></thead>
          <tbody id="locRows">
            ${rows.length ? rows.map((r) => {
              const ratio = devices.length ? Math.round(r.list.length * 100 / devices.length) : 0;
              const owners = r.list.slice(0, 3).map((d) => (d.asset && d.asset.owner) || d.hostname).filter(Boolean);
              return `<tr data-loc="${esc(r.name)}">
                <td><div class="cell-host"><div class="avatar">${ico('tag', 15)}</div><div><b>${esc(r.name)}</b><span>${r.list.length ? '设备已就位' : '尚未分配设备'}</span></div></div></td>
                <td><span class="badge ${r.list.length ? 'blue' : 'off'}">${r.list.length} 台</span></td>
                <td><div class="loc-dist"><i style="width:${ratio}%"></i><em>${ratio}%</em></div></td>
                <td style="font-size:12.5px;color:var(--muted)">${esc(owners.join('、') || '—')}${r.list.length > 3 ? ' 等' : ''}</td>
                <td onclick="event.stopPropagation()">
                  <div class="row-ops">
                    <button class="rbtn" data-locact="view">查看设备</button>
                    <button class="rbtn" data-locact="rename">重命名</button>
                    <button class="rbtn danger" data-locact="del">删除</button>
                  </div>
                </td>
              </tr>`;
            }).join('') : `<tr><td colspan="5"><div class="empty" style="margin:40px auto"><h4>还没有位置</h4><p>在上方输入框添加第一个位置</p></div></td></tr>`}
          </tbody>
        </table>
      </div>
      ${unassigned.length ? `<div class="loc-unassigned">
        ${ico('warn', 14)} 有 <b>${unassigned.length}</b> 台设备尚未设置位置，可在资产管理页逐台设置，或点击右侧按钮查看。
        <button class="btn btn-sm" id="locViewUn">查看未设置设备</button>
      </div>` : ''}
    </div>`;

  const add = async (value) => {
    const v = String(value || '').trim();
    if (!v) { toast('请先输入位置名称'); return; }
    try {
      const r = await api('/api/options', { method: 'POST', body: JSON.stringify({ kind: 'location', value: v, action: 'add' }) });
      state.settings.options = r.options;
      toast('已添加位置：' + v);
      renderLocationsView();
    } catch (e) { toast(e.message); }
  };
  $('#locAddBtn').addEventListener('click', () => add($('#locNew').value));
  $('#locNew').addEventListener('keydown', (e) => { if (e.key === 'Enter') add($('#locNew').value); });

  $$('#locRows tr[data-loc]').forEach((tr) => {
    const name = tr.dataset.loc;
    tr.addEventListener('click', () => {
      state.search = name;
      location.hash = '#/devices';
    });
    $$('[data-locact]', tr).forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const act = btn.dataset.locact;
        if (act === 'view') {
          state.search = name;
          location.hash = '#/devices';
          return;
        }
        if (act === 'rename') {
          const to = (prompt('把位置「' + name + '」重命名为：', name) || '').trim();
          if (!to || to === name) return;
          try {
            const r = await api('/api/locations/rename', { method: 'POST', body: JSON.stringify({ from: name, to }) });
            state.settings.options = r.options;
            await loadDevices();
            toast(`已重命名，同步更新 ${r.updated} 台设备`);
            renderLocationsView();
          } catch (err) { toast(err.message); }
          return;
        }
        if (act === 'del') {
          if (!confirm('确定删除位置「' + name + '」吗？\n\n已标注该位置的设备不会被改动，但位置将不再出现在下拉菜单中。')) return;
          try {
            const r = await api('/api/options', { method: 'POST', body: JSON.stringify({ kind: 'location', value: name, action: 'remove' }) });
            state.settings.options = r.options;
            toast('已删除位置：' + name);
            renderLocationsView();
          } catch (err) { toast(err.message); }
        }
      });
    });
  });
  const vu = $('#locViewUn');
  if (vu) vu.addEventListener('click', () => {
    state.fLocNone = true;
    state.search = '';
    location.hash = '#/devices';
  });
}

function renderSettings() {
  const sub = (state.route && state.route.sub) || null;
  const subTitles = {
    account:  ['账号与安全',  '当前登录身份 / 系统信息 / 手机端与安全建议'],
    general:  ['基础资料',    '系统名称、分类 / 状态 / 部门 / 使用位置'],
    agent:    ['采集端部署',  '安装采集端 / 采集密钥'],
    alerts:   ['告警与通知',  '硬件温度告警 / 邮件推送'],
    storage:  ['存储与备份',  '存储位置 / 数据备份与恢复'],
  };
  const [t, subT] = subTitles[sub] || ['设置', '账号、系统参数与采集端部署'];
  setTitle(t, subT);
  const showSection = (key) => {
    const map = {
      account:  ['account', 'sysinfo', 'mobile', 'security'],
      general:  ['general'],
      agent:    ['agent', 'token'],
      alerts:   ['alerts', 'smtp'],
      storage:  ['storage', 'backup', 'audit'],
    };
    return (map[sub] || map.account).includes(key);
  };
  const s = state.settings || {};
  const u = state.user || {};
  const O = s.options || { custom: {} };
  const origin = location.origin;
  const agentBase = (s.agentServer || origin).replace(/\/+$/, '');
  const cmd = `install.bat ${agentBase} ${s.agentToken || 'TOKEN'}`;

  $('#view').innerHTML = `
    <div class="grid-2 settings-grid" data-sub="${esc(sub || 'account')}">
      <div>
        ${showSection('account') ? `
        <div class="card setting-block">
          <div class="card-head"><h3>我的账号</h3><span class="sub">当前登录身份</span></div>
          <div class="card-body" style="padding-top:6px;padding-bottom:8px">
            ${infoRow('姓名', esc(u.name || '—'))}
            ${infoRow('账号', `<span class="mono">${esc(u.username || '—')}</span>`)}
            ${infoRow('角色', esc(u.roleName || '—'))}
            ${infoRow('部门', esc(u.department || '—'))}
            ${infoRow('我的签名档', u.hasSignature
              ? `<img src="${esc(u.signatureUrl)}?t=${Date.now()}" style="height:30px;vertical-align:middle"> <span style="font-size:12px;color:var(--muted-2)">已保存</span>`
              : '<span style="color:var(--muted-2)">未设置，签署单据时需手写</span>')}
            <div class="setting-row">
              <div class="k">账号操作<small>修改密码 / 签名档</small></div>
              <div class="v" style="display:flex;gap:6px;flex-wrap:wrap">
                <button class="btn btn-sm" id="changePwdBtn">修改密码</button>
                <button class="btn btn-sm" id="mySignBtn">设置签名档</button>
              </div>
            </div>
          </div>
        </div>` : ''}

        ${showSection('general') && canPerm('settings.edit') ? `
        <div class="card setting-block">
          <div class="card-head"><h3>系统信息与资料卡</h3><span class="sub">需「系统设置」权限</span></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field full"><label>系统名称</label><input id="set-title" value="${esc(s.title || '')}" maxlength="60"></div>
              <div class="field"><label>单位名称（打印抬头）</label><input id="set-org" value="${esc(s.org || '')}" maxlength="60"></div>
              <div class="field"><label>报修 / 资产电话</label><input id="set-phone" value="${esc(s.phone || '')}" maxlength="40" placeholder="如 0512-88888888"></div>
              <div class="field full"><label>资料卡底部说明</label><input id="set-cardNote" value="${esc(s.cardNote || '')}" maxlength="120" placeholder="如 本设备为公司资产，损坏请联系 IT 部"></div>
            </div>
            <div style="margin-top:12px"><button class="btn btn-primary btn-sm" id="saveSettings">保存设置</button></div>
          </div>
        </div>

        <div class="card setting-block">
          <div class="card-head"><h3>分类 / 状态 / 部门 / 使用位置</h3><span class="sub">自定义下拉选项，保存后立即全端生效</span></div>
          <div class="card-body">
            ${optGroupHtml('type', '资产分类', ['台式机', '笔记本', '一体机', '服务器', '手动录入'], (O.custom || {}).types || [])}
            ${optGroupHtml('status', '使用状态', ['在用', '借用中', '闲置', '备用', '维修中', '已报废'], (O.custom || {}).statuses || [])}
            ${optGroupHtml('dept', '部门', [], optDepartments(O))}
            ${optGroupHtml('location', '使用位置', [], optLocations(O))}
            <p class="muted" style="font-size:12px;margin-top:4px">灰色标签为系统内置项；删除部门 / 位置不会改动已标注该值的设备资料（被使用中的值需先改设备）。位置选项会同时出现在采集端登记窗口与资产管理页的下拉菜单中。</p>
          </div>
        </div>` : ''}

        ${showSection('agent') && canPerm('settings.edit') ? `
        <div class="card setting-block">
          <div class="card-head"><h3>部署采集端</h3><span class="sub">在每台需要纳管的电脑上执行一次</span></div>
          <div class="card-body">
            <ol class="steps">
              <li>把项目中的 <b>agent</b> 文件夹拷贝到目标电脑</li>
              <li><b>右键 install.bat → 以管理员身份运行</b>（服务器地址与密钥已内置，无需填写）</li>
              <li>只按提示输入这台电脑的<b>使用部门</b>与<b>使用人姓名</b>（会先列出系统已有部门供对照）</li>
              <li>约 10 秒后回到本页，设备自动出现在列表中，部门与使用人已填好</li>
            </ol>
            <p style="font-size:12px;color:var(--muted-2);margin:12px 0 0">
              安装脚本内置服务器地址：<b>${esc(agentBase)}</b>。部门与使用人只在设备资料为空时写入，不会覆盖管理员后来手工修改的内容。
              若需连到其它服务器，可在管理员 CMD 中带参数运行：
            </p>
            <div class="code-box" style="margin-top:10px"><button class="btn btn-sm copy" data-copy="${esc(cmd)}" style="background:#1e293b;border-color:#334155;color:#cbd5e1">复制</button>${esc(cmd)}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>采集密钥</h3><span class="sub">采集端凭此上报，请勿外泄</span></div>
          <div class="card-body">
            <div class="token-box">
              <span id="tokenText">${esc(s.agentToken || '')}</span>
              <button class="btn btn-sm" data-copy="${esc(s.agentToken || '')}">复制</button>
            </div>
            <p style="font-size:12px;color:var(--muted-2);margin:12px 0 0">
              如需更换密钥，修改 config.json 中的 agentToken 后重启服务端，并重新安装各终端采集端。
            </p>
          </div>
        </div>` : ''}
      </div>

      <div>
        ${showSection('sysinfo') ? `
        <div class="card setting-block">
          <div class="card-head"><h3>系统信息</h3></div>
          <div class="card-body" style="padding-top:6px;padding-bottom:6px">
            ${infoRow('服务地址', `<span class="mono" style="font-size:12px">${esc(origin)}</span>`)}
            ${infoRow('监听端口', String(s.port || 8899))}
            ${infoRow('版本', 'v' + (s.version || '3.0.0'))}
            ${infoRow('在线判定', '5 分钟心跳，超 6 分钟未上报自动离线')}
            ${infoRow('登录方式', '多用户账号（可多端同时在线）')}
            ${infoRow('我的权限', `${esc(u.roleName || '—')} · ${(u.perms || []).length} 项${(u.grants || []).length ? '（含 ' + u.grants.length + ' 项额外授权）' : ''}`)}
          </div>
        </div>` : ''}

        ${showSection('storage') && canPerm('settings.edit') && s.storage ? `
        <div class="card setting-block">
          <div class="card-head"><h3>${ico('box', 15)} 存储位置</h3><span class="sub">可放到不同磁盘，留空用默认</span></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field full"><label>数据目录（设备 / 用户 / 单据 / 打印机）</label>
                <input id="st-data" value="${esc((s.storage.config || {}).dataDir || '')}" placeholder="${esc(s.storage.effective.data)}">
                <small style="font-size:11px;color:var(--muted-2)">当前：${esc(s.storage.effective.data)}</small>
              </div>
              <div class="field full"><label>日志目录（服务运行日志 / 报错日志）</label>
                <input id="st-logs" value="${esc((s.storage.config || {}).logsDir || '')}" placeholder="${esc(s.storage.effective.logs)}">
                <small style="font-size:11px;color:var(--muted-2)">当前：${esc(s.storage.effective.logs)}</small>
              </div>
              <div class="field full"><label>屏幕截图目录</label>
                <input id="st-screens" value="${esc((s.storage.config || {}).screensDir || '')}" placeholder="${esc(s.storage.effective.screens)}">
                <small style="font-size:11px;color:var(--muted-2)">当前：${esc(s.storage.effective.screens)}（占用最大，建议单独放大容量磁盘）</small>
              </div>
              <div class="field full"><label>行为记录目录</label>
                <input id="st-act" value="${esc((s.storage.config || {}).activityDir || '')}" placeholder="${esc(s.storage.effective.activity)}">
                <small style="font-size:11px;color:var(--muted-2)">当前：${esc(s.storage.effective.activity)}</small>
              </div>
            </div>
            <label style="display:flex;gap:6px;align-items:center;margin-top:10px;font-size:13px;color:#3f4d64">
              <input type="checkbox" id="st-migrate" checked> 把现有数据复制到新位置（原目录保留不删除，可放心切换）
            </label>
            <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;align-items:center">
              <button class="btn btn-primary btn-sm" id="stSave">${ico('check', 14)} 保存并重启生效</button>
              <button class="btn btn-sm" id="stClear">恢复默认路径</button>
            </div>
            <p style="font-size:12px;color:var(--muted-2);margin:10px 0 0">
              支持绝对路径（如 <span class="mono">D:\\HwAsset\\screens</span>）或相对程序目录的路径。
              保存后服务会在 1 分钟内自动重启生效；采集端无需任何改动。
            </p>
          </div>
        </div>

        <div class="card setting-block">
          <div class="card-head"><h3>${ico('download', 15)} 数据备份与恢复</h3><span class="sub">每天自动备份，可一键恢复</span></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field"><label>每日自动备份</label>
                <select id="bk-enabled">
                  <option value="1" ${s.backup.enabled ? 'selected' : ''}>开启</option>
                  <option value="0" ${!s.backup.enabled ? 'selected' : ''}>关闭</option>
                </select>
              </div>
              <div class="field"><label>备份时间</label><input id="bk-time" type="time" value="${esc(s.backup.time || '02:00')}"></div>
              <div class="field"><label>保留份数</label><input id="bk-keep" type="number" min="1" max="365" value="${esc(String(s.backup.keep || 14))}"></div>
              <div class="field"><label>备份目录</label><input id="bk-dir" value="${esc(s.backup.dir || '')}" placeholder="留空＝程序目录\\backup"></div>
            </div>
            <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
              <button class="btn btn-primary btn-sm" id="bkSave">${ico('check', 14)} 保存备份设置</button>
              <button class="btn btn-sm" id="bkRun">${ico('download', 14)} 立即备份一次</button>
            </div>
            <div id="bkList" style="margin-top:14px;font-size:13px;color:var(--muted-2)">正在读取备份列表…</div>
          </div>
        </div>` : ''}

        ${showSection('audit') && (canPerm('user.manage') || canPerm('log.view')) ? `
        <div class="card setting-block">
          <div class="card-head"><h3>账号与审计</h3><span class="sub">按权限显示</span></div>
          <div class="card-body" style="display:flex;gap:8px;flex-wrap:wrap">
            ${canPerm('user.manage') ? `<button class="btn btn-sm btn-primary" id="addAccountBtn">${ico('plus', 14)} 添加账号</button>
            <a class="btn btn-sm" href="#/users">${ico('users', 14)} 用户与权限</a>` : ''}
            ${canPerm('log.view') ? `<a class="btn btn-sm" href="#/logs">${ico('log', 14)} 操作日志</a>` : ''}
            ${canPerm('alert.view') ? `<a class="btn btn-sm" href="#/alerts">${ico('warn', 14)} 硬件告警</a>` : ''}
          </div>
        </div>` : ''}

        ${showSection('alerts') && s.thermal ? `
        <div class="card setting-block">
          <div class="card-head"><h3>${ico('cpu', 15)} 硬件温度告警</h3><span class="sub">CPU / 显卡 / 内存 / 硬盘 / 主板</span></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field"><label>启用温度告警</label>
                <select id="th-enabled">
                  <option value="1" ${s.thermal.enabled ? 'selected' : ''}>开启</option>
                  <option value="0" ${!s.thermal.enabled ? 'selected' : ''}>关闭</option>
                </select>
              </div>
              <div class="field"><label>超温时发邮件</label>
                <select id="th-mail">
                  <option value="1" ${s.thermal.mail !== false ? 'selected' : ''}>开启</option>
                  <option value="0" ${s.thermal.mail === false ? 'selected' : ''}>关闭</option>
                </select>
              </div>
              <div class="field"><label>CPU 阈值（℃）</label><input id="th-cpu" type="number" min="45" max="115" value="${esc(String(s.thermal.cpu))}"></div>
              <div class="field"><label>显卡阈值（℃）</label><input id="th-gpu" type="number" min="45" max="115" value="${esc(String(s.thermal.gpu))}"></div>
              <div class="field"><label>内存阈值（℃）</label><input id="th-mem" type="number" min="45" max="110" value="${esc(String(s.thermal.mem))}"></div>
              <div class="field"><label>硬盘阈值（℃）</label><input id="th-disk" type="number" min="35" max="95" value="${esc(String(s.thermal.disk))}"></div>
              <div class="field"><label>主板阈值（℃）</label><input id="th-board" type="number" min="40" max="100" value="${esc(String(s.thermal.board))}"></div>
              <div class="field"><label>重复提醒间隔（分钟）</label><input id="th-cool" type="number" min="5" max="720" value="${esc(String(s.thermal.cooldownMin))}"></div>
            </div>
            <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
              <button class="btn btn-primary btn-sm" id="thSave">${ico('check', 14)} 保存温度阈值</button>
              <a class="btn btn-sm" href="#/thermal">${ico('warn', 14)} 查看全部设备温度</a>
            </div>
            <p style="font-size:12px;color:var(--muted-2);margin:10px 0 0">
              超过阈值立即生成告警并推送邮件；同一部件在提醒间隔内只提醒一次，温度回落后自动解除、可再次触发。
              内存温度需要主板支持 DIMM 温感（服务器 / 高端主板），普通办公机通常读不到；硬盘温度来自 SMART。
            </p>
          </div>
        </div>` : ''}

        ${showSection('smtp') && s.smtp ? `
        <div class="card setting-block">
          <div class="card-head"><h3>${ico('mail', 15)} 邮件告警推送</h3><span class="sub">硬件变更 / 设备离线时发邮件提醒</span></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field"><label>启用邮件推送</label>
                <select id="smtp-enabled">
                  <option value="1" ${s.smtp.enabled ? 'selected' : ''}>开启</option>
                  <option value="0" ${!s.smtp.enabled ? 'selected' : ''}>关闭</option>
                </select>
              </div>
              <div class="field"><label>加密方式</label>
                <select id="smtp-secure">
                  <option value="ssl" ${s.smtp.secure ? 'selected' : ''}>SSL（端口 465，QQ/163 企业邮常用）</option>
                  <option value="starttls" ${!s.smtp.secure ? 'selected' : ''}>STARTTLS（端口 587）</option>
                </select>
              </div>
              <div class="field"><label>SMTP 服务器</label><input id="smtp-host" value="${esc(s.smtp.host || '')}" placeholder="如 smtp.exmail.qq.com"></div>
              <div class="field"><label>端口</label><input id="smtp-port" type="number" value="${esc(String(s.smtp.port || 465))}"></div>
              <div class="field"><label>账号</label><input id="smtp-user" value="${esc(s.smtp.user || '')}" placeholder="发件邮箱地址"></div>
              <div class="field"><label>密码 / 授权码</label><input id="smtp-pass" type="password" value="" placeholder="${s.smtp.hasPass ? '已保存，留空不修改' : '邮箱授权码'}"></div>
              <div class="field"><label>发件人显示名</label><input id="smtp-fromName" value="${esc(s.smtp.fromName || '')}" placeholder="如 IT资产管理"></div>
              <div class="field"><label>收件人（逗号分隔，最多 10 个）</label><input id="smtp-to" value="${esc((s.smtp.to || []).join(','))}" placeholder="it@sxd.com, boss@sxd.com"></div>
            </div>
            <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
              <button class="btn btn-primary btn-sm" id="smtpSave">${ico('check', 14)} 保存邮件设置</button>
              <button class="btn btn-sm" id="smtpTest">${ico('mail', 14)} 发送测试邮件</button>
            </div>
            <p style="font-size:12px;color:var(--muted-2);margin:10px 0 0">
              QQ 邮箱 / 163 邮箱需在邮箱设置里开启 SMTP 并生成「授权码」，用授权码代替登录密码。
            </p>
          </div>
        </div>` : ''}

        ${showSection('mobile') ? `
        <div class="card setting-block">
          <div class="card-head"><h3>手机端</h3></div>
          <div class="card-body">
            <p style="margin:0 0 10px;font-size:13px;color:#3f4d64">
              手机与服务器连同一个 WiFi / 局域网，用浏览器打开
              <b class="mono" style="font-size:12px">${esc(origin)}</b> 即可实时查看，无需安装 App。
            </p>
            <p style="margin:0;font-size:12px;color:var(--muted-2)">
              扫码入库在手机上用「拍照识别」即可，不必安装扫码 App。
              建议在手机浏览器中选择「添加到主屏幕」，使用体验接近原生应用。
            </p>
          </div>
        </div>` : ''}

        ${showSection('security') ? `
        <div class="card">
          <div class="card-head"><h3>安全建议</h3></div>
          <div class="card-body">
            <ul style="margin:0;padding-left:18px;font-size:13px;color:#3f4d64;line-height:1.9">
              <li>上线后立即修改 admin 的初始密码，并为每位同事单独开账号</li>
              <li>不要把 8899 端口直接暴露到公网</li>
              <li>定期备份 data 目录（devices.json / aux.json / signs）</li>
            </ul>
          </div>
        </div>` : ''}
      </div>
    </div>
  `;

  $$('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    const text = b.getAttribute('data-copy');
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制到剪贴板');
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
      toast('已复制到剪贴板');
    }
  }));

  const saveBtn = $('#saveSettings');
  if (saveBtn) saveBtn.addEventListener('click', async () => {
    const payload = {
      title: $('#set-title').value.trim(),
      org: $('#set-org').value.trim(),
      phone: $('#set-phone').value.trim(),
      cardNote: $('#set-cardNote').value.trim(),
    };
    if (!payload.title) { toast('系统名称不能为空'); return; }
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify(payload) });
      $('#brandTitle').textContent = payload.title;
      document.title = payload.title;
      Object.assign(state.settings, payload);
      syncTitle();
      toast('设置已保存');
    } catch (e) { toast(e.message); }
  });

  /* ---------------- 存储位置 ---------------- */
  const stSave = $('#stSave');
  if (stSave) {
    stSave.addEventListener('click', async () => {
      const payload = {
        dataDir: $('#st-data').value.trim(),
        logsDir: $('#st-logs').value.trim(),
        screensDir: $('#st-screens').value.trim(),
        activityDir: $('#st-act').value.trim(),
        migrate: $('#st-migrate').checked,
      };
      const old = stSave.innerHTML;
      stSave.disabled = true;
      stSave.textContent = payload.migrate ? '正在迁移数据，请稍候…' : '正在保存…';
      try {
        await api('/api/settings/storage', { method: 'POST', body: JSON.stringify(payload) });
        toast('已保存，服务正在重启…');
        setTimeout(() => {
          api('/api/restart', { method: 'POST', body: '{}' }).catch(() => {});
          setTimeout(() => location.reload(), 12000);
        }, 400);
      } catch (e) {
        toast(e.message);
        stSave.disabled = false;
        stSave.innerHTML = old;
      }
    });
    const stClear = $('#stClear');
    if (stClear) stClear.addEventListener('click', () => {
      ['#st-data', '#st-logs', '#st-screens', '#st-act'].forEach((id) => { const el = $(id); if (el) el.value = ''; });
      toast('已清空，点「保存并重启生效」后回到默认路径');
    });
  }

  /* ---------------- 数据备份与恢复 ---------------- */
  const bkList = $('#bkList');
  const fmtSize = (n) => {
    const v = Number(n) || 0;
    if (v >= 1073741824) return (v / 1073741824).toFixed(2) + ' GB';
    if (v >= 1048576) return (v / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(v / 1024)) + ' KB';
  };
  async function loadBackups() {
    if (!bkList) return;
    try {
      const r = await api('/api/settings/backup');
      const items = r.items || [];
      bkList.innerHTML =
        `<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px">
           <span style="min-width:0;overflow:hidden;text-overflow:ellipsis">备份目录：<span class="mono" style="font-size:11px">${esc(r.dir)}</span></span>
           <span>共 ${items.length} 份 · ${fmtSize(r.total)}</span>
         </div>` +
        (items.length ? items.map((it) => `<div style="display:flex;align-items:center;gap:8px;padding:7px 0;border-top:1px solid var(--line)">
            <div style="flex:1;min-width:0">
              <b class="mono" style="font-size:12px">${esc(it.name)}</b>
              <div style="font-size:11px;color:var(--muted-2)">${new Date(it.at).toLocaleString('zh-CN')} · ${fmtSize(it.bytes)} · ${it.trigger === 'auto' ? '自动' : it.trigger === 'before-restore' ? '恢复前自动' : '手动'}</div>
            </div>
            <button class="btn btn-sm" data-bk-restore="${esc(it.name)}">恢复</button>
            <button class="btn btn-sm" data-bk-del="${esc(it.name)}">删除</button>
          </div>`).join('') : '<div style="padding:10px 0">还没有备份，点上方「立即备份一次」或等每天定时备份</div>');
      bkList.querySelectorAll('[data-bk-restore]').forEach((b) => b.addEventListener('click', async () => {
        const name = b.getAttribute('data-bk-restore');
        if (!confirm('用备份 ' + name + ' 覆盖当前数据？\n\n恢复前系统会先把当前数据自动备份一份。')) return;
        try {
          await api('/api/settings/backup/restore', { method: 'POST', body: JSON.stringify({ name }) });
          toast('已恢复，服务重启中…');
          setTimeout(() => location.reload(), 12000);
        } catch (e) { toast(e.message); }
      }));
      bkList.querySelectorAll('[data-bk-del]').forEach((b) => b.addEventListener('click', async () => {
        const name = b.getAttribute('data-bk-del');
        if (!confirm('删除备份 ' + name + ' ？删除后不可恢复。')) return;
        try {
          await api('/api/settings/backup/delete', { method: 'POST', body: JSON.stringify({ name }) });
          toast('已删除');
          loadBackups();
        } catch (e) { toast(e.message); }
      }));
    } catch (e) {
      bkList.textContent = '读取备份列表失败：' + e.message;
    }
  }
  loadBackups();

  const bkSave = $('#bkSave');
  if (bkSave) bkSave.addEventListener('click', async () => {
    try {
      await api('/api/settings/backup', {
        method: 'POST',
        body: JSON.stringify({
          enabled: $('#bk-enabled').value === '1',
          time: $('#bk-time').value || '02:00',
          keep: Number($('#bk-keep').value) || 14,
          dir: $('#bk-dir').value.trim(),
        }),
      });
      toast('备份设置已保存');
      loadBackups();
    } catch (e) { toast(e.message); }
  });
  const bkRun = $('#bkRun');
  if (bkRun) bkRun.addEventListener('click', async () => {
    bkRun.disabled = true;
    try {
      const r = await api('/api/settings/backup/run', { method: 'POST', body: '{}' });
      toast('已备份：' + (r.created ? r.created.name : '完成'));
      loadBackups();
    } catch (e) { toast(e.message); }
    bkRun.disabled = false;
  });

  const pwdBtn = $('#changePwdBtn');
  if (pwdBtn) pwdBtn.addEventListener('click', openChangePwdModal);  const signBtn = $('#mySignBtn');
  if (signBtn) signBtn.addEventListener('click', openMySignatureModal);
  const addAcc = $('#addAccountBtn');
  if (addAcc) addAcc.addEventListener('click', async () => {
    await ensurePerms();
    const roles = (state.roleList && state.roleList.length ? state.roleList : (state.settings && state.settings.roles) || []);
    openUserModal(null, roles);
  });

  /* SMTP 邮件设置 */
  const thSave = $('#thSave');
  if (thSave) thSave.addEventListener('click', async () => {
    const num = (id, def) => {
      const v = Number($(id).value);
      return Number.isFinite(v) && v > 0 ? v : def;
    };
    const payload = { thermal: {
      enabled: $('#th-enabled').value === '1',
      mail: $('#th-mail').value === '1',
      cpu: num('#th-cpu', 85),
      gpu: num('#th-gpu', 85),
      mem: num('#th-mem', 80),
      disk: num('#th-disk', 60),
      board: num('#th-board', 75),
      cooldownMin: num('#th-cool', 30),
    } };
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify(payload) });
      await loadSettings();
      toast('温度告警阈值已保存');
      renderSettings();
    } catch (e) { toast(e.message); }
  });

  const smtpSave = $('#smtpSave');
  if (smtpSave) smtpSave.addEventListener('click', async () => {
    const payload = { smtp: {
      enabled: $('#smtp-enabled').value === '1',
      secure: $('#smtp-secure').value === 'ssl',
      host: $('#smtp-host').value.trim(),
      port: Number($('#smtp-port').value) || ($('#smtp-secure').value === 'ssl' ? 465 : 587),
      user: $('#smtp-user').value.trim(),
      pass: $('#smtp-pass').value,
      from: $('#smtp-user').value.trim(),
      fromName: $('#smtp-fromName').value.trim(),
      to: $('#smtp-to').value,
    } };
    if (payload.smtp.enabled && (!payload.smtp.host || !payload.smtp.user)) {
      toast('请填写 SMTP 服务器与账号'); return;
    }
    if (payload.smtp.enabled && payload.smtp.secure && payload.smtp.port === 25) {
      payload.smtp.port = 465; // SSL 常用端口纠错：QQ/163 都是 465
    }
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify(payload) });
      await loadSettings();
      toast('邮件设置已保存');
      renderSettings();
    } catch (e) { toast(e.message); }
  });
  const smtpTest = $('#smtpTest');
  if (smtpTest) smtpTest.addEventListener('click', async () => {
    const payload = { smtp: {
      enabled: true,
      secure: $('#smtp-secure').value === 'ssl',
      host: $('#smtp-host').value.trim(),
      port: Number($('#smtp-port').value) || ($('#smtp-secure').value === 'ssl' ? 465 : 587),
      user: $('#smtp-user').value.trim(),
      pass: $('#smtp-pass').value,
      from: $('#smtp-user').value.trim(),
      fromName: $('#smtp-fromName').value.trim(),
      to: $('#smtp-to').value,
    } };
    if (!payload.smtp.host || !payload.smtp.user || !payload.smtp.to) {
      toast('请先填写服务器、账号与收件人'); return;
    }
    if (payload.smtp.secure && payload.smtp.port === 25) payload.smtp.port = 465;
    toast('正在发送测试邮件…', 6000);
    try {
      await api('/api/mail/test', { method: 'POST', body: JSON.stringify(payload) });
      toast('✅ 测试邮件已发送，请查收');
    } catch (e) { toast('❌ ' + e.message, 6000); }
  });

  // 分类 / 状态 / 部门管理
  document.querySelectorAll('[data-opt-add]').forEach((btn) => {
    btn.addEventListener('click', () => optManage(btn.getAttribute('data-opt-add'), 'add'));
  });
  document.querySelectorAll('[data-opt-input]').forEach((inp) => {
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') optManage(inp.getAttribute('data-opt-input'), 'add'); });
  });
  document.querySelectorAll('[data-opt-del]').forEach((el) => {
    el.addEventListener('click', () => optManage(el.getAttribute('data-opt-del'), 'remove', el.getAttribute('data-opt-val')));
  });
}

/* ------------------------- 手动录入设备 ------------------------- */
let manualEditId = null;

function openManualModal(dev, raw) {
  const a = (dev && dev.asset) || {};
  const hw = (raw && raw.hardware) || {};
  const memBytes = (hw.memory && hw.memory.total) || 0;
  const diskBytes = (hw.disks || []).reduce((s, x) => s + (Number(x.size) || 0), 0);
  const O = optAll();
  const fillSel = (sel, list, withEmpty) => {
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = (withEmpty ? '<option value="">未指定</option>' : '')
      + list.map((v) => `<option>${esc(v)}</option>`).join('');
    if (cur) sel.value = cur;
  };
  fillSel($('#m-status'), O.statuses, false);
  fillSel($('#m-type'), O.types, true);
  fillSel($('#m-department'), O.departments, true);
  syncLocDatalist();

  manualEditId = dev ? dev.id : null;
  $('#modalTitle').textContent = dev ? '编辑设备信息' : '手动添加设备';
  $('#modalSub').textContent = dev ? '修改后立即生效，不会影响采集端上报的数据' : '用于登记闲置、未开机或暂未安装采集端的电脑';
  $('#m-hostname').value = dev ? dev.hostname : '';
  $('#m-status').value = a.status || '闲置';
  $('#m-type').value = a.type || '';
  $('#m-owner').value = a.owner || '';
  $('#m-department').value = a.department || '';
  {
    const md = $('#m-department'); const mdv = a.department || '';
    if (mdv && md && !Array.from(md.options).some((o) => o.value === mdv)) md.add(new Option(mdv, mdv, true, true));
    md.value = mdv;
  }
  $('#m-assetNo').value = a.assetNo || '';
  $('#m-location').value = a.location || '';
  $('#m-model').value = (hw.system && hw.system.model) || '';
  $('#m-cpu').value = (hw.cpu && hw.cpu.model) || '';
  $('#m-memGB').value = memBytes ? Math.round(memBytes / 1073741824) : '';
  $('#m-diskGB').value = diskBytes ? Math.round(diskBytes / 1073741824) : '';
  $('#m-diskType').value = (hw.disks && hw.disks[0] && hw.disks[0].media) || '';
  $('#m-phone').value = a.phone || '';
  $('#m-notes').value = a.notes || '';
  $('#modalErr').textContent = '';
  $('#modal').classList.remove('hidden');
  setTimeout(() => { const el = $('#m-hostname'); if (el) el.focus(); }, 80);
}

function closeModal() { $('#modal').classList.add('hidden'); }

async function saveManual() {
  const payload = {
    hostname: $('#m-hostname').value.trim(),
    status: $('#m-status').value,
    type: $('#m-type').value,
    owner: $('#m-owner').value.trim(),
    department: $('#m-department').value.trim(),
    assetNo: $('#m-assetNo').value.trim(),
    location: $('#m-location').value.trim(),
    model: $('#m-model').value.trim(),
    cpu: $('#m-cpu').value.trim(),
    memGB: Number($('#m-memGB').value) || 0,
    diskGB: Number($('#m-diskGB').value) || 0,
    diskType: $('#m-diskType').value,
    phone: $('#m-phone').value.trim(),
    notes: $('#m-notes').value.trim(),
  };
  if (!payload.hostname) {
    $('#modalErr').textContent = '请填写设备名称';
    $('#m-hostname').focus();
    return;
  }
  const btn = $('#modalSave');
  btn.disabled = true;
  btn.textContent = '保存中…';
  try {
    if (manualEditId) {
      await api('/api/devices/' + encodeURIComponent(manualEditId) + '/manual', {
        method: 'PATCH', body: JSON.stringify(payload),
      });
    } else {
      await api('/api/devices', { method: 'POST', body: JSON.stringify(payload) });
    }
    const wasEdit = !!manualEditId;
    closeModal();
    toast(wasEdit ? '设备信息已更新' : '设备「' + payload.hostname + '」已添加');
    await loadDevices();
    await loadStats();
    if (state.route.name === 'overview') patchOverview(state.stats);
  } catch (e) {
    $('#modalErr').textContent = e.message;
  }
  btn.disabled = false;
  btn.textContent = '保存';
}

function bindModal() {
  const tm = $('#transferModal');
  if (tm) {
    $$('[data-tclose]', tm).forEach((el) => el.addEventListener('click', closeTransferModal));
    const tSave = $('#tSave');
    if (tSave) tSave.addEventListener('click', submitTransfer);
    const tTo = $('#t-to');
    if (tTo) tTo.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitTransfer(); } });
  }

  const dm = $('#deptModal');
  if (dm) {
    $$('[data-dclose]', dm).forEach((el) => el.addEventListener('click', closeDeptModal));
    const dSave = $('#dpSave');
    if (dSave) dSave.addEventListener('click', submitDept);
    const dSel = $('#dp-sel');
    if (dSel) dSel.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitDept(); } });
  }

  const sm = $('#statusModal');
  if (sm) {
    $$('[data-dclose]', sm).forEach((el) => el.addEventListener('click', closeStatusModal));
    const sSave = $('#stSave');
    if (sSave) sSave.addEventListener('click', submitStatus);
    const sSel = $('#st-sel');
    if (sSel) sSel.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitStatus(); } });
  }

  const modal = $('#modal');
  if (!modal) return;
  $$('[data-close]', modal).forEach((el) => el.addEventListener('click', closeModal));
  $('#modalSave').addEventListener('click', saveManual);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#modal').classList.contains('hidden')) closeModal();
      const tmx = $('#transferModal');
      if (tmx && !tmx.classList.contains('hidden')) closeTransferModal();
      const dmx = $('#deptModal');
      if (dmx && !dmx.classList.contains('hidden')) closeDeptModal();
      const smx = $('#statusModal');
      if (smx && !smx.classList.contains('hidden')) closeStatusModal();
    }
  });
  $('#m-hostname').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveManual(); }
  });
}

/* ------------------------- 图标 ------------------------- */
function ico(name, size = 18) {
  const p = {
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none"/>',
    pause: '<path d="M8 4.5h3.2v15H8zM12.8 4.5H16v15h-3.2z" fill="currentColor" stroke="none"/>',
    app: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    back: '<path d="M15 18l-6-6 6-6"/>',
    tag: '<path d="M20.6 13.4 12 22l-9-9V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.4"/>',
    swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 20h1M17 20v1"/>',
    wifi: '<path d="M5 12.5a10 10 0 0 1 14 0"/><path d="M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/>',
    power: '<path d="M18.36 6.64A9 9 0 1 1 5.64 6.64"/><path d="M12 2v10"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
    chip: '<rect x="3" y="7" width="18" height="10" rx="2"/><rect x="6.5" y="9.5" width="4" height="5" rx="1"/><path d="M14 10h4M14 13h4"/>',
    wrench: '<path d="M14.7 6.3a4.6 4.6 0 0 0 5.9 5.9l-8.2 8.2a2.6 2.6 0 0 1-3.7-3.7z"/><path d="M14.7 6.3 17.5 3.5a2.6 2.6 0 0 1 3.7 3.7L18.4 10"/>',
    warn: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>',
    mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m2 7 10 6L22 7"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="8" r=".6" fill="currentColor"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h5v6H6z"/><path d="M14 10h4M14 14h4"/>',
    sign: '<path d="M3 17c3-6 5-8 6.5-6s-1 7 .8 7.5c2 .5 4-5.5 6-4.5 1.4.7 1.2 3.5 2.2 4.5"/><path d="M3 21h18"/>',
    scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/>',
    log: '<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5M12 15V3"/>',
    print: '<path d="M6 9V2h12v7"/><rect x="2" y="9" width="20" height="8" rx="2"/><path d="M6 14h12v8H6z"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    coin: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10"/><path d="M15.5 9.2c-.7-1-2-1.5-3.5-1.5-1.8 0-3 .9-3 2.1 0 2.9 6.8 1.4 6.8 4.3 0 1.3-1.4 2.2-3.3 2.2-1.7 0-3.1-.6-3.8-1.7"/>',
    bag: '<path d="M6 7h12l1 13a1.6 1.6 0 0 1-1.6 1.7H6.6A1.6 1.6 0 0 1 5 20z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/>',
    clock2: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
    folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2.2 2.5H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    file2: '<path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M13 2v6h6"/>',
    remote: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M7 21h10M9.5 17v4M14.5 17v4"/><path d="M9 10.5 11 9l2 3 2-3 2 1.5"/>',
    excel: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M9 13l6 5M15 13l-6 5"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  }[name] || '';
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
}

/* ------------------------- 时钟 ------------------------- */
function tickClock() {
  const el = $('#clock');
  if (!el) return;
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  el.textContent = `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/* 定时刷新列表（兜底，WebSocket 断了也能更新） */
setInterval(() => {
  if (state.route.name === 'devices' || state.route.name === 'overview') {
    if (document.visibilityState === 'visible') {
      api('/api/devices').then((d) => {
        if (d.onlineTimeout) state.onlineTimeout = d.onlineTimeout;
        state.devices = d.devices || [];
        updateNav();
        if (state.route.name === 'overview' && state.stats) {
          api('/api/stats').then((r) => { state.stats = r.stats; patchOverview(r.stats); }).catch(() => {});
        }
      }).catch(() => {});
    }
  }
}, 20000);

bindModal();
boot();
