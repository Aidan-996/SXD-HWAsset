const LABEL_SIZES = [
  { key: '60-40', name: '60 × 40 mm（常见标签机）', w: 60, h: 40 },
  { key: '70-50', name: '70 × 50 mm', w: 70, h: 50 },
  { key: '50-30', name: '50 × 30 mm（小标签）', w: 50, h: 30 },
  { key: '40-30', name: '40 × 30 mm（迷你标签）', w: 40, h: 30 },
  { key: 'a4', name: 'A4 整页（每行 3 张，70×40）', w: 0, h: 0 },
];

function labelHtml(it) {
  const d = it.d;
  const raw = it.raw || {};
  const asset = d.asset || {};
  const sys = (raw.hardware && raw.hardware.system) || {};
  let sn = sys.serial && sys.serial !== 'Default string' ? sys.serial : (d.mac || '');
  return `<div class="label">
    <div class="lb-head">
      <span class="lb-brand">苏州首鑫达 · IT 资产</span>
      <span class="lb-type">${esc(d.deviceType || asset.type || '设备')}</span>
    </div>
    <div class="lb-body">
      <div class="lb-qr">${it.qr || ''}</div>
      <div class="lb-info">
        <div class="lb-host">${esc(d.hostname)}</div>
        <div class="lb-line"><span>资产编号</span><b>${esc(asset.assetNo || '—')}</b></div>
        <div class="lb-line"><span>使用人</span><b>${esc(asset.owner || '未分配')}</b></div>
        <div class="lb-line"><span>部门</span><b>${esc(asset.department || '—')}</b></div>
        ${sn ? `<div class="lb-sn">SN ${esc(sn)}</div>` : ''}
      </div>
    </div>
  </div>`;
}

function applyLabelSize(key) {
  const sz = LABEL_SIZES.find((s) => s.key === key) || LABEL_SIZES[0];
  const sheet = $('#labelSheet');
  if (sheet) sheet.className = 'label-sheet size-' + sz.key;
  let st = document.getElementById('printPageStyle');
  if (!st) { st = document.createElement('style'); st.id = 'printPageStyle'; document.head.appendChild(st); }
  st.textContent = sz.w ? `@page{size:${sz.w}mm ${sz.h}mm;margin:0}` : '@page{size:A4;margin:8mm}';
  const skip = $('#skipCount');
  renderLabelSheet();
  if (skip) skip.value = skip.value || '0';
}

let PRINT_ITEMS = [];

function renderLabelSheet() {
  const sheet = $('#labelSheet');
  if (!sheet) return;
  const skip = Math.max(0, Math.min(30, parseInt(($('#skipCount') || {}).value, 10) || 0));
  const blanks = Array.from({ length: skip }, () => '<div class="label blank"></div>').join('');
  sheet.innerHTML = blanks + PRINT_ITEMS.map(labelHtml).join('');
}

async function renderPrintView(ids) {
  setTitle('打印资产标签', '选好尺寸后点打印，贴在设备上即可扫码');
  if (!ids.length) {
    $('#view').innerHTML = '<div class="card"><div class="empty"><h4>还没有选择设备</h4><p>请从设备列表或设备详情页点击「打印标签」</p><div style="margin-top:14px"><a class="btn" href="#/devices">返回设备列表</a></div></div></div>';
    return;
  }

  $('#view').innerHTML = '<div class="card"><div class="empty"><h4>正在准备标签…</h4><p>正在生成二维码</p></div></div>';

  const items = (await Promise.all(ids.map(async (id) => {
    try {
      const [r, q] = await Promise.all([
        api('/api/devices/' + encodeURIComponent(id)),
        api('/api/devices/' + encodeURIComponent(id) + '/qr?size=220'),
      ]);
      return { d: r.device, raw: r.raw || {}, qr: q.svg, url: q.url };
    } catch (_) { return null; }
  }))).filter(Boolean);

  PRINT_ITEMS = items;

  if (!items.length) {
    $('#view').innerHTML = '<div class="card"><div class="empty"><h4>设备加载失败</h4><p>请返回列表重试</p></div></div>';
    return;
  }

  $('#view').innerHTML = `
    <div class="print-bar no-print">
      <a class="btn" href="#/devices">${ico('back', 15)} 返回</a>
      <div class="pb-group">
        <label>标签尺寸</label>
        <select id="labelSize">
          ${LABEL_SIZES.map((s) => `<option value="${s.key}">${s.name}</option>`).join('')}
        </select>
      </div>
      <div class="pb-group">
        <label>前面留空</label>
        <input type="number" id="skipCount" value="0" min="0" max="30">
      </div>
      <div class="pb-group pb-hint">打印张数 <b>${items.length}</b></div>
      <div class="spacer"></div>
      <button class="btn btn-primary" id="doPrint">${ico('tag', 15)} 打印</button>
    </div>
    <div class="print-tip no-print">
      提示：标签打印机请先在系统里把纸张设为对应的不干胶尺寸；用 A4 不干胶纸则选「A4 整页」，
      打印时把「边距」设为默认、缩放 100%，不要勾选「适应页面」。
    </div>
    <div class="label-sheet size-60-40" id="labelSheet"></div>
  `;

  applyLabelSize('60-40');
  const sizeSel = $('#labelSize');
  if (sizeSel) sizeSel.addEventListener('change', () => applyLabelSize(sizeSel.value));
  const skipInput = $('#skipCount');
  if (skipInput) skipInput.addEventListener('input', renderLabelSheet);
  const printBtn = $('#doPrint');
  if (printBtn) printBtn.addEventListener('click', () => window.print());
}

