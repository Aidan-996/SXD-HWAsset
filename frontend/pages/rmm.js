/* ==================================================================
 *  设备运维 —— 远程命令行 / 软件清单 / 系统信息 / 进程黑名单
 *  页面入口需 remote.view；命令执行需 remote.control；黑名单需 settings.edit
 *  全部操作服务端留痕。
 * ================================================================== */
let rmmSel = '';
let rmmPollTimer = null;

async function renderRmmView() {
  if (!canPerm('remote.view')) { renderNoPerm('设备运维'); return; }
  setTitle('设备运维', '远程命令 / 软件清单 / 系统信息（全程留痕）');
  let devs = [];
  try { const r = await api('/api/devices'); devs = (r.devices || []).filter((d) => !d.manual && d.online); } catch (_) {}
  if (rmmSel && !devs.some((d) => d.id === rmmSel)) rmmSel = '';
  if (!devs.length) { $('#view').innerHTML = '<div class="empty"><h4>没有在线设备</h4></div>'; return; }
  if (!rmmSel) rmmSel = devs[0].id;

  const canCmd = canPerm('remote.control');
  const canBl = canPerm('settings.edit');
  $('#view').innerHTML = `
    <div class="toolbar">
      <span style="font-size:13px">目标设备：</span>
      <select id="rmmDev" class="fsel">${devs.map((d) => `<option value="${esc(d.id)}" ${d.id === rmmSel ? 'selected' : ''}>${esc(d.hostname)}（${esc(d.ip || '')}）</option>`).join('')}</select>
      <div class="spacer"></div>
      <span style="font-size:12px;color:var(--muted)">命令执行需「远程控制」权限 · 全程审计留痕</span>
    </div>

    <div class="card" style="padding:14px;margin-bottom:14px">
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px">
        <b>远程命令行</b>
        <span style="font-size:12px;color:var(--muted)">cmd.exe /c 执行 · 输出上限 64KB · 超时 60 秒</span>
        <div class="spacer"></div>
        ${canCmd ? '<button class="btn btn-sm btn-primary" id="rmmRun">执行</button>' : '<span class="badge off">无远程控制权限</span>'}
      </div>
      <input id="rmmCmdInput" placeholder="例如：ipconfig /all 、 tasklist 、 dir C:\\Users" ${canCmd ? '' : 'disabled'}>
      <pre id="rmmOut" style="margin-top:10px;min-height:110px;max-height:380px;overflow:auto;background:var(--panel-2);padding:10px;border-radius:8px;font-size:12px;white-space:pre-wrap">（尚未执行命令）</pre>
    </div>

    <div class="card" style="padding:14px;margin-bottom:14px">
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px">
        <b>软件清单与系统信息</b>
        <span style="font-size:12px;color:var(--muted)">采集端随硬件清单周期上报</span>
        <div class="spacer"></div>
        <button class="btn btn-sm" id="rmmSoft">加载</button>
        <button class="btn btn-sm" id="rmmCsv" style="display:none">导出 CSV</button>
      </div>
      <div id="rmmSoftBox" style="font-size:12.5px;color:var(--muted)">选择设备后点击「加载」</div>
      <div id="rmmSysBox" style="margin-top:12px"></div>
    </div>

    <div class="card" style="padding:14px;${canBl ? '' : 'display:none'}">
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px">
        <b>进程黑名单（全网）</b>
        <span style="font-size:12px;color:var(--muted)">每行一个进程名（如 game.exe，支持 * 通配），命中即记录并在管理端提醒</span>
      </div>
      <textarea id="rmmBl" style="width:100%;height:90px;border:1px solid var(--line);border-radius:8px;padding:8px;font-family:inherit"></textarea>
      <button class="btn btn-sm" id="rmmBlSave" style="margin-top:8px">保存黑名单</button>
    </div>`;

  const stopPoll = () => { if (rmmPollTimer) { clearInterval(rmmPollTimer); rmmPollTimer = null; } };
  stopPoll();

  const loadBl = async () => {
    if (!canBl) return;
    try { const r = await api('/api/rmm/blacklist'); $('#rmmBl').value = (r.list || []).join('\n'); } catch (_) {}
  };
  loadBl();

  $('#rmmDev').addEventListener('change', () => {
    rmmSel = $('#rmmDev').value;
    stopPoll();
    $('#rmmOut').textContent = '（尚未执行命令）';
    $('#rmmSoftBox').textContent = '选择设备后点击「加载」';
    $('#rmmSysBox').innerHTML = '';
    $('#rmmCsv').style.display = 'none';
  });

  $('#rmmRun').addEventListener('click', async () => {
    const cmd = $('#rmmCmdInput').value.trim();
    if (!cmd) { toast('请输入命令'); return; }
    const out = $('#rmmOut');
    out.textContent = '已下发，等待目标电脑执行并回传…';
    try {
      await api('/api/rmm/' + encodeURIComponent(rmmSel) + '/cmd', { method: 'POST', body: JSON.stringify({ cmd }) });
      const t0 = Date.now();
      stopPoll();
      rmmPollTimer = setInterval(async () => {
        try {
          const r = await api('/api/rmm/' + encodeURIComponent(rmmSel) + '/cmd-last');
          const res = r.result;
          if (res && res.at * 1 > t0 - 3000 && res.output !== undefined) {
            stopPoll();
            out.textContent = res.output || '（命令执行完成，无输出）';
            return;
          }
          out.textContent = '已下发，等待目标电脑执行并回传…（' + Math.round((Date.now() - t0) / 1000) + 's）';
          if (Date.now() - t0 > 65000) { stopPoll(); out.textContent = '等待超时：目标电脑可能离线或命令执行超时。'; }
        } catch (_) {}
      }, 2500);
    } catch (e) { out.textContent = '下发失败：' + e.message; }
  });

  $('#rmmSoft').addEventListener('click', async () => {
    const box = $('#rmmSoftBox');
    box.textContent = '加载中…';
    try {
      const r = await api('/api/rmm/' + encodeURIComponent(rmmSel) + '/softinv');
      if (r.empty) { box.innerHTML = '该设备还没有上报软件清单（老版本采集端或尚未同步，升级采集端后随硬件清单周期上报）。'; return; }
      const sw = r.software || [];
      window.__rmmSw = sw;
      box.innerHTML = '<b>已安装软件 ' + sw.length + ' 个</b>（清单时间 ' + (r.at ? new Date(r.at).toLocaleString('zh-CN') : '-') + '）' +
        '<div class="table-scroll" style="max-height:320px;overflow:auto;margin-top:8px"><table class="user-table"><thead><tr><th>#</th><th>名称</th><th>版本</th><th>发布者</th></tr></thead><tbody>' +
        sw.map((s, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(s.n) + '</td><td>' + esc(s.v || '-') + '</td><td>' + esc(s.pub || '-') + '</td></tr>').join('') +
        '</tbody></table></div>';
      $('#rmmCsv').style.display = '';
      const si = r.sysinfo || {};
      $('#rmmSysBox').innerHTML = '<b>系统信息</b>：补丁 ' + (si.hotfix || 0) + ' 个 · 最近启动 ' + esc(si.lastboot || '-') +
        '<br>自启动项 ' + (si.autostart || []).length + ' 个：<div style="max-height:140px;overflow:auto;font-size:12px;color:var(--muted)">' +
        ((si.autostart || []).map(esc).join('<br>') || '（无）') + '</div>';
    } catch (e) { box.textContent = '加载失败：' + e.message; }
  });

  $('#rmmCsv').addEventListener('click', () => {
    const sw = window.__rmmSw || [];
    const csv = '\uFEFF名称,版本,发布者\n' + sw.map((s) => '"' + String(s.n).replace(/"/g, '""') + '","' + String(s.v || '').replace(/"/g, '""') + '","' + String(s.pub || '').replace(/"/g, '""') + '"').join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = '软件清单_' + (rmmSel) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  });

  $('#rmmBlSave').addEventListener('click', async () => {
    const list = $('#rmmBl').value.split('\n').map((x) => x.trim()).filter(Boolean);
    try {
      const r = await api('/api/rmm/blacklist', { method: 'PUT', body: JSON.stringify({ list }) });
      toast('黑名单已保存（' + r.list.length + ' 项），采集端将在 1 分钟内同步');
    } catch (e) { toast('保存失败：' + e.message); }
  });
}
