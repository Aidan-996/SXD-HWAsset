/* ==================================================================
 *  八、打印机设备（打印计数 / 月度统计 / 耗材进销存）
 * ================================================================== */
const CONS_CATS = ['碳粉', '显影仓', '套鼓', '其他'];
const CONS_COLORS = { '黑': '#1f2937', '红': '#dc2626', '黄': '#ca8a04', '蓝': '#2563eb' };
let PRINTER_CACHE = [];

function renderConsumablesView() {
  setTitle('打印机设备');
  if (!state.consSearch) state.consSearch = '';
  const tab = state.consTab || 'print';

  $('#view').innerHTML = `
    <div class="dev-tabs" style="margin-bottom:14px">
      <button class="chip ${tab === 'print' ? 'active' : ''}" data-ctab="print">${ico('monitor', 14)} 打印计数与月报</button>
      <button class="chip ${tab === 'stock' ? 'active' : ''}" data-ctab="stock">${ico('bag', 14)} 耗材进销存</button>
    </div>
    <div id="consPanel"></div>`;

  $$('#view [data-ctab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.consTab = btn.dataset.ctab;
      renderConsumablesView();
    });
  });

  if (tab === 'print') renderPrinterPanel();
  else renderStockPanel();
}

/* ---------------------------- 打印计数与月报 ---------------------------- */
function renderPrinterPanel() {
  const rows = PRINTER_CACHE;
  const canEdit = canPerm('printer.manage');

  $('#consPanel').innerHTML = `
    <div class="filter-card card">
      <div class="filter-row">
        <div class="toolbar-count">共 <b>${rows.length}</b> 台打印机 · 型号 柯美 bizhub C368</div>
        <div class="spacer"></div>
        ${canEdit ? `<button class="qbtn primary" id="prAddBtn">${ico('plus', 15)} 新增打印机</button>` : ''}
        <button class="qbtn success" id="prPollAll">${ico('download', 15)} 全部读取计数</button>
      </div>
    </div>
    <div class="kpis" id="prKpis">
      <div class="kpi blue"><div class="kpi-top"><span class="kpi-ico">${ico('monitor', 18)}</span><span class="kpi-name">打印机数量</span></div><div class="kpi-value" id="pk-count">…</div><div class="kpi-foot">已接入 SNMP 读取</div></div>
      <div class="kpi"><div class="kpi-top"><span class="kpi-ico">${ico('print', 18)}</span><span class="kpi-name">本月黑白打印</span></div><div class="kpi-value" id="pk-bw">…</div><div class="kpi-foot">页 · 实时累计</div></div>
      <div class="kpi warn"><div class="kpi-top"><span class="kpi-ico">${ico('warn', 18)}</span><span class="kpi-name">本月彩色打印</span></div><div class="kpi-value" id="pk-color">…</div><div class="kpi-foot">页 · 实时累计</div></div>
      <div class="kpi green"><div class="kpi-top"><span class="kpi-ico">${ico('coin', 18)}</span><span class="kpi-name">本月合计</span></div><div class="kpi-value" id="pk-total">…</div><div class="kpi-foot">黑白 + 彩色</div></div>
    </div>
    <div class="card table-card">
      <div class="table-scroll">
        <table>
          <thead><tr>
            <th>打印机</th><th>IP 地址</th><th>部门 / 位置</th><th>黑白计数</th><th>彩色计数</th><th>合计</th><th>扫描数</th><th>最近读取</th><th>状态</th><th>操作</th>
          </tr></thead>
          <tbody id="prRows">${printerRowsHtml(rows)}</tbody>
        </table>
      </div>
    </div>
    <div class="card" style="margin-top:14px">
      <div class="filter-row" style="padding:14px 16px 0">
        <h3 style="margin:0;font-size:15px">月度打印统计</h3>
        <div class="spacer"></div>
        <select class="fsel" id="pmSelect" style="max-width:130px"></select>
        <a class="qbtn" id="pmExport" href="#">${ico('excel', 15)} 导出月报</a>
        <button class="qbtn" id="pmRefresh">刷新</button>
      </div>
      <p style="margin:6px 16px 0;font-size:12px;color:var(--muted-2)">每月 1 号自动统计上个月每台打印机的黑白 / 彩色打印量（按计数器差值），并可通过邮件推送月报。</p>
      <div class="table-scroll" style="padding-bottom:8px">
        <table>
          <thead><tr>
            <th>打印机</th><th>部门 / 位置</th><th>黑白(页)</th><th>彩色(页)</th><th>合计(页)</th><th>扫描(页)</th><th>统计区间</th>
          </tr></thead>
          <tbody id="pmRows"><tr><td colspan="7"><div class="empty"><h4>加载中…</h4></div></td></tr></tbody>
        </table>
      </div>
    </div>`;

  $('#prAddBtn') && $('#prAddBtn').addEventListener('click', () => openPrinterModal(null));
  $('#prPollAll').addEventListener('click', pollAllPrinters);
  $('#pmRefresh').addEventListener('click', loadPrinters);
  $('#pmExport').addEventListener('click', (e) => {
    e.preventDefault();
    window.open('/api/printers/monthly/export?ym=' + encodeURIComponent($('#pmSelect').value || 'current'));
  });

  loadPrinters();
}

