/* ==================================================================
 *  五、操作日志（仅管理员）
 * ================================================================== */
let LOG_STATE = { page: 1, size: 50, total: 0, q: '', action: '', user: '' };
let ALERT_ST = { q: '', part: '', unread: false };

async function renderLogsView() {
  if (!canPerm('log.view')) { renderNoPerm('操作日志'); return; }
  setTitle('操作日志', '所有写操作留痕，可按人员、类型、时间查询');
  Scanner.stop();

  $('#view').innerHTML = `
    <div class="toolbar">
      <div class="search">${ico('search', 16)}<input id="logQ" placeholder="搜索操作人 / 对象 / 详情 / IP" value="${esc(LOG_STATE.q)}"></div>
      <select id="logAction" class="mini-select"><option value="">全部操作</option></select>
      <select id="logUser" class="mini-select"><option value="">全部人员</option></select>
      <input type="date" id="logFrom" class="mini-select">
      <span style="color:var(--muted-2)">至</span>
      <input type="date" id="logTo" class="mini-select">
      <div class="spacer"></div>
      <button class="btn btn-sm" id="logExport">${ico('download', 14)} 导出 CSV</button>
    </div>
    <div class="card table-card">
      <div class="table-scroll">
        <table class="log-table">
          <thead><tr><th style="width:150px">时间</th><th style="width:110px">操作人</th><th style="width:110px">操作</th><th style="width:150px">对象</th><th>详情</th><th style="width:120px">IP</th></tr></thead>
          <tbody id="logRows"><tr><td colspan="6"><div class="empty"><h4>加载中…</h4></div></td></tr></tbody>
        </table>
      </div>
      <div class="pager">
        <span id="logTotal">—</span>
        <div class="spacer"></div>
        <button class="btn btn-sm" id="logPrev">上一页</button>
        <span id="logPage" style="font-size:12.5px;color:var(--muted)">1</span>
        <button class="btn btn-sm" id="logNext">下一页</button>
      </div>
    </div>`;

  const load = async () => {
    const params = new URLSearchParams({
      page: LOG_STATE.page, size: LOG_STATE.size,
      q: LOG_STATE.q, action: LOG_STATE.action, user: LOG_STATE.user,
    });
    if ($('#logFrom').value) params.set('from', new Date($('#logFrom').value).getTime());
    if ($('#logTo').value) params.set('to', new Date($('#logTo').value).getTime() + 86399000);
    const r = await api('/api/logs?' + params.toString());
    LOG_STATE.total = r.total;

    const aSel = $('#logAction');
    if (aSel.options.length <= 1) {
      r.actions && Object.entries(r.actions).forEach(([k, v]) => {
        const o = document.createElement('option'); o.value = k; o.textContent = v; aSel.appendChild(o);
      });
      const uSel = $('#logUser');
      (r.users || []).forEach((u) => {
        const o = document.createElement('option'); o.value = u.username; o.textContent = u.name + '（' + u.username + '）'; uSel.appendChild(o);
      });
      aSel.value = LOG_STATE.action;
      uSel.value = LOG_STATE.user;
    }

    $('#logRows').innerHTML = r.rows.length ? r.rows.map((row) => `<tr>
      <td class="mono" style="font-size:12px;color:var(--muted)">${dt(row.at)}</td>
      <td>${esc(row.name || row.username || '系统')}<div style="font-size:11px;color:var(--muted-2)">${esc(row.username || '')}</div></td>
      <td><span class="badge ${badgeOf(row.action)}">${esc(row.actionName || row.action)}</span></td>
      <td>${esc(row.targetName || '—')}</td>
      <td style="color:#3f4d64">${esc(row.detail || '')}</td>
      <td class="mono" style="font-size:11.5px;color:var(--muted-2)">${esc(row.ip || '')}</td>
    </tr>`).join('') : '<tr><td colspan="6"><div class="empty"><h4>没有符合条件的记录</h4></div></td></tr>';

    const pages = Math.max(1, Math.ceil(r.total / LOG_STATE.size));
    $('#logTotal').textContent = '共 ' + r.total + ' 条';
    $('#logPage').textContent = LOG_STATE.page + ' / ' + pages;
    $('#logPrev').disabled = LOG_STATE.page <= 1;
    $('#logNext').disabled = LOG_STATE.page >= pages;
  };

  const debounce = (fn, ms) => { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; };
  $('#logQ').addEventListener('input', debounce(() => { LOG_STATE.q = $('#logQ').value.trim(); LOG_STATE.page = 1; load(); }, 350));
  $('#logAction').addEventListener('change', () => { LOG_STATE.action = $('#logAction').value; LOG_STATE.page = 1; load(); });
  $('#logUser').addEventListener('change', () => { LOG_STATE.user = $('#logUser').value; LOG_STATE.page = 1; load(); });
  $('#logFrom').addEventListener('change', () => { LOG_STATE.page = 1; load(); });
  $('#logTo').addEventListener('change', () => { LOG_STATE.page = 1; load(); });
  $('#logPrev').addEventListener('click', () => { if (LOG_STATE.page > 1) { LOG_STATE.page--; load(); } });
  $('#logNext').addEventListener('click', () => { LOG_STATE.page++; load(); });
  $('#logExport').addEventListener('click', () => {
    const p = new URLSearchParams({ q: LOG_STATE.q, action: LOG_STATE.action, user: LOG_STATE.user });
    window.location.href = '/api/logs/export?' + p.toString();
  });

  load().catch((e) => { $('#logRows').innerHTML = `<tr><td colspan="6"><div class="empty"><h4>${esc(e.message)}</h4></div></td></tr>`; });
}

function badgeOf(action) {
  if (/login|logout|password/.test(action)) return 'blue';
  if (/delete|void|fail/.test(action)) return 'danger';
  if (/create|stockin|finish/.test(action)) return 'on';
  if (/update|sign|transfer|reset/.test(action)) return 'warn';
  return '';
}

/* ==================================================================
 *  五·五、硬件变更告警（需 alert.view 权限）—— 防资产流失
 * ================================================================== */
const ALERT_PARTS = ['温度', '内存', '硬盘', '显卡', '主板', 'CPU'];
const ALERT_PART_ICON = {
  '内存': '<path d="M6 4h12a2 2 0 0 1 2 2v12H4V6a2 2 0 0 1 2-2z"/><path d="M8 8v6M12 8v6M16 8v6"/>',
  '硬盘': '<rect x="3" y="8" width="18" height="8" rx="2"/><circle cx="7.5" cy="12" r="1.2"/><path d="M12 12h6"/>',
  '显卡': '<rect x="2" y="7" width="17" height="10" rx="2"/><circle cx="8" cy="12" r="2.6"/><path d="M22 9v8"/>',
  '主板': '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h4M9 13h4M16 8v3M16 14v3"/>',
  'CPU': '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  '温度': '<path d="M14 14.76V5a2 2 0 1 0-4 0v9.76a4 4 0 1 0 4 0z"/>',
};
const PART_BADGE = { '内存': 'blue', '硬盘': 'warn', '显卡': 'warn', '主板': 'danger', 'CPU': 'off', '温度': 'danger' };
