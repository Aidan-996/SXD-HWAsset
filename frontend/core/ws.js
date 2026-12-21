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
  } else if (msg.type === 'agent-event') {
    toast('\ud83d\udce2 ' + (msg.hostname || '设备') + '：' + (msg.text || ''), 'warn', 9000);
    refreshAlertDot();
    if (state.route.name === 'logs') renderLogsView();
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