function shortCpu(model) {
  if (!model) return '未知 CPU';
  return String(model)
    .replace(/\(R\)|\(TM\)|CPU|Processor/gi, '')
    .replace(/\s+/g, ' ').trim().slice(0, 30);
}
/* 完整型号（只去掉 (R)/(TM)/CPU 等噪声，不截断） */
function cpuFull(model) {
  if (!model) return '未知 CPU';
  return String(model)
    .replace(/\(R\)|\(TM\)|\bCPU\b|Processor/gi, '')
    .replace(/\s+/g, ' ').trim();
}
function shortOs(os) {
  if (!os) return '未知系统';
  return String(os).replace(/Microsoft\s*/i, '').replace(/\s*专业工作站版|\s*Professional|\s*Home/gi, '').slice(0, 24);
}

function patchRow(d) {
  if (d.manual) { renderDevicesView(true); return; }
  const tr = $(`tr[data-id="${cssEscape(d.id)}"]`);
  if (!tr) { renderDevicesView(true); return; }
  const badge = tr.querySelector('[data-online]') || tr.querySelector('.c-stat .badge');
  if (badge) {
    badge.className = 'badge ' + (d.online ? 'on' : 'off');
    badge.innerHTML = `<i class="dot ${d.online ? 'on' : 'off'}"></i>${d.online ? '在线' : '离线'}`;
  }
  const cpuCell = tr.querySelector('.c-cpu');
  if (cpuCell) cpuCell.innerHTML = usageBar(d.metrics.cpu);
  const memCell = tr.querySelector('.c-mem');
  if (memCell) memCell.innerHTML = usageBar(d.metrics.memUsedPct);
  const diskCell = tr.querySelector('.c-disk');
  if (diskCell) diskCell.innerHTML = usageBar(d.metrics.diskUsedPct);
  const netCellEl = tr.querySelector('.c-net');
  if (netCellEl) netCellEl.innerHTML = netCell(d.metrics.netRx, d.metrics.netTx);
  const gpuCell = tr.querySelector('.c-gpu');
  if (gpuCell) gpuCell.innerHTML = d.metrics.gpuOk ? usageBar(d.metrics.gpu) : '<span class="muted" style="font-size:12px">—</span>';
  const extraCell = tr.querySelector('.c-extra');
  if (extraCell) {
    extraCell.textContent = `硬盘 ${Math.round(pct(d.metrics.diskUsedPct))}% · ${rateShort(d.metrics.netRx)} 收 / ${rateShort(d.metrics.netTx)} 发 · 显卡 ${d.metrics.gpuOk ? Math.round(d.metrics.gpu) + '%' : '—'}`;
  }
  const timeCell = tr.querySelector('.c-time span');
  if (timeCell) timeCell.textContent = timeAgo(d.lastSeen);
  const userCell = tr.querySelector('.c-user');
  if (userCell) {
    userCell.innerHTML = `<div style="font-weight:500">${esc(d.owner || '未指定')}</div>
      <div style="font-size:11.5px;color:var(--muted-2)">${esc(d.asset.department || '—')}</div>`;
  }
}

function refreshStatus() {
  if (state.route.name !== 'devices') return;
  /* 与服务端保持一致：用服务端下发的 onlineTimeout（6 分钟）判定，
     不要写死 45 秒 —— 采集端全量上报是 5 分钟一次，45 秒会把正常在线的机器误判为离线。 */
  const tmo = state.onlineTimeout || 360000;
  state.devices.forEach((d) => {
    if (d.manual) return;                 // 台账设备不做心跳判定
    const online = Date.now() - (d.lastSeen || 0) < tmo;
    if (online !== d.online) { d.online = online; patchRow(d); }
  });
}
