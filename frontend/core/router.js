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
  else if (parts[0] === 'stocktakes' && parts[1]) state.route = { name: 'stocktake', id: decodeURIComponent(parts[1]) };
  else if (parts[0] === 'stocktakes') state.route = { name: 'stocktakes', id: null };
  else if (parts[0] === 'budgets') state.route = { name: 'budgets', id: null };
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
  else if (parts[0] === 'wall') state.route = { name: 'wall', id: null };
  else if (parts[0] === 'vcenter') state.route = { name: 'vcenter', id: null };
  else if (parts[0] === 'ntp') state.route = { name: 'ntp', id: null };
  else if (parts[0] === 'rmm') state.route = { name: 'rmm', id: null };
  else if (parts[0] === 'dist') state.route = { name: 'dist', id: null };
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
  // 映射由服务端下发（state.routePerms），前端不再维护权限键副本。
  // 「账号与安全」是所有登录用户都能进的，单独放行。
  const need = (r === 'settings' && state.route.sub === 'account') ? '' : (state.routePerms || {})[r];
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
  else if (r === 'stocktakes') renderStocktakesView();
  else if (r === 'stocktake') renderStocktakeView(state.route.id);
  else if (r === 'budgets') renderBudgetsView();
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
  else if (r === 'wall') renderWallView();
  else if (r === 'vcenter') renderVcenterView();
  else if (r === 'ntp') renderNtpView();
  else if (r === 'rmm') renderRmmView();
  else if (r === 'dist') renderDistView();

  window.scrollTo({ top: 0, behavior: 'instant' in document.documentElement.style ? 'instant' : 'auto' });
}

function setTitle(t, sub) {
  $('#pageTitle').textContent = t;
  document.title = (state.settings && state.settings.title) || t;
}
