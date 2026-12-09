/* ==================================================================
 *  九、扫码盘点（对应服务端 /api/stocktakes）
 * ================================================================== */
const ST_SCOPE_LABEL = { all: '全部设备', department: '按部门', location: '按位置', type: '按机型' };
const ST_SCOPE_TYPES = [
  ['desktop', '台式机'], ['laptop', '笔记本'], ['aio', '一体机'], ['server', '服务器'], ['other', '其它'],
];

function stocktakeStatusBadge(s) {
  if (s === 'done') return '<span class="badge blue">已完成</span>';
  if (s === 'running') return '<span class="badge on">进行中</span>';
  return `<span class="badge">${esc(s || '—')}</span>`;
}

function stocktakeScopeText(scope) {
  const s = scope || {};
  if (!s.type || s.type === 'all') return '全部设备';
  return (ST_SCOPE_LABEL[s.type] || s.type) + '：' + (s.value || '—');
}

async function renderStocktakesView() {
  if (!canPerm('stocktake.manage')) { renderNoPerm('扫码盘点'); return; }
  setTitle('扫码盘点', '创建盘点任务，扫码核对资产是否在位');
  let data;
  try { data = await api('/api/stocktakes'); } catch (e) { renderNoPerm('扫码盘点'); return; }
  const rows = data.stocktakes || [];

  $('#view').innerHTML = `
    <div class="toolbar">
      <div class="toolbar-count">共 ${rows.length} 次盘点 · 进行中 ${rows.filter((r) => r.status === 'running').length}</div>
      <div class="spacer"></div>
      <button class="btn btn-sm btn-primary" id="stNew">${ico('plus', 14)} 新建盘点</button>
    </div>
    <div class="card table-card">
      <div class="table-scroll">
        <table class="user-table">
          <thead><tr><th>任务</th><th>范围</th><th>状态</th><th>应盘</th><th>已盘</th><th>未盘</th><th>账外</th><th>创建</th><th style="width:200px"></th></tr></thead>
          <tbody>
            ${rows.length ? rows.map((r) => {
              const st = r.stats || {};
              return `<tr data-stid="${esc(r.id)}">
                <td><b>${esc(r.name || '盘点')}</b><div style="color:var(--muted);font-size:12px">${esc(r.createdByName || '')}</div></td>
                <td style="font-size:12.5px">${esc(stocktakeScopeText(r.scope))}</td>
                <td>${stocktakeStatusBadge(r.status)}</td>
                <td>${st.expected || 0}</td>
                <td><b style="color:var(--ok,#16a34a)">${st.marked || 0}</b></td>
                <td>${st.missing || 0}</td>
                <td>${st.extra || 0}</td>
                <td style="font-size:12px;color:var(--muted)">${r.createdAt ? dt(r.createdAt) : '—'}</td>
                <td style="text-align:right;white-space:nowrap">
                  <button class="btn btn-sm" data-open="${esc(r.id)}">查看</button>
                  <a class="btn btn-sm" href="/api/stocktakes/${encodeURIComponent(r.id)}/export">导出</a>
                  <button class="btn btn-sm" data-del="${esc(r.id)}" style="color:var(--danger)">删除</button>
                </td>
              </tr>`;
            }).join('') : '<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:28px">还没有盘点任务，点右上角「新建盘点」开始</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;

  $('#stNew').addEventListener('click', openStocktakeCreate);
  $$('[data-open]').forEach((b) => b.addEventListener('click', () => { location.hash = '#/stocktakes/' + encodeURIComponent(b.dataset.open); }));
  $$('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('确定删除这条盘点任务？删除后盘点记录不可恢复。')) return;
    try { await api('/api/stocktakes/' + encodeURIComponent(b.dataset.del), { method: 'DELETE' }); toast('已删除'); renderStocktakesView(); } catch (e) { toast(e.message); }
  }));
}

function openStocktakeCreate() {
  const opts = (state.settings && state.settings.options) || {};
  const depts = opts.departments || [];
  const locs = opts.locations || [];
  openSheet({
    title: '新建盘点',
    sub: '选择范围后生成应盘清单，再逐台扫码核对',
    body: `
      <div class="form-grid">
        <div class="field full"><label>任务名称</label><input id="st-name" maxlength="60" placeholder="如 2026 年 Q4 资产盘点"></div>
        <div class="field"><label>盘点范围</label>
          <select id="st-scope">
            <option value="all">全部设备</option>
            <option value="department">按部门</option>
            <option value="location">按使用位置</option>
            <option value="type">按机型</option>
          </select>
        </div>
        <div class="field" id="st-val-wrap" style="display:none"><label>范围值</label><select id="st-value"></select></div>
        <div class="field full"><label>备注</label><input id="st-note" maxlength="200" placeholder="选填"></div>
      </div>
      <div class="form-err" id="st-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="st-save">创建</button>',
    onMount(root) {
      const scopeSel = $('#st-scope', root);
      const valWrap = $('#st-val-wrap', root);
      const valSel = $('#st-value', root);
      const fill = () => {
        const t = scopeSel.value;
        if (t === 'all') { valWrap.style.display = 'none'; return; }
        valWrap.style.display = '';
        let list = [];
        if (t === 'department') list = depts.map((v) => [v, v]);
        else if (t === 'location') list = locs.map((v) => [v, v]);
        else list = ST_SCOPE_TYPES;
        valSel.innerHTML = list.length
          ? list.map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('')
          : '<option value="">（没有可选值）</option>';
      };
      scopeSel.addEventListener('change', fill);
      fill();
      $('#st-save', root).addEventListener('click', async () => {
        const err = $('#st-err', root);
        const type = scopeSel.value;
        const value = type === 'all' ? '' : valSel.value;
        if (type !== 'all' && !value) { err.textContent = '请选择范围值'; return; }
        try {
          const r = await api('/api/stocktakes', {
            method: 'POST',
            body: JSON.stringify({
              name: $('#st-name', root).value.trim(),
              note: $('#st-note', root).value.trim(),
              scope: { type, value },
            }),
          });
          closeSheet();
          toast('盘点已创建，开始扫码吧');
          location.hash = '#/stocktakes/' + encodeURIComponent(r.stocktake.id);
        } catch (e) { err.textContent = e.message; }
      });
    },
  });
}

