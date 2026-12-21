/* ------------------------- 登录 ------------------------- */
function showLogin() {
  if (typeof navPreferences !== 'undefined') navPreferences.dismiss();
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
    if (r.routePerms) state.routePerms = r.routePerms;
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
      if (s.routePerms) state.routePerms = s.routePerms;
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
    if (s.routePerms) state.routePerms = s.routePerms;
    const a = JSON.stringify((state.user && state.user.perms) || []);
    const b = JSON.stringify(s.user.perms || []);
    if (a === b && state.user && s.user.id === state.user.id && s.user.role === state.user.role) return;
    state.user = s.user;
    applyRoleUI();
    const ae = document.activeElement;
    const typing = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
    if (!typing) { toast('权限已更新'); render(); }
  } catch (_) { /* 忽略 */ }
}

/* 按权限点显示/隐藏导航与按钮（后端返回细粒度权限清单） */
/* 权限判断（canPerm / canWrite / roAttr 等）见 lib/perm.js */
function routeTitle(r) {
  return { stockin: '扫码入库', stocktakes: '扫码盘点', stocktake: '扫码盘点', budgets: '年度预算', forms: '领用 / 借用单据', form: '领用 / 借用单据', logs: '操作日志', users: '用户管理', consumables: '打印机设备', screens: '屏幕监控', screen: '屏幕回放', remote: '远程协助', activity: '员工行为', thermal: '温度监控', settings: '设置', locations: '使用位置', maintain: '维修 / 保养' }[r] || '该页面';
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
  if (typeof navPreferences !== 'undefined') navPreferences.apply();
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