function printerRowsHtml(rows) {
  if (!rows.length) return '<tr><td colspan="10"><div class="empty"><h4>还没有打印机</h4><p>点击「新增打印机」录入名称与 IP（柯美 C368 出厂开启 SNMP，团体名默认 public），即可实时读取打印页数</p></div></td></tr>';
  return rows.map((p) => {
    const s = p.latest;
    const fmt = (v) => (Number.isFinite(v) && v > 0 ? v.toLocaleString('zh-CN') : '—');
    return `<tr data-pid="${esc(p.id)}">
      <td><b>${esc(p.name)}</b><div style="font-size:11.5px;color:var(--muted-2)">${esc(p.model || '')}</div></td>
      <td class="mono">${esc(p.ip)}</td>
      <td style="font-size:12.5px">${esc(p.department || '—')}<div style="font-size:11.5px;color:var(--muted-2)">${esc(p.location || '')}</div></td>
      <td class="mono" style="font-weight:600">${s ? fmt(s.bw) : '—'}</td>
      <td class="mono" style="font-weight:600;color:var(--warn,#d97706)">${s ? fmt(s.color) : '—'}</td>
      <td class="mono" style="font-weight:700">${s ? fmt(s.total) : '—'}</td>
      <td class="mono">${s ? fmt(s.scans) : '—'}</td>
      <td style="font-size:12px;color:var(--muted-2);white-space:nowrap">${s ? timeAgo(s.ts) : '从未读取'}${s && s.source === 'manual' ? ' <span class="badge off">手动</span>' : ''}</td>
      <td><span class="badge ${p.reachable ? 'on' : 'off'}"><i class="dot ${p.reachable ? 'on' : 'off'}"></i>${p.reachable ? '可读取' : '未连接'}</span></td>
      <td class="c-ops" onclick="event.stopPropagation()">
        <div class="row-ops">
          <button class="rbtn primary" data-pop="poll">读取</button>
          ${canPerm('printer.manage') ? `
            <button class="rbtn" data-pop="manual">手动录入</button>
            <button class="rbtn" data-pop="edit">编辑</button>
            <button class="rbtn danger" data-pop="del">删除</button>` : ''}
        </div>
      </td>
    </tr>`;
  }).join('');
}

function bindPrinterRows() {
  $$('#prRows tr[data-pid]').forEach((tr) => {
    const id = tr.dataset.pid;
    const p = () => PRINTER_CACHE.find((x) => x.id === id);
    tr.querySelectorAll('[data-pop]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const op = btn.dataset.pop;
        const row = p();
        if (!row) return;
        if (op === 'poll') {
          btn.disabled = true; btn.textContent = '读取中…';
          try {
            const r = await api('/api/printers/' + encodeURIComponent(id) + '/poll', { method: 'POST' });
            toast('读取成功：黑白 ' + r.snapshot.bw + ' / 彩色 ' + r.snapshot.color + ' / 合计 ' + r.snapshot.total);
            loadPrinters();
          } catch (e) { toast('❌ ' + e.message, 6000); btn.disabled = false; btn.textContent = '读取'; }
          return;
        }
        if (op === 'edit') return openPrinterModal(row);
        if (op === 'manual') return openPrinterManual(row);
        if (op === 'del') {
          if (!confirm('确定删除打印机「' + row.name + '」吗？其计数历史将一并删除。')) return;
          try {
            await api('/api/printers/' + encodeURIComponent(id), { method: 'DELETE' });
            toast('已删除'); loadPrinters();
          } catch (e) { toast(e.message); }
        }
      });
    });
  });
}

