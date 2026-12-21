/* vCenter 只读清单。页面只读取已保存的状态和快照，不触发采集。 */
function renderVcenterView() {
  if (!canPerm('settings.edit')) { renderNoPerm('vCenter'); return; }
  setTitle('vCenter', '虚拟化资源清单 · 资产关联 · 同步日志');

  const tabs = ['概览', '虚拟机', 'ESXi', '存储', '资产关联', '同步日志'];
  const html = value => esc(String(value == null || value === '' ? '—' : value));
  const stamp = ms => Number.isFinite(ms) && Number.isFinite(new Date(ms).getTime());
  const clock = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  });
  const time = ms => stamp(ms) ? clock.format(ms) : '—';
  const size = (value, unit) => Number.isFinite(value) ? value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' ' + unit : '—';
  const online = value => value === true ? '在线' : value === false ? '离线' : '未知';
  const resourceLabels = new Map([
    ['poweredOn', '已开机'], ['poweredOff', '已关机'], ['suspended', '已挂起'],
    ['connected', '已连接'], ['disconnected', '已断开'], ['notResponding', '无响应'],
    ['guestToolsRunning', '运行中'], ['guestToolsNotRunning', '未运行'], ['guestToolsExecutingScripts', '正在执行脚本'],
    ['toolsNotInstalled', '未安装'], ['toolsNotRunning', '未运行'], ['toolsOld', '版本过旧'], ['toolsOk', '正常']
  ]);
  const resourceState = code => resourceLabels.get(code) || code;
  const statusInfo = code => {
    switch (code) {
      case 'untrusted': return ['证书不受信任 · 同步已阻止', 'bad', '请管理员核对 vCenter 主机名、证书有效期和签发链，确认来源后在 192.168.2.7 的同步服务配置信任的 CA，或更换为受信任的证书。请勿跳过证书验证。'];
      case 'error': return ['同步失败', 'bad', '请查看同步日志，检查采集端到 vCenter 的网络连接和读取权限。'];
      case 'unconfigured': return ['证书已验证 · 等待只读账号', 'warn', '请为 hwasset@vsphere.local 配置目标数据中心的只读权限，再由管理员在 192.168.2.7 的终端执行 hwasset-vcenter-bind。无需在虚拟机上操作。'];
      case 'pending': return ['等待同步', 'warn', '请等待采集任务完成后刷新页面。'];
      case 'ok': return ['检查正常', 'good', ''];
      default: return [code || '状态未知', 'warn', ''];
    }
  };

  $('#view').innerHTML = `
    <div id="vcPage">
      <style>
        #vcPage { --vc-accent:var(--primary,#3575d3); color:var(--text); font-size:13px; min-width:0 }
        #vcPage .toolbar { flex-wrap:wrap; gap:8px }
        #vcPage .vc-note { font-size:12px; color:var(--muted); line-height:1.7 }
        #vcPage .card { min-width:0; margin-bottom:14px; overflow:hidden }
        #vcPage .vc-status { border-left:4px solid var(--vc-signal); padding:14px 16px; line-height:1.7; overflow-wrap:anywhere }
        #vcPage .good { --vc-signal:var(--success,#15956c) }
        #vcPage .warn { --vc-signal:var(--warning,#c88717) }
        #vcPage .bad { --vc-signal:var(--danger,#d34b49) }
        #vcPage .vc-dot { display:inline-block; width:8px; height:8px; border-radius:50%; background:var(--vc-signal); margin-right:7px }
        #vcPage .vc-row { display:flex; flex-wrap:wrap; gap:4px 18px; align-items:center }
        #vcPage .vc-status .vc-row { margin-top:6px; padding-top:8px; border-top:1px solid var(--line) }
        #vcPage .vc-error:not(:empty) { border-left:4px solid var(--danger,#d34b49); background:var(--panel); padding:12px; margin-bottom:12px; overflow-wrap:anywhere }
        #vcPage .vc-tabs { display:grid; grid-template-columns:repeat(6,minmax(0,1fr)); gap:4px; margin:0 0 14px; border-bottom:1px solid var(--line) }
        #vcPage [role=tab] { padding:10px 0; border:none; background:transparent; color:var(--muted); font:inherit; cursor:pointer; border-bottom:3px solid transparent }
        #vcPage [role=tab]:hover { background:var(--panel-2); color:var(--text) }
        #vcPage [role=tab][aria-selected=true] { border-bottom-color:var(--vc-accent); font-weight:600; color:var(--text) }
        #vcPage .vc-metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px }
        #vcPage .vc-metric { padding:12px 15px }
        #vcPage .vc-metric strong { display:block; font-size:23px; margin:4px 0; font-variant-numeric:tabular-nums }
        #vcPage .vc-heading { padding:13px 15px; gap:4px 10px }
        #vcPage .vc-empty { padding:22px 14px; text-align:center; color:var(--muted); border-top:1px solid var(--line) }
        #vcPage .table-scroll { overflow:auto; max-width:100% }
        #vcPage .user-table { width:100%; font-size:13px; font-variant-numeric:tabular-nums }
        #vcPage .user-table th, #vcPage .user-table td { white-space:nowrap; max-width:none; text-align:left }
        #vcPage .user-table td:first-child { font-weight:600 }
        #vcPage .user-table td.vc-wrap { min-width:12em; max-width:36em; white-space:normal; overflow-wrap:anywhere; line-height:1.6 }
        #vcPage .vc-search { box-sizing:border-box; width:100%; font:inherit; padding:9px 12px; border-radius:8px; border:1px solid var(--line); color:var(--text); background:var(--panel); margin-bottom:12px }
        @media(max-width:760px) {
          #vcPage .vc-tabs { grid-template-columns:repeat(3,minmax(0,1fr)) }
          #vcPage .vc-metrics { grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; margin-bottom:12px }
          #vcPage .vc-metric { margin-bottom:0; padding:10px }
          #vcPage .vc-status { padding:12px }
        }
      </style>
      <div class="toolbar">
        <span class="toolbar-count">只读视图</span><span class="vc-note">刷新仅读取已有数据，不触发同步</span>
        <div class="spacer"></div>
        <button type="button" class="btn btn-sm" id="vcRefresh">立即刷新</button>
      </div>
      <div id="vcError" class="vc-error" role="alert"></div>
      <div id="vcStatus" role="status"></div>
      <div class="vc-tabs" role="tablist" aria-label="vCenter 视图">
        ${tabs.map((label, i) => `<button type="button" role="tab" id="vcTab${i}" aria-controls="vcPanel" aria-selected="${i === 0}" tabindex="${i ? -1 : 0}">${html(label)}</button>`).join('')}
      </div>
      <div id="vcPanel" role="tabpanel" tabindex="0" aria-labelledby="vcTab0">正在读取数据…</div>
    </div>`;

  const page = $('#vcPage');
  const panel = $('#vcPanel');
  const refresh = $('#vcRefresh');
  const buttons = page.querySelectorAll('[role=tab]');
  const current = () => state.route.name === 'vcenter' && $('#vcPage') === page;
  let active = 0;
  let data = null;
  let query = '';

  function renderStatus() {
    const s = data.status;
    const [title, tone, advice] = statusInfo(s.state);
    const snapshot = !data.hasSnapshot ? '尚无成功快照，资源数量未知'
      : data.stale ? '快照已过期，仅供参考'
      : s.state !== 'ok' ? '显示上次成功快照，非实时数据' : '显示最近成功快照';
    $('#vcStatus').innerHTML = `<div class="card vc-status ${tone}">
      <strong><span class="vc-dot"></span>${html(title)}</strong>
      ${s.message ? `<div>${html(s.message)}</div>` : ''}
      ${advice ? `<div>${html(advice)}</div>` : ''}
      <div class="vc-row">
        <b>${html(snapshot)}</b>
        <span class="vc-note">最近检查：${html(time(s.checkedAt))}</span>
        <span class="vc-note">最近成功：${data.hasSnapshot ? html(time(data.lastSuccess)) : '暂无'}</span>
        ${stamp(s.expiresAt) ? `<span class="vc-note">证书到期：${html(time(s.expiresAt))}</span>` : ''}
      </div>
    </div>`;
  }

  // 表格的列函数只返回原始文本；所有单元格统一在此转义。
  function table(title, columns, rows, empty, wrap = []) {
    return `<section class="card">
      <div class="vc-heading vc-row"><b>${html(title)}</b>${rows.length ? `<span class="vc-note">${html(rows.length)} 条</span>` : ''}</div>
      ${!rows.length ? `<div class="vc-empty">${html(empty)}</div>` : `
        <div class="table-scroll" tabindex="0"><table class="user-table" aria-label="${html(title)}">
          <thead><tr>${columns.map(([label]) => `<th scope="col">${html(label)}</th>`).join('')}</tr></thead>
          <tbody>${rows.map(row => `<tr>${columns.map(([, field], i) => {
            const value = typeof field === 'function' ? field(row) : row[field];
            return `<td${wrap.includes(i) ? ' class="vc-wrap"' : ''}>${html(value)}</td>`;
          }).join('')}</tr>`).join('')}</tbody>
        </table></div>`}
    </section>`;
  }

  function tracking() {
    return table('重点跟踪 · 002 / 008 / 011', [
      ['名称', 'name'], ['跟踪状态', 'status'], ['IP 地址', 'ip'], ['资产状态', t => online(t.online)],
      ['关联结果', 'match'], ['最后记录', t => time(t.last)]
    ], data.targets, '暂无 002、008、011 的跟踪记录。', [4]) + table('资产冲突列表', [
      ['ID 前缀', 'idPrefix'], ['名称', 'name'], ['冲突对象', 'other'], ['原因', 'reason'],
      ['首次发现', c => time(c.first)], ['最近发现', c => time(c.last)], ['次数', 'count']
    ], data.conflicts, '暂无已记录的资产冲突。', [3]);
  }

  function overview() {
    const metrics = [['虚拟机', data.vms], ['ESXi 主机', data.hosts], ['数据存储', data.datastores], ['资产冲突', data.conflicts]];
    return `<div class="vc-metrics">${metrics.map(([label, rows], i) => {
      const known = i === 3 || data.hasSnapshot;
      const source = i === 3 ? '冲突记录' : !known ? '等待首次同步' : data.stale ? '过期快照' : '最近成功快照';
      return `<div class="card vc-metric">${html(label)}<strong>${known ? html(rows.length) : '—'}</strong><span class="vc-note">${html(source)}</span></div>`;
    }).join('')}</div>` + tracking();
  }

  function inventory(title, columns, rows, wrap) {
    const empty = !data.hasSnapshot ? '尚无成功快照，暂时无法显示清单。'
      : query.trim() ? '未找到匹配的记录，请更换关键词。' : '最近成功快照中没有相关记录。';
    const term = query.trim().toLowerCase();
    const filtered = !data.hasSnapshot ? [] : !term ? rows : rows.filter(row =>
      Object.values(row).some(value => value != null && String(value).toLowerCase().includes(term)));
    return table(title, columns, filtered, empty, wrap);
  }

  function vmTable() {
    const identity = [['虚拟机', 'name'], ['客户机名称', 'guestName'], ['IP 地址', 'ip'], ['MAC 地址', 'mac']];
    const association = [['关联结果', 'match'], ['资产状态', vm => online(vm.assetOnline)]];
    const uuid = [['实例 UUID', 'instanceUuid'], ['BIOS UUID', 'biosUuid']];
    if (active === 4) return inventory('虚拟机与资产关联', [...identity, ...association, ...uuid], data.vms, [4]);
    return inventory('虚拟机清单', [
      ['虚拟机', 'name'], ['电源状态', vm => resourceState(vm.power)], ['ESXi 主机', 'host'],
      ['vCPU', 'cpu'], ['内存', vm => size(vm.memoryMB, 'MB')],
      ['VMware Tools', vm => resourceState(vm.tools)], ...identity.slice(1), ...association, ...uuid
    ], data.vms, [9]);
  }

  function renderPanel() {
    panel.setAttribute('aria-labelledby', 'vcTab' + active);
    if (!data) return;
    switch (active) {
      case 0: panel.innerHTML = overview(); break;
      case 1:
      case 4: {
        const searchable = data.hasSnapshot && data.vms.length;
        panel.innerHTML = (searchable ? '<input class="vc-search" type="search" aria-label="搜索虚拟机" placeholder="搜索名称、IP、MAC、UUID 或关联结果">' : '') +
          `<div id="vcVMs">${vmTable()}</div>` + (active === 4 ? tracking() : '');
        const input = panel.querySelector('input');
        if (input) {
          input.value = query;
          input.addEventListener('input', () => {
            query = input.value;
            $('#vcVMs').innerHTML = vmTable();
          });
        }
        break;
      }
      case 2:
        panel.innerHTML = inventory('ESXi 主机', [
          ['主机名称', 'name'], ['集群', 'cluster'], ['状态', h => resourceState(h.state)],
          ['CPU', 'cpu'], ['内存', h => size(h.memoryMB, 'MB')]
        ], data.hosts);
        break;
      case 3:
        panel.innerHTML = inventory('数据存储', [
          ['名称', 'name'], ['类型', 'type'], ['总容量', d => size(d.capacityGB, 'GB')], ['可用容量', d => size(d.freeGB, 'GB')],
          ['使用率', d => Number.isFinite(d.capacityGB) && d.capacityGB > 0 && Number.isFinite(d.freeGB) && d.freeGB >= 0 && d.freeGB <= d.capacityGB
            ? ((1 - d.freeGB / d.capacityGB) * 100).toFixed(1) + '%' : '—']
        ], data.datastores);
        break;
      case 5:
        panel.innerHTML = table('同步日志', [
          ['检查时间', log => time(log.checkedAt)], ['状态', log => statusInfo(log.state)[0]], ['详情', 'message']
        ], data.logs, '暂无同步日志。', [2]);
        break;
    }
  }

  buttons.forEach((button, index) => {
    button.addEventListener('click', () => {
      if (active === index) return;
      active = index;
      query = '';
      buttons.forEach((tab, i) => {
        tab.tabIndex = i === active ? 0 : -1;
        tab.setAttribute('aria-selected', String(i === active));
      });
      renderPanel();
    });
    button.addEventListener('keydown', event => {
      const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
      if (!Number.isInteger(next)) return;
      event.preventDefault();
      buttons[next].focus();
      buttons[next].click();
    });
  });

  async function load() {
    if (!current() || refresh.disabled) return;
    refresh.disabled = true;
    refresh.textContent = '正在刷新…';
    page.setAttribute('aria-busy', 'true');
    try {
      const result = await api('/api/vcenter/overview');
      if (!current()) return;
      if (!result || !result.ok || !result.status) throw new Error('未获取到有效的 vCenter 状态');
      const hasSnapshot = stamp(result.lastSuccess);
      const required = ['targets', 'conflicts', 'logs'];
      if (hasSnapshot) required.push('vms', 'hosts', 'datastores');
      if (!required.every(key => Array.isArray(result[key]))) throw new Error('返回的清单数据不完整');
      const logs = result.logs.slice().sort((a, b) => b.checkedAt - a.checkedAt);
      data = { ...result, hasSnapshot, logs };
      $('#vcError').textContent = '';
      renderStatus();
      renderPanel();
    } catch (error) {
      if (!current()) return;
      $('#vcError').textContent = (data ? '刷新失败，以下仍为上次读取的数据。' : '读取失败，请稍后重试。') + (error && error.message || '');
      if (!data) panel.textContent = '暂无可显示的数据，请点击「立即刷新」重试。';
    } finally {
      refresh.disabled = false;
      refresh.textContent = '立即刷新';
      page.setAttribute('aria-busy', 'false');
    }
  }
  refresh.addEventListener('click', load);
  return load();
}
