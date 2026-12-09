/* ============================ 温度监控（侧栏独立页面 #/thermal） ============================ */
const THERMAL_ST = { rows: [], cfg: {}, q: '', only: false };

/* 从设备列表的温度摘要算总览（不额外请求，切换标签后立即有数） */
function thermalStats() {
  const withT = (state.devices || []).filter((d) => !d.manual && d.thermal && Number(d.thermal.hottest) > 0);
  const over = withT.filter((d) => d.thermal.level >= 2);
  const warm = withT.filter((d) => d.thermal.level === 1);
  let hot = null;
  withT.forEach((d) => { if (!hot || Number(d.thermal.hottest) > Number(hot.thermal.hottest)) hot = d; });
  return { total: withT.length, over: over.length, warm: warm.length, hot };
}

/* 资产管理 · 列表页顶部的温度概览条 */
function thermalStripHtml() {
  const s = thermalStats();
  const hotVal = s.hot ? Math.round(Number(s.hot.thermal.hottest) * 10) / 10 : 0;
  const tone = s.over ? 'danger' : s.warm ? 'warn' : 'ok';
  const cfg = thermalCfgOf();
  return `<div class="temp-strip ${tone}">
    <span class="ts-ico">${ico('warn', 16)}</span>
    <div class="ts-main">
      <b>温度监控</b>
      <span>监测 ${s.total} 台 · 超限 <b class="${s.over ? 'ts-hot' : ''}">${s.over} 台</b>${s.warm ? ' · 偏高 ' + s.warm + ' 台' : ''}${hotVal ? ` · 最高 <b class="ts-hot">${hotVal}℃</b> ${esc(s.hot.hostname)}` : ' · 暂无温度数据'}</span>
    </div>
    <span class="ts-th">阈值 CPU ${cfg.cpu} / 显卡 ${cfg.gpu} / 内存 ${cfg.mem} / 硬盘 ${cfg.disk} / 主板 ${cfg.board} ℃</span>
    <button class="btn btn-sm" id="tsGo">温度明细 →</button>
  </div>`;
}

/* 温度总览卡（温度标签页顶部） */
function thermalKpiHtml() {
  const s = thermalStats();
  const hotVal = s.hot ? Math.round(Number(s.hot.thermal.hottest) * 10) / 10 : 0;
  const tone = s.over ? 'danger' : s.warm ? 'warn' : 'ok';
  return `<div class="temp-kpi ${tone}">
    <div class="kpi"><span>监测设备</span><div class="kv"><b>${s.total}</b><em>台</em></div></div>
    <div class="kpi"><span>超限</span><div class="kv"><b class="${s.over ? 'danger' : ''}">${s.over}</b><em>台</em></div></div>
    <div class="kpi"><span>偏高</span><div class="kv"><b class="${s.warm ? 'warn' : ''}">${s.warm}</b><em>台</em></div></div>
    <div class="kpi wide"><span>最高温度</span><div class="kv"><b>${hotVal || '—'}</b><em>${hotVal ? '℃' : ''}</em></div>
      <i>${s.hot ? esc(s.hot.hostname) + ' · ' + esc((s.hot.asset && s.hot.asset.owner) || '未指定') : '等待采集端上报'}</i></div>
    <div class="kpi-note">${ico('info', 13)} 超过阈值立即生成告警并推送邮件；阈值与提醒间隔可在「设置 · 硬件温度告警」调整。</div>
  </div>`;
}