async function pollAllPrinters() {
  const btn = $('#prPollAll');
  btn.disabled = true; const old = btn.innerHTML; btn.textContent = '正在逐台读取…';
  try {
    const r = await api('/api/printers/poll-all', { method: 'POST' });
    const okN = r.results.filter((x) => x.ok).length;
    toast(okN === r.results.length ? '✅ 全部读取完成（' + okN + ' 台）' : '读取完成：成功 ' + okN + ' 台 / 失败 ' + (r.results.length - okN) + ' 台', 6000);
  } catch (e) { toast(e.message); }
  btn.disabled = false; btn.innerHTML = old;
  loadPrinters();
}

async function loadPrinters() {
  try {
    const [pr, mo] = await Promise.all([api('/api/printers'), api('/api/printers/months')]);
    PRINTER_CACHE = pr.rows || [];
    PRINTER_MONTHS = mo;
    const tb = $('#prRows');
    if (tb) tb.innerHTML = printerRowsHtml(PRINTER_CACHE);
    bindPrinterRows();
    bindMonths();
    loadMonthly();
  } catch (e) { toast(e.message); }
}

let PRINTER_MONTHS = null;

function bindMonths() {
  const sel = $('#pmSelect');
  if (!sel || !PRINTER_MONTHS) return;
  const arch = new Set(PRINTER_MONTHS.archived || []);
  sel.innerHTML = (PRINTER_MONTHS.months || []).map((m) =>
    '<option value="' + m + '">' + m + (arch.has(m) ? '（已归档）' : '') + '</option>').join('');
  if (!sel.dataset.inited) {
    sel.dataset.inited = '1';
    sel.addEventListener('change', loadMonthly);
  }
}

async function loadMonthly() {
  const sel = $('#pmSelect');
  if (!sel) return;
  const ym = sel.value;
  if (!ym) return;
  $('#pmExport').href = '/api/printers/monthly/export?ym=' + encodeURIComponent(ym);
  try {
    const r = await api('/api/printers/monthly?ym=' + encodeURIComponent(ym));
    const rows = r.rows || [];
    $('#pk-count').textContent = PRINTER_CACHE.length;
    $('#pk-bw').textContent = r.sum ? r.sum.bw.toLocaleString('zh-CN') : '0';
    $('#pk-color').textContent = r.sum ? r.sum.color.toLocaleString('zh-CN') : '0';
    $('#pk-total').textContent = r.sum ? r.sum.total.toLocaleString('zh-CN') : '0';
    const range = r.archived ? '已归档' : '实时统计（进行中）';
    $('#pmRows').innerHTML = rows.length ? rows.map((x) => `<tr>
      <td><b>${esc(x.name)}</b></td>
      <td style="font-size:12.5px">${esc(x.department || '—')}<div style="font-size:11.5px;color:var(--muted-2)">${esc(x.location || '')}</div></td>
      <td class="mono" style="font-weight:600">${x.bw === null ? '—' : x.bw.toLocaleString('zh-CN')}</td>
      <td class="mono" style="font-weight:600;color:var(--warn,#d97706)">${x.color === null ? '—' : x.color.toLocaleString('zh-CN')}</td>
      <td class="mono" style="font-weight:700">${x.total === null ? '—' : x.total.toLocaleString('zh-CN')}</td>
      <td class="mono">${x.scans ? x.scans.toLocaleString('zh-CN') : '—'}</td>
      <td style="font-size:12px;color:var(--muted-2)">${range}${x.partial ? ' <span class="badge warn">数据不全</span>' : ''}</td>
    </tr>`).join('')
      : '<tr><td colspan="7"><div class="empty"><h4>本月还没有打印机数据</h4><p>点击「全部读取计数」采集一次，或等自动定时采集</p></div></td></tr>';
  } catch (e) {
    $('#pmRows').innerHTML = '<tr><td colspan="7"><div class="empty"><h4>加载失败</h4><p>' + esc(e.message) + '</p></div></td></tr>';
  }
}

