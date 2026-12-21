/* ==================================================================
 *  软件分发 —— 上传安装包到服务器，批量推送到设备静默安装
 *  权限：settings.edit（管理员/资产管理员）
 *  说明：仅内网使用；安装包与分发操作全部留痕。
 * ================================================================== */
let distSel = '';
let distTimer = null;

async function renderDistView() {
  if (!canPerm('settings.edit')) { renderNoPerm('软件分发'); return; }
  setTitle('软件分发', '上传安装包并批量推送到设备静默安装（全程留痕）');
  $('#view').innerHTML = `
    <div class="toolbar">
      <b>软件包</b>
      <div class="spacer"></div>
      <button class="btn btn-sm btn-primary" id="dNew">上传新软件包</button>
    </div>
    <div id="dPkgBox">加载中…</div>
    <div id="dAssignBox" style="margin-top:16px"></div>
    <p style="font-size:12px;color:var(--muted);margin-top:10px">
      支持格式：exe（静默参数如 /S /silent）与 msi（自动 msiexec /quiet）。目标电脑需在线并运行新版采集端；
      分发命令下发后，目标电脑会在 1 分钟内下载安装包并执行，结果自动回传（本页可见）。
    </p>`;

  const load = async () => {
    let d;
    try { d = await api('/api/rmm/dist/packages'); } catch (e) { $('#dPkgBox').textContent = '加载失败：' + e.message; return; }
    const pkgs = Object.values(d.packages || {}).sort((a, b) => (b.at || 0) - (a.at || 0));
    const st = d.statuses || {};
    const asg = d.assignments || [];
    if (distSel && !pkgs.some((p) => p.id === distSel)) distSel = '';
    $('#dPkgBox').innerHTML = !pkgs.length
      ? '<div class="empty"><h4>还没有软件包</h4><p>点击「上传新软件包」开始</p></div>'
      : `<div class="card table-card"><div class="table-scroll"><table class="user-table">
          <thead><tr><th>软件包</th><th>文件</th><th>大小</th><th>静默参数</th><th>上传时间</th><th></th></tr></thead>
          <tbody>${pkgs.map((p) => `<tr data-pkg="${p.id}" style="cursor:pointer;${p.id === distSel ? 'background:var(--brand-soft,#eef2ff)' : ''}">
            <td><b>${esc(p.name)}</b></td><td>${esc(p.file)}</td><td>${Math.round(p.size / 1024)} KB</td>
            <td>${esc(p.args || '(默认)')}</td><td>${new Date(p.at).toLocaleString('zh-CN')}</td>
            <td style="text-align:right"><button class="btn btn-sm btn-danger" data-del="${p.id}">删除</button></td></tr>`).join('')}
          </tbody></table></div></div>
        <div style="margin:8px 2px;font-size:12px;color:var(--muted)">进行中的分发：${asg.length ? asg.map((a) => esc(a.name || a.id)).join('、') : '（无）'} · 状态 10 秒自动刷新</div>`;
    $$('[data-pkg]').forEach((tr) => tr.addEventListener('click', () => { distSel = tr.dataset.pkg; load(); }));
    $$('[data-del]').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm('删除该软件包？')) return;
      try { await api('/api/rmm/dist/' + b.dataset.del, { method: 'DELETE' }); toast('已删除'); load(); } catch (err) { toast('删除失败'); }
    }));
    renderAssign(pkgs.find((p) => p.id === distSel) || null, st);
  };

  const renderAssign = (pkg, st) => {
    const box = $('#dAssignBox');
    if (!pkg) { box.innerHTML = '<div class="card" style="padding:14px;color:var(--muted)">先在上方选择一个软件包，再选择目标设备下发。</div>'; return; }
    api('/api/devices').then((r) => {
      const devs = (r.devices || []).filter((d) => !d.manual);
      box.innerHTML = `
        <div class="card" style="padding:14px">
          <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px">
            <b>下发「${esc(pkg.name)}」到目标设备</b>
            <div class="spacer"></div>
            <label class="mini-check"><input type="checkbox" id="dAll" checked> 全选在线设备</label>
            <input id="dArgs" placeholder="静默安装参数（如 /S），留空用包默认" style="width:260px">
            <button class="btn btn-sm btn-primary" id="dGo">下发</button>
          </div>
          <div class="table-scroll" style="max-height:260px;overflow:auto">
          <table class="user-table"><tbody id="dDevs">
          ${devs.map((d) => `<tr><td style="width:30px"><input type="checkbox" class="dChk" value="${esc(d.id)}" ${d.online ? 'checked' : ''}></td>
            <td><b>${esc(d.hostname)}</b></td><td>${esc(d.owner || '')}</td>
            <td>${d.online ? '<span class="badge on">在线</span>' : '<span class="badge off">离线</span>'}</td>
            <td class="d-st" data-id="${esc(d.id)}">${((st[d.id] || {}).pkgId === pkg.id) ? ('上次退出码 ' + st[d.id].code) : '—'}</td></tr>`).join('')}
          </tbody></table></div>
        </div>`;
      $('#dAll').addEventListener('change', (e) => $$('.dChk').forEach((c) => { c.checked = e.target.checked; }));
      $('#dGo').addEventListener('click', async () => {
        const ids = $$('.dChk').filter((c) => c.checked).map((c) => c.value);
        if (!ids.length) { toast('请选择至少一台设备'); return; }
        try {
          const r = await api('/api/rmm/dist/assign', { method: 'POST', body: JSON.stringify({ pkgId: pkg.id, devices: ids, args: $('#dArgs').value.trim() }) });
          toast('已下发到 ' + r.assigned + ' 台设备，等待执行结果…');
        } catch (e) { toast('下发失败：' + e.message); }
      });
    }).catch(() => {});
  };

  load();
  stopPollCheck();
  function stopPollCheck() {
    if (distTimer) clearInterval(distTimer);
    distTimer = setInterval(async () => {
      if (state.route.name !== 'dist') { clearInterval(distTimer); distTimer = null; return; }
      try {
        const d = await api('/api/rmm/dist/packages');
        const asg = d.assignments || [];
        asg.forEach((a) => {
          const cell = document.querySelector('.d-st[data-id="' + cssEscape(a.id) + '"]');
          if (cell) cell.textContent = '分发中…';
        });
      } catch (_) {}
    }, 10000);
  }

  $('#dNew').addEventListener('click', () => {
    openSheet({
      title: '上传新软件包',
      sub: 'exe 需支持静默参数；msi 自动以 msiexec /quiet 安装',
      body: `
        <div class="form-grid">
          <div class="field"><label>显示名称</label><input id="du-label" placeholder="例如：WPS Office 2023"></div>
          <div class="field"><label>安装包文件（exe / msi）</label><input id="du-file" type="file" accept=".exe,.msi"></div>
          <div class="field"><label>静默安装参数（exe 用）</label><input id="du-args" placeholder="例如 /S 或 /silent"></div>
        </div>
        <div class="form-err" id="du-err"></div>`,
      foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="du-go">上传并发布</button>',
      onMount(root) {
        $('#du-go', root).addEventListener('click', async () => {
          const err = $('#du-err', root);
          const fi = $('#du-file', root);
          const label = $('#du-label', root).value.trim() || (fi.files[0] && fi.files[0].name) || '';
          if (!fi.files.length) { err.textContent = '请选择安装包文件'; return; }
          const file = fi.files[0];
          if (!/\.(exe|msi)$/i.test(file.name)) { err.textContent = '仅支持 exe / msi'; return; }
          err.textContent = '上传中（' + Math.round(file.size / 1024) + ' KB）…';
          try {
            const buf = await file.arrayBuffer();
            const pkgId = 'pkg' + Date.now().toString(36);
            const r = await fetch('/api/rmm/dist/upload/' + pkgId + '?file=' + encodeURIComponent(file.name) + '&label=' + encodeURIComponent(label) + '&args=' + encodeURIComponent($('#du-args', root).value.trim()), {
              method: 'PUT',
              headers: { 'Content-Type': 'application/octet-stream' },
              body: buf,
            });
            if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
            closeSheet();
            toast('软件包已发布');
            load();
          } catch (e) { err.textContent = '上传失败：' + e.message; }
        });
      },
    });
  });
}
