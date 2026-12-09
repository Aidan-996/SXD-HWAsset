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
