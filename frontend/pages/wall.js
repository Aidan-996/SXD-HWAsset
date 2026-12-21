/* ==================================================================
 *  监控墙 —— 所有在线设备最新画面同屏巡检（30 秒自动刷新）
 *  权限：remote.view（与远程协助一致）；画面本身仅管理员可读
 * ================================================================== */
let wallTimer = null;

function renderWallView() {
  if (!canPerm('remote.view')) { renderNoPerm('监控墙'); return; }
  setTitle('监控墙', '所有在线设备的最新画面同屏巡检，30 秒自动刷新');
  $('#view').innerHTML = `
    <div class="toolbar">
      <div class="toolbar-count" id="wallCount">加载中…</div>
      <div class="spacer"></div>
      <button class="btn btn-sm" id="wallNow">${ico('refresh', 14)} 立即刷新</button>
    </div>
    <div id="wallGrid" class="wall-grid"><div class="empty"><h4>加载中…</h4></div></div>
    <p style="font-size:12px;color:var(--muted);margin-top:10px">画面为各设备按监控间隔上传的最新截图；需要连续实时画面请使用「远程协助」。本页仅管理员可见。</p>`;

  const load = async () => {
    if (state.route.name !== 'wall') { clearInterval(wallTimer); wallTimer = null; return; }
    let rows = [];
    try {
      const d = await api('/api/monitor/overview');
      rows = (d.devices || []).filter((x) => x.shotAt && x.day && x.file);
    } catch (_) {}
    const grid = $('#wallGrid');
    if (!grid) return;
    $('#wallCount').textContent = '在线画面 ' + rows.length + ' 台';
    if (!rows.length) { grid.innerHTML = '<div class="empty"><h4>暂无在线画面</h4><p>等待设备上传截图…</p></div>'; return; }
    const t = Date.now();
    grid.innerHTML = rows.map((x) => `
      <div class="wall-cell">
        <a href="#/screens/${encodeURIComponent(x.id)}" title="打开单机回放">
          <img loading="lazy" src="/api/screens/${encodeURIComponent(x.id)}/frame/${encodeURIComponent(x.day)}/${encodeURIComponent(x.file)}?t=${t}">
        </a>
        <div class="wall-cap">
          <b>${esc(x.hostname || '')}</b>
          <span>${esc(x.owner || '未指定使用人')}</span>
          <span class="wall-time">${new Date(x.shotAt).toLocaleTimeString('zh-CN')}</span>
        </div>
      </div>`).join('');
  };
  load();
  if (!wallTimer) wallTimer = setInterval(load, 10000);
  $('#wallNow').addEventListener('click', load);
}