/* 温度明细面板：由资产管理页的「温度监控」标签调用 */
function thermalPanelHtml() {
  return `<div class="toolbar">
      <div class="search">${ico('search', 16)}<input id="thQ" placeholder="搜索设备 / 使用人 / 部门" value="${esc(THERMAL_ST.q)}"></div>
      <label class="mini-check"><input type="checkbox" id="thOnly" ${THERMAL_ST.only ? 'checked' : ''}> 只看超限</label>
      <div class="spacer"></div>
      <span class="th-sum" id="thSum">加载中…</span>
      <button class="btn btn-sm" id="thRefresh">刷新</button>
    </div>
    <div class="card table-card">
      <div class="table-scroll">
        <table class="temp-table">
          <thead><tr>
            <th>设备</th><th>使用人 / 部门</th>
            <th class="th-t">CPU</th><th class="th-t">显卡</th><th class="th-t">内存</th>
            <th class="th-t">硬盘</th><th class="th-t">主板</th><th class="th-t">最高</th>
            <th>状态</th><th>采集时间</th>
          </tr></thead>
          <tbody id="thRows"><tr><td colspan="10"><div class="empty"><h4>加载中…</h4></div></td></tr></tbody>
        </table>
      </div>
    </div>
    <p class="temp-legend" id="thLegend"></p>`;
}

async function mountThermalPanel() {
  const cell = (v, limit) => {
    const n = Number(v) || 0;
    if (n <= 0) return '<span class="tc-none">—</span>';
    const lv = tempLevel(n, limit);
    const color = TEMP_COLOR[lv] || '#334155';
    return `<span class="tc-val2" style="color:${color}">${Math.round(n * 10) / 10}<i>℃</i></span>`;
  };

  const rowHtml = (r) => {
    const stCls = ['on', 'warn', 'danger', 'danger'][r.level] || 'off';
    const hot = Number(r.hottest) || 0;
    return `<tr data-id="${esc(r.id)}" style="cursor:pointer">
      <td>
        <div style="font-weight:600">${esc(r.hostname)}</div>
        <span class="badge ${r.online ? 'on' : 'off'}" style="margin-top:3px"><i class="dot ${r.online ? 'on' : 'off'}"></i>${r.online ? '在线' : '离线'}</span>
      </td>
      <td style="white-space:nowrap">
        <div style="font-weight:500">${esc(r.owner || '未指定')}</div>
        <div style="font-size:11.5px;color:var(--muted-2)">${esc(r.department || '—')}</div>
      </td>
      <td class="th-t">${cell(r.cpu, THERMAL_ST.cfg.cpu)}</td>
      <td class="th-t">${cell(r.gpu, THERMAL_ST.cfg.gpu)}</td>
      <td class="th-t">${cell(r.mem, THERMAL_ST.cfg.mem)}</td>
      <td class="th-t">${cell(r.disk, THERMAL_ST.cfg.disk)}</td>
      <td class="th-t">${cell(r.board, THERMAL_ST.cfg.board)}</td>
      <td class="th-t"><b style="font-size:13.5px;color:${TEMP_COLOR[Math.max(0, Math.min(3, r.level))]}">${hot ? Math.round(hot * 10) / 10 + '℃' : '—'}</b></td>
      <td><span class="badge ${stCls}">${esc(r.levelText || '正常')}</span></td>
      <td class="mono" style="font-size:11.5px;color:var(--muted-2);white-space:nowrap">${r.at ? timeAgo(r.at) : '—'}</td>
    </tr>`;
  };

  const draw = () => {
    const box = $('#thRows');
    if (!box) return;
    const q = (THERMAL_ST.q || '').trim().toLowerCase();
    let rows = THERMAL_ST.rows;
    if (q) rows = rows.filter((r) => ((r.hostname || '') + ' ' + (r.owner || '') + ' ' + (r.department || '')).toLowerCase().includes(q));
    if (THERMAL_ST.only) rows = rows.filter((r) => r.level >= 2);
    const over = THERMAL_ST.rows.filter((r) => r.level >= 2).length;
    const warm = THERMAL_ST.rows.filter((r) => r.level === 1).length;
    const sum = $('#thSum');
    if (sum) sum.textContent = `共 ${THERMAL_ST.rows.length} 台 · 超限 ${over} 台${warm ? ' · 偏高 ' + warm + ' 台' : ''}`;
    box.innerHTML = rows.length
      ? rows.map(rowHtml).join('')
      : `<tr><td colspan="10"><div class="empty"><h4>${THERMAL_ST.rows.length ? '没有符合条件的设备' : '暂无温度数据'}</h4>
          <p>${THERMAL_ST.rows.length ? '换个关键词试试' : '采集端需升级到 v3.0.0 才会采集温度；未开机 / 未装采集端的设备不会出现在这里'}</p></div></td></tr>`;
    Array.from(box.querySelectorAll('tr[data-id]')).forEach((tr) => {
      tr.addEventListener('click', () => { location.hash = '#/devices/' + tr.getAttribute('data-id'); });
    });
  };

  const load = async () => {
    const box = $('#thRows');
    if (!box) return;
    try {
      const d = await api('/api/thermal');
      THERMAL_ST.rows = d.rows || [];
      THERMAL_ST.cfg = d.thresholds || {};
      const lg = $('#thLegend');
      if (lg) {
        lg.innerHTML = `${ico('info', 13)} 告警阈值：CPU ≥ ${THERMAL_ST.cfg.cpu}℃ · 显卡 ≥ ${THERMAL_ST.cfg.gpu}℃ · 内存 ≥ ${THERMAL_ST.cfg.mem}℃ · 硬盘 ≥ ${THERMAL_ST.cfg.disk}℃ · 主板 ≥ ${THERMAL_ST.cfg.board}℃
          （距阈值 5℃ 以内为「偏高」，达到阈值为「超限」，超阈值 10℃ 以上为「严重」；可在设置页调整）`;
      }
      const kpi = $('#thKpi');
      if (kpi) kpi.innerHTML = thermalKpiHtml();
      draw();
    } catch (e) {
      box.innerHTML = `<tr><td colspan="10"><div class="empty"><h4>加载失败</h4><p>${esc(e.message)}</p></div></td></tr>`;
    }
  };

  const qEl = $('#thQ');
  if (qEl) {
    qEl.addEventListener('input', (e) => { THERMAL_ST.q = e.target.value; draw(); });
    qEl.addEventListener('compositionend', (e) => { THERMAL_ST.q = e.target.value; draw(); });
  }
  const onlyEl = $('#thOnly');
  if (onlyEl) onlyEl.addEventListener('change', (e) => { THERMAL_ST.only = e.target.checked; draw(); });
  const rf = $('#thRefresh');
  if (rf) rf.addEventListener('click', load);
  /* 供 WebSocket 告警/心跳时局部刷新 */
  window.__thermalReload = load;
  await load();
}

