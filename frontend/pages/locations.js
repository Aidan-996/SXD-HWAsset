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