function openPrinterModal(row) {
  const isEdit = !!row;
  openSheet({
    title: isEdit ? '编辑打印机' : '新增打印机',
    sub: isEdit ? row.name + ' · ' + row.ip : '录入柯美 C368 等 SNMP 打印机，自动读取黑白 / 彩色打印页数',
    maxWidth: '560px',
    body: `
      <div class="form-grid">
        <div class="field"><label>名称 <em>*</em></label><input id="p-name" value="${esc(row && row.name || '')}" placeholder="如 二楼财务打印机" maxlength="60"></div>
        <div class="field"><label>型号</label><input id="p-model" value="${esc(row && row.model || '柯美 bizhub C368')}" maxlength="60"></div>
        <div class="field"><label>IP 地址 <em>*</em></label><input id="p-ip" class="mono" value="${esc(row && row.ip || '')}" placeholder="如 192.168.188.200" maxlength="60"></div>
        <div class="field"><label>SNMP 团体名</label><input id="p-community" class="mono" value="${esc(row && row.community || 'public')}" maxlength="40"></div>
        <div class="field"><label>部门</label><input id="p-dept" value="${esc(row && row.department || '')}" maxlength="40"></div>
        <div class="field"><label>位置</label><input id="p-loc" value="${esc(row && row.location || '')}" maxlength="60"></div>
        <div class="field full"><label>备注</label><input id="p-note" value="${esc(row && row.note || '')}" maxlength="200"></div>
      </div>
      <p style="font-size:12px;color:var(--muted-2);margin:8px 0 0">提示：打印机需与服务器在同一网络并开启 SNMP（C368 默认开启）；如网络限制 SNMP，可用「手动录入」按打印机面板计数抄数。</p>
      <div class="form-err" id="p-err"></div>`,
    foot: `<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="p-save">保存</button>`,
    onMount(root) {
      $('#p-save', root).addEventListener('click', async () => {
        const body = {
          name: $('#p-name', root).value.trim(),
          model: $('#p-model', root).value.trim(),
          ip: $('#p-ip', root).value.trim(),
          community: $('#p-community', root).value.trim() || 'public',
          department: $('#p-dept', root).value.trim(),
          location: $('#p-loc', root).value.trim(),
          note: $('#p-note', root).value.trim(),
        };
        if (!body.name) { $('#p-err', root).textContent = '请填写打印机名称'; return; }
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(body.ip) && !/^[a-z0-9.-]+$/i.test(body.ip)) { $('#p-err', root).textContent = 'IP 地址格式不正确'; return; }
        try {
          if (isEdit) await api('/api/printers/' + encodeURIComponent(row.id), { method: 'PATCH', body: JSON.stringify(body) });
          else await api('/api/printers', { method: 'POST', body: JSON.stringify(body) });
          closeSheet();
          toast('已保存');
          loadPrinters();
        } catch (e) { $('#p-err', root).textContent = e.message; }
      });
    },
  });
}

function openPrinterManual(row) {
  openSheet({
    title: '手动录入打印计数',
    sub: row.name + ' · ' + row.ip + '（按打印机面板「计数器」抄数）',
    maxWidth: '420px',
    body: `
      <div class="form-grid">
        <div class="field"><label>黑白计数（累计）</label><input id="m-bw" type="number" min="0" step="1" placeholder="如 123456"></div>
        <div class="field"><label>彩色计数（累计）</label><input id="m-color" type="number" min="0" step="1" placeholder="如 23456"></div>
        <div class="field full"><label>总计页数（累计，可留空）</label><input id="m-total" type="number" min="0" step="1"></div>
      </div>
      <p style="font-size:12px;color:var(--muted-2);margin:8px 0 0">填写打印机面板显示的累计值，系统按两次录入差值计算月度用量。</p>
      <div class="form-err" id="m-err"></div>`,
    foot: `<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="m-save">保存</button>`,
    onMount(root) {
      $('#m-save', root).addEventListener('click', async () => {
        try {
          await api('/api/printers/' + encodeURIComponent(row.id) + '/manual', {
            method: 'POST',
            body: JSON.stringify({ bw: Number($('#m-bw', root).value) || 0, color: Number($('#m-color', root).value) || 0, total: Number($('#m-total', root).value) || 0 }),
          });
          closeSheet();
          toast('已录入');
          loadPrinters();
        } catch (e) { $('#m-err', root).textContent = e.message; }
      });
    },
  });
}

