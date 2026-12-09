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
        <table class="dev-table">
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
    <td style="max-width:120px"><span style="display:block;font-size:12px;color:var(--muted)" title="${esc(brandModel)}">${esc(brandModel)}</span></td>
    <td style="max-width:96px"><span class="mono" style="font-size:11.5px;color:var(--muted);display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(serial || '')}">${esc(serial || '—')}</span></td>
    <td>${typeCls ? `<span class="dtype ${typeCls}">${esc(typeText)}</span>` : `<span style="font-size:12.5px;color:var(--muted)">${esc(typeText)}</span>`}</td>
    <td style="max-width:240px"><span style="display:block;font-size:12px;color:var(--muted);line-height:1.5" title="${esc(cfg)}">${esc(cfg)}</span></td>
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