async function renderStocktakeView(id) {
  if (!canPerm('stocktake.manage')) { renderNoPerm('扫码盘点'); return; }
  let d;
  try { d = await api('/api/stocktakes/' + encodeURIComponent(id)); }
  catch (e) { toast(e.message); location.hash = '#/stocktakes'; return; }
  const st = d.stocktake || {};
  const stats = d.stats || {};
  const items = d.items || [];
  const running = st.status === 'running';
  setTitle('盘点：' + (st.name || ''), stocktakeScopeText(st.scope) + ' · 创建于 ' + (st.createdAt ? dt(st.createdAt) : '—'));

  const kpi = (label, val, color) => `<div style="min-width:96px"><div style="font-size:12px;color:var(--muted)">${label}</div>
    <div style="font-size:24px;font-weight:700;${color ? 'color:' + color : ''}">${val}</div></div>`;

  $('#view').innerHTML = `
    <div class="toolbar">
      <button class="btn btn-sm" id="stBack">‹ 返回</button>
      <div class="spacer"></div>
      ${running ? `<button class="btn btn-sm btn-primary" id="stFinish">${ico('check', 14)} 完成盘点</button>` : ''}
      <a class="btn btn-sm" href="/api/stocktakes/${encodeURIComponent(st.id)}/export">${ico('excel', 14)} 导出 CSV</a>
      <button class="btn btn-sm" id="stDel" style="color:var(--danger)">${ico('trash', 14)} 删除</button>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-body" style="display:flex;gap:30px;flex-wrap:wrap;align-items:flex-end">
        ${kpi('应盘', stats.expected || 0)}
        ${kpi('已盘', stats.marked || 0, 'var(--ok,#16a34a)')}
        ${kpi('未盘', stats.missing || 0, (stats.missing ? 'var(--danger)' : ''))}
        ${kpi('账外', stats.extra || 0, (stats.extra ? '#b45309' : ''))}
        <div style="flex:1;min-width:160px">
          <div style="font-size:12px;color:var(--muted);margin-bottom:6px">完成率 ${stats.percent || 0}%</div>
          <div style="height:8px;background:var(--line,#eef2f8);border-radius:99px;overflow:hidden">
            <i style="display:block;height:100%;width:${stats.percent || 0}%;background:var(--primary,#2563eb)"></i>
          </div>
          <div style="font-size:12px;color:var(--muted);margin-top:6px">${stocktakeStatusBadge(st.status)} ${running ? '扫码后自动标记，重复扫码会提示' : '已结束，仅可查看/导出'}</div>
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-head"><h3>扫码核对</h3><span class="sub">支持资产编号 / 序列号 / 计算机名 / 二维码链接（USB 扫码枪可直接回车提交）</span></div>
      <div class="card-body">
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <input id="stCode" placeholder="扫描或输入编码后回车" style="flex:1;min-width:220px" ${running ? '' : 'disabled'}>
          <button class="btn btn-primary" id="stScan" ${running ? '' : 'disabled'}>${ico('scan', 14)} 核对</button>
        </div>
        <p id="stMsg" style="min-height:18px;font-size:12.5px;color:var(--muted);margin-top:8px"></p>
      </div>
    </div>

    <div class="card table-card">
      <div class="card-head"><h3>设备清单</h3><span class="sub">未盘在前 · 共 ${items.length} 台</span></div>
      <div class="table-scroll">
        <table class="user-table">
          <thead><tr><th>状态</th><th>设备</th><th>资产编号</th><th>使用人</th><th>部门</th><th>机型</th><th>盘点时间 / 人</th><th></th></tr></thead>
          <tbody>
            ${items.map((it) => `<tr>
              <td>${it.marked ? '<span class="badge on">已盘</span>' : '<span class="badge">未盘</span>'}</td>
              <td><b>${esc(it.hostname)}</b>${it.missing ? '<span class="badge off" style="margin-left:6px">已删除</span>' : ''}</td>
              <td class="mono" style="font-size:12.5px">${esc(it.assetNo || '—')}</td>
              <td>${esc(it.owner || '—')}</td>
              <td>${esc(it.department || '—')}</td>
              <td>${esc(it.type || '—')}</td>
              <td style="font-size:12px;color:var(--muted)">${it.markedAt ? dt(it.markedAt) + ' · ' + esc(it.markedBy || '') : '—'}</td>
              <td style="text-align:right">${(running && it.marked) ? `<button class="btn btn-sm" data-unmark="${esc(it.id)}">撤销</button>` : ''}</td>
            </tr>`).join('') || '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:26px">该范围内没有设备</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;

  $('#stBack').addEventListener('click', () => { location.hash = '#/stocktakes'; });
  const refresh = () => renderStocktakeView(id);
  const scan = async () => {
    const input = $('#stCode');
    const code = input.value.trim();
    if (!code) { input.focus(); return; }
    const msg = $('#stMsg');
    try {
      const r = await api('/api/stocktakes/' + encodeURIComponent(st.id) + '/scan', { method: 'POST', body: JSON.stringify({ code }) });
      msg.style.color = r.result === 'extra' ? '#b45309' : r.result === 'duplicate' ? 'var(--muted)' : 'var(--ok,#16a34a)';
      msg.textContent = r.message || (r.result === 'marked' ? '盘点成功' : '');
      input.value = '';
      await refresh();
      const again = $('#stMsg');
      if (again) again.textContent = msg.textContent;
      const focused = $('#stCode'); if (focused) focused.focus();
    } catch (e) { msg.style.color = 'var(--danger)'; msg.textContent = e.message; }
  };
  $('#stScan').addEventListener('click', scan);
  $('#stCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); scan(); } });
  $$('[data-unmark]').forEach((b) => b.addEventListener('click', async () => {
    try { await api('/api/stocktakes/' + encodeURIComponent(st.id) + '/unmark', { method: 'POST', body: JSON.stringify({ deviceId: b.dataset.unmark }) }); toast('已撤销'); refresh(); } catch (e) { toast(e.message); }
  }));
  if (running) {
    $('#stFinish').addEventListener('click', async () => {
      if (!confirm('完成盘点后不可再扫码，确认结束？')) return;
      try { await api('/api/stocktakes/' + encodeURIComponent(st.id) + '/finish', { method: 'POST', body: '{}' }); toast('盘点已完成'); refresh(); } catch (e) { toast(e.message); }
    });
  }
  $('#stDel').addEventListener('click', async () => {
    if (!confirm('删除这条盘点任务？')) return;
    try { await api('/api/stocktakes/' + encodeURIComponent(st.id), { method: 'DELETE' }); toast('已删除'); location.hash = '#/stocktakes'; } catch (e) { toast(e.message); }
  });
  const codeInput = $('#stCode'); if (codeInput) codeInput.focus();
}