/* ---------------------------- 耗材进销存 ---------------------------- */
function renderStockPanel() {
  const rows = CONS_CACHE;

  $('#consPanel').innerHTML = `
    <div class="filter-card card">
      <div class="filter-row">
        <div class="search" style="max-width:260px">
          ${ico('search', 16)}
          <input id="consSearch" placeholder="搜索名称 / 品牌 / 型号 / 部门" value="${esc(state.consSearch)}">
        </div>
        <select class="fsel" id="consCatSel" style="max-width:120px">
          <option value="">全部类别</option>
          ${CONS_CATS.map((c) => `<option value="${c}">${c}</option>`).join('')}
        </select>
        <div class="spacer"></div>
        <div class="toolbar-count">共 <span id="consCount">${rows.length}</span> 项 · 低库存 <b style="color:var(--danger)">${rows.filter(lowStock).length}</b> 项</div>
      </div>
      <div class="filter-row ops">
        <div class="spacer"></div>
        <a class="qbtn" href="/api/consumables/export">${ico('excel', 15)} 导出Excel清单</a>
        <a class="qbtn" href="#/forms" onclick="sessionStorage.setItem('loanTab','cons')">${ico('sign', 15)} 领用借出记录</a>
        ${canPerm('printer.manage') ? `
          <button class="qbtn" id="consPresetBtn">${ico('print', 15)} 一键建立柯美C368耗材</button>
          <button class="qbtn success" id="consScanBtn">${ico('scan', 15)} 扫描填充</button>
          <button class="qbtn primary" id="consAddBtn">${ico('plus', 15)} 新增耗材</button>` : ''}
      </div>
    </div>

    <div class="card table-card">
      <div class="table-scroll">
        <table>
          <thead><tr>
            <th>耗材名称</th><th>类别 / 颜色</th><th>品牌</th><th>型号</th><th>单位</th><th>数量（库存 / 告警）</th>
            <th>单价(元)</th><th>金额(元)</th><th>使用部门</th><th>入库/购入日期</th><th>备注</th><th>操作</th>
          </tr></thead>
          <tbody id="consRows">${consRowsHtml(rows)}</tbody>
        </table>
      </div>
    </div>
  `;

  const catSel = $('#consCatSel');
  if (state.consCat) catSel.value = state.consCat;
  catSel.addEventListener('change', () => { state.consCat = catSel.value; drawConsRows(); });

  api('/api/consumables').then((r) => {
    CONS_CACHE = r.rows || [];
    drawConsRows();
    bindConsRows();
  }).catch(() => {});

  const si = $('#consSearch');
  si.addEventListener('input', (e) => {
    state.consSearch = e.target.value;
    drawConsRows();
    bindConsRows();
  });
  const add = $('#consAddBtn');
  if (add) add.addEventListener('click', () => openConsModal(null));
  const preset = $('#consPresetBtn');
  if (preset) preset.addEventListener('click', createC368Preset);
  const scan = $('#consScanBtn');
  if (scan) scan.addEventListener('click', openConsScan);
  bindConsRows();
}

function consFilter() {
  const q = (state.consSearch || '').trim().toLowerCase();
  const cat = state.consCat || '';
  const rows = CONS_CACHE.filter((c) => (!cat || (c.category || '其他') === cat)
    && (!q || [c.name, c.brand, c.model, c.dept].join(' ').toLowerCase().includes(q)));
  // 同类耗材放一起：类别（碳粉→显影仓→套鼓→其他）→ 颜色（黑→红→黄→蓝）→ 名称
  const catOrd = (c) => { const i = CONS_CATS.indexOf(c.category || '其他'); return i === -1 ? CONS_CATS.length : i; };
  const colorOrd = (c) => { const i = ['黑', '红', '黄', '蓝'].indexOf(c.color); return i === -1 ? 9 : i; };
  rows.sort((a, b) => catOrd(a) - catOrd(b) || colorOrd(a) - colorOrd(b) || String(a.name).localeCompare(String(b.name), 'zh'));
  return rows;
}

function drawConsRows() {
  const tb = $('#consRows');
  if (!tb) return;
  const rows = consFilter();
  const cnt = $('#consCount');
  if (cnt) cnt.textContent = rows.length;
  tb.innerHTML = consRowsHtml(rows);
  bindConsRows();
}

async function createC368Preset() {
  if (!confirm('一键建立柯美 bizhub C368 耗材台账：碳粉 / 显影仓 / 套鼓 × 黑·红·黄·蓝 共 12 项（已存在的自动跳过）？')) return;
  try {
    const r = await api('/api/consumables/preset-c368', { method: 'POST' });
    toast('已建立 ' + (r.created || []).length + ' 项柯美C368耗材');
    const res = await api('/api/consumables');
    CONS_CACHE = res.rows || [];
    drawConsRows();
  } catch (e) { toast(e.message); }
}

function lowStock(c) { return Number(c.warnQty) > 0 && Number(c.qty) <= Number(c.warnQty); }