/* 侧栏「温度监控」独立页面 */
async function renderThermalView() {
  setTitle('温度监控', '全机温度一览：CPU / 显卡 / 内存 / 硬盘 / 主板，超阈值自动生成告警并推送邮件');
  $('#view').innerHTML = `
    <div id="thKpi">${thermalKpiHtml()}</div>
    <div id="thermalPanel">${thermalPanelHtml()}</div>`;
  await mountThermalPanel();
}

async function renderAlertsView() {
  setTitle('硬件告警', '硬件变更（内存被拆、硬盘被换、显卡/主板更换）与温度超限自动告警，防资产流失');
  $('#view').innerHTML = `
    <div class="toolbar">
      <div class="search">${ico('search', 16)}<input id="alQ" placeholder="搜索设备 / 使用人 / 部门 / 内容" value="${esc(ALERT_ST.q)}"></div>
      <select id="alPart" class="mini-select">
        <option value="">全部部件</option>
        ${ALERT_PARTS.map((p) => `<option value="${p}" ${ALERT_ST.part === p ? 'selected' : ''}>${p}</option>`).join('')}
      </select>
      <label class="mini-check"><input type="checkbox" id="alUnread" ${ALERT_ST.unread ? 'checked' : ''}> 只看未读</label>
      <div class="spacer"></div>
      <button class="btn btn-sm" id="alReadAll">全部标记已读</button>
      <span class="mini-select" style="border:none;background:none;padding:0" id="alTotal"></span>
    </div>
    <div class="card table-card">
      <div class="table-scroll">
        <table>
          <thead><tr><th>时间</th><th>设备</th><th>使用人 / 部门</th><th>部件</th><th>变更内容</th><th style="width:110px"></th></tr></thead>
          <tbody id="alRows"><tr><td colspan="6"><div class="empty"><h4>加载中…</h4></div></td></tr></tbody>
        </table>
      </div>
    </div>`;

  const load = async () => {
    try {
      const p = new URLSearchParams();
      if (ALERT_ST.q) p.set('q', ALERT_ST.q);
      if (ALERT_ST.part) p.set('part', ALERT_ST.part);
      if (ALERT_ST.unread) p.set('unread', '1');
      const r = await api('/api/alerts?' + p.toString());
      $('#alTotal').textContent = '共 ' + r.total + ' 条 · 未读 ' + r.unread;
      const rows = r.rows || [];
      $('#alRows').innerHTML = rows.length ? rows.map((a) => {
        const ic = ALERT_PART_ICON[a.part] || ALERT_PART_ICON['主板'];
        return `<tr data-aid="${esc(a.id)}" class="${a.read ? '' : 'unread'}" style="${a.read ? 'opacity:.62' : ''}">
          <td class="mono" style="font-size:12px;color:var(--muted);white-space:nowrap">${dt(a.at)}</td>
          <td><div style="font-weight:500">${esc(a.hostname)}</div>${a.read ? '' : '<span class="badge danger">未读</span>'}</td>
          <td style="white-space:nowrap"><div style="font-weight:500">${esc(a.owner || '未指定')}</div><div style="font-size:11.5px;color:var(--muted-2)">${esc(a.department || '—')}</div></td>
          <td><span class="badge ${PART_BADGE[a.part] || ''}"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ic}</svg> ${esc(a.part)}</span></td>
          <td style="color:#3f4d64">${esc(a.text)}${a.emailed ? ' <span class="badge blue" title="已邮件推送">已邮件</span>' : ''}</td>
          <td style="text-align:right;white-space:nowrap">
            ${a.read ? '' : `<button class="btn btn-sm" data-al="read">已读</button>`}
            <button class="btn btn-sm" data-al="del">删除</button>
          </td>
        </tr>`;
      }).join('') : '<tr><td colspan="6"><div class="empty"><h4>暂无告警</h4><p>硬件被变更时（内存拆下、硬盘更换、显卡/主板变动）会自动出现在这里</p></div></td></tr>';
      $$('#alRows tr[data-aid]').forEach((tr) => {
        tr.querySelector('[data-al="read"]')?.addEventListener('click', async () => {
          await api('/api/alerts/read', { method: 'POST', body: JSON.stringify({ ids: [tr.dataset.aid] }) });
          load(); refreshAlertDot();
        });
        tr.querySelector('[data-al="del"]')?.addEventListener('click', async () => {
          if (!confirm('确定删除这条告警记录吗？')) return;
          await api('/api/alerts/' + encodeURIComponent(tr.dataset.aid), { method: 'DELETE' });
          load(); refreshAlertDot();
        });
      });
    } catch (e) {
      $('#alRows').innerHTML = `<tr><td colspan="6"><div class="empty"><h4>${esc(e.message)}</h4></div></td></tr>`;
    }
  };

  const deb = (fn, ms) => { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; };
  $('#alQ').addEventListener('compositionstart', (e) => { e.target.dataset.c = '1'; });
  $('#alQ').addEventListener('compositionend', (e) => { delete e.target.dataset.c; ALERT_ST.q = e.target.value.trim(); load(); });
  $('#alQ').addEventListener('input', deb(() => {
    if ($('#alQ').dataset.c) return;
    ALERT_ST.q = $('#alQ').value.trim(); load();
  }, 300));
  $('#alPart').addEventListener('change', () => { ALERT_ST.part = $('#alPart').value; load(); });
  $('#alUnread').addEventListener('change', () => { ALERT_ST.unread = $('#alUnread').checked; load(); });
  $('#alReadAll').addEventListener('click', async () => {
    await api('/api/alerts/read', { method: 'POST', body: JSON.stringify({ all: true }) });
    toast('已全部标记为已读');
    load(); refreshAlertDot();
  });

  await load();
  refreshAlertDot();
}