function consRowsHtml(rows) {
  if (!rows.length) return '<tr><td colspan="12"><div class="empty"><h4>还没有耗材</h4><p>点击右上角「新增耗材」建立耗材台账，或用「一键建立柯美C368耗材」快速创建 12 项打印机耗材</p></td></tr></div>';
  return rows.map((c) => {
    const amount = (Number(c.price) || 0) * (Number(c.qty) || 0);
    const low = lowStock(c);
    const colorDot = c.color && CONS_COLORS[c.color]
      ? `<i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${CONS_COLORS[c.color]};margin-right:5px;vertical-align:-1px"></i>${esc(c.color)}`
      : '—';
    return `<tr data-cid="${esc(c.id)}">
      <td><b>${esc(c.name)}</b></td>
      <td style="white-space:nowrap;min-width:104px">${esc(c.category || '其他')} · ${colorDot}</td>
      <td>${esc(c.brand || '—')}</td>
      <td>${esc(c.model || '—')}</td>
      <td>${esc(c.unit || '个')}</td>
      <td><span class="mono" style="font-weight:600;color:${low ? 'var(--danger)' : 'inherit'}">${c.qty} / ${c.warnQty || 0}</span>${low ? ' <span class="badge danger">库存不足</span>' : ''}</td>
      <td class="mono">${c.price ? Number(c.price).toFixed(2) : '—'}</td>
      <td class="mono" style="font-weight:600">${amount.toFixed(2)}</td>
      <td>${esc(c.dept || '—')}</td>
      <td style="color:var(--muted)">${esc(c.inDate || '—')}</td>
      <td style="max-width:140px"><span style="display:block;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(c.note || '')}">${esc(c.note || '—')}</span></td>
      <td class="c-ops" onclick="event.stopPropagation()">
        <div class="row-ops">
          ${canPerm('printer.manage') ? `
            <button class="rbtn" data-cop="edit">编辑</button>
            <button class="rbtn primary" data-cop="take">领用借出</button>
            <button class="rbtn success" data-cop="restock">新增库存</button>
            <button class="rbtn danger" data-cop="del">删除</button>` : '<span style="font-size:12px;color:var(--muted)">只读</span>'}
        </div>
      </td>
    </tr>`;
  }).join('');
}

function bindConsRows() {
  $$('#consRows tr[data-cid]').forEach((tr) => {
    const id = tr.dataset.cid;
    const c = () => CONS_CACHE.find((x) => x.id === id);
    tr.querySelectorAll('[data-cop]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const op = btn.dataset.cop;
        const row = c();
        if (!row) return;
        if (op === 'edit') return openConsModal(row);
        if (op === 'restock') return openConsRestock(row);
        if (op === 'take') return openConsTake(row);
        if (op === 'del') {
          if (!confirm('确定删除耗材「' + row.name + '」吗？')) return;
          try {
            await api('/api/consumables/' + encodeURIComponent(id), { method: 'DELETE' });
            toast('已删除');
            refreshCons();
          } catch (e) { toast(e.message); }
        }
      });
    });
  });
}

async function refreshCons() {
  const r = await api('/api/consumables');
  CONS_CACHE = r.rows || [];
  if (state.route.name === 'consumables') renderConsumablesView();
  if (state.route.name === 'forms') renderFormsView();
}

function openConsModal(row) {
  const isEdit = !!row;
  openSheet({
    title: isEdit ? '编辑耗材' : '新增耗材',
    sub: isEdit ? row.name : '建立耗材台账，领用时自动扣减库存',
    maxWidth: '600px',
    body: `
      <div class="form-grid">
        <div class="field"><label>耗材名称 <em>*</em></label><input id="c-name" value="${esc(row && row.name || '')}" placeholder="如 网线-超六类" maxlength="60"></div>
        <div class="field"><label>类别</label><select id="c-category">${CONS_CATS.map((x) => `<option value="${x}" ${(row && row.category || '其他') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
        <div class="field"><label>颜色</label><select id="c-color">${['黑', '红', '黄', '蓝', '无'].map((x) => `<option value="${x}" ${(row && row.color || '无') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
        <div class="field"><label>品牌</label><input id="c-brand" value="${esc(row && row.brand || '')}" maxlength="40"></div>
        <div class="field"><label>型号</label><input id="c-model" value="${esc(row && row.model || '')}" maxlength="60"></div>
        <div class="field"><label>单位</label><input id="c-unit" value="${esc(row && row.unit || '个')}" maxlength="10"></div>
        <div class="field"><label>数量</label><input id="c-qty" type="number" min="0" step="1" value="${row ? row.qty : 0}"></div>
        <div class="field"><label>告警库存</label><input id="c-warn" type="number" min="0" step="1" value="${row ? row.warnQty : 0}" placeholder="低于此数量提醒"></div>
        <div class="field"><label>单价（元）</label><input id="c-price" type="number" min="0" step="0.01" value="${row ? row.price : ''}"></div>
        <div class="field"><label>使用部门</label><input id="c-dept" value="${esc(row && row.dept || '')}" maxlength="40"></div>
        <div class="field"><label>入库 / 购入日期</label><input id="c-inDate" type="date" value="${esc(row && row.inDate || new Date().toISOString().slice(0, 10))}"></div>
        <div class="field full"><label>备注</label><input id="c-note" value="${esc(row && row.note || '')}" maxlength="200"></div>
      </div>
      <div class="form-err" id="c-err"></div>`,
    foot: `<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="c-save">保存</button>`,
    onMount(root) {
      $('#c-save', root).addEventListener('click', async () => {
        const body = {
          name: $('#c-name', root).value.trim(),
          category: $('#c-category', root).value,
          color: $('#c-color', root).value === '无' ? '' : $('#c-color', root).value,
          brand: $('#c-brand', root).value.trim(),
          model: $('#c-model', root).value.trim(),
          unit: $('#c-unit', root).value.trim() || '个',
          qty: Number($('#c-qty', root).value) || 0,
          warnQty: Number($('#c-warn', root).value) || 0,
          price: Number($('#c-price', root).value) || 0,
          dept: $('#c-dept', root).value.trim(),
          inDate: $('#c-inDate', root).value,
          note: $('#c-note', root).value.trim(),
        };
        if (!body.name) { $('#c-err', root).textContent = '请填写耗材名称'; return; }
        try {
          if (isEdit) await api('/api/consumables/' + encodeURIComponent(row.id), { method: 'PATCH', body: JSON.stringify(body) });
          else await api('/api/consumables', { method: 'POST', body: JSON.stringify(body) });
          closeSheet();
          toast('已保存');
          refreshCons();
        } catch (e) { $('#c-err', root).textContent = e.message; }
      });
    },
  });
}

function openConsRestock(row) {
  openSheet({
    title: '新增库存',
    sub: row.name + ' · 当前库存 ' + row.qty + ' ' + (row.unit || ''),
    maxWidth: '380px',
    body: `
      <div class="form-grid">
        <div class="field"><label>入库数量 <em>*</em></label><input id="r-qty" type="number" min="1" step="1" value="10"></div>
        <div class="field"><label>单价（元，可更新）</label><input id="r-price" type="number" min="0" step="0.01" value="${row.price || ''}"></div>
        <div class="field full"><label>入库日期</label><input id="r-date" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
      </div>
      <div class="form-err" id="r-err"></div>`,
    foot: `<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="r-save">确认入库</button>`,
    onMount(root) {
      $('#r-save', root).addEventListener('click', async () => {
        const add = Number($('#r-qty', root).value) || 0;
        if (add <= 0) { $('#r-err', root).textContent = '请填写入库数量'; return; }
        try {
          await api('/api/consumables/' + encodeURIComponent(row.id), {
            method: 'PATCH',
            body: JSON.stringify({ qty: row.qty + add, price: $('#r-price', root).value !== '' ? Number($('#r-price', root).value) : row.price, inDate: $('#r-date', root).value }),
          });
          closeSheet();
          toast('已入库 ' + add + ' ' + (row.unit || ''));
          refreshCons();
        } catch (e) { $('#r-err', root).textContent = e.message; }
      });
    },
  });
}

const CONS_TAKE_PURPOSES = ['日常办公打印', '财务凭证打印', '合同标书彩色打印', '部门批量印制', '更换用完耗材', '新机配套领用', '维修更换备件', '备用库存补充'];

function openConsTake(row) {
  openSheet({
    title: '耗材领用',
    sub: row.name + ' · 当前库存 ' + row.qty + ' ' + (row.unit || ''),
    maxWidth: '420px',
    body: `
      <div class="form-grid">
        <div class="field"><label>领用人 <em>*</em></label><input id="t-taker" value="${esc((state.user && state.user.name) || '')}" maxlength="40"></div>
        <div class="field"><label>部门</label><select id="t-dept">
          <option value="">未选择</option>
          ${optAll().departments.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}
        </select></div>
        <div class="field"><label>领用数量 <em>*</em></label><input id="t-qty" type="number" min="1" step="1" value="1"></div>
        <div class="field full"><label>领用用途</label><select id="t-purpose">
          ${CONS_TAKE_PURPOSES.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}
          <option value="__custom__">其他（手动填写）…</option>
        </select></div>
        <div class="field full" id="t-purpose-custom" style="display:none"><label>自定义用途 / 备注</label><input id="t-note" maxlength="200" placeholder="填写具体用途"></div>
      </div>
      <div class="form-err" id="tk-err"></div>`,
    foot: `<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="tk-save">确认领用</button>`,
    onMount(root) {
      const psel = $('#t-purpose', root);
      psel.addEventListener('change', () => {
        $('#t-purpose-custom', root).style.display = psel.value === '__custom__' ? '' : 'none';
      });
      $('#tk-save', root).addEventListener('click', async () => {
        const qty = Number($('#tk-qty', root).value) || 0;
        if (qty <= 0) { $('#tk-err', root).textContent = '请填写领用数量'; return; }
        try {
          await api('/api/consumables/' + encodeURIComponent(row.id) + '/take', {
            method: 'POST',
            body: JSON.stringify({
              qty,
              taker: $('#tk-taker', root).value.trim(),
              department: $('#tk-dept', root).value,
              note: psel.value === '__custom__' ? $('#tk-note', root).value.trim() : psel.value,
            }),
          });
          closeSheet();
          toast('领用成功，库存已扣减');
          refreshCons();
        } catch (e) { $('#tk-err', root).textContent = e.message; }
      });
    },
  });
}

/** 扫描填充：扫耗材条码自动填名称/品牌/型号 */
function openConsScan() {
  openSheet({
    title: '扫描填充',
    sub: '扫耗材包装条码，自动识别后补充信息入库',
    maxWidth: '520px',
    body: scanCardHtml('cs', '支持商品条码 EAN-13 / CODE-128 等') + `
      <div class="form-grid" style="margin-top:14px">
        <div class="field"><label>条码内容</label><input id="cs-code" placeholder="扫码后自动填入" maxlength="80"></div>
        <div class="field"><label>耗材名称 <em>*</em></label><input id="cs-name" maxlength="60"></div>
        <div class="field"><label>品牌</label><input id="cs-brand" maxlength="40"></div>
        <div class="field"><label>型号</label><input id="cs-model" maxlength="60"></div>
        <div class="field"><label>单位</label><input id="cs-unit" value="个" maxlength="10"></div>
        <div class="field"><label>数量</label><input id="cs-qty" type="number" min="1" step="1" value="1"></div>
        <div class="field"><label>单价（元）</label><input id="cs-price" type="number" min="0" step="0.01"></div>
      </div>
      <div class="form-err" id="cs-err"></div>`,
    foot: `<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="cs-save">保存入库</button>`,
    onMount(root) {
      bindScanCard('cs', (text) => {
        $('#cs-code', root).value = text;
        const guess = guessConsumable(text);
        if (guess.name) $('#cs-name', root).value = guess.name;
        if (guess.brand) $('#cs-brand', root).value = guess.brand;
        if (guess.model) $('#cs-model', root).value = guess.model;
      }, root);
      $('#cs-save', root).addEventListener('click', async () => {
        const name = $('#cs-name', root).value.trim();
        if (!name) { $('#cs-err', root).textContent = '请填写耗材名称（可先扫码识别）'; return; }
        try {
          await api('/api/consumables', {
            method: 'POST',
            body: JSON.stringify({
              name,
              brand: $('#cs-brand', root).value.trim(),
              model: $('#cs-model', root).value.trim() || $('#cs-code', root).value.trim(),
              unit: $('#cs-unit', root).value.trim() || '个',
              qty: Number($('#cs-qty', root).value) || 1,
              price: Number($('#cs-price', root).value) || 0,
              inDate: new Date().toISOString().slice(0, 10),
            }),
          });
          closeSheet();
          toast('耗材已入库');
          refreshCons();
        } catch (e) { $('#cs-err', root).textContent = e.message; }
      });
    },
  });
}

/** 从条码内容猜测品牌/型号（无法识别的纯数字商品条码只回填到型号） */
function guessConsumable(text) {
  const raw = String(text || '').trim();
  const out = { name: '', brand: '', model: '' };
  const BRANDS = [['TP-Link', /tp-?link|普联/i], ['华为', /huawei/i], ['惠普', /hp|hewlett/i], ['联想', /lenovo/i],
    ['戴尔', /dell/i], ['得力', /deli/i], ['晨光', /m&g|晨光/i], ['兄弟', /brother/i], ['爱普生', /epson/i], ['佳能', /canon/i]];
  for (const [name, re] of BRANDS) if (re.test(raw)) { out.brand = name; break; }
  const kv = /(?:name|品名|名称)\s*[:：=]\s*([^,;，；]+)/i.exec(raw);
  if (kv) out.name = kv[1].trim();
  if (!out.name) out.model = /^\d{8,14}$/.test(raw) ? raw : raw.slice(0, 40);
  return out;
}
