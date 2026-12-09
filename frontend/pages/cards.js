/* ==================================================================
 *  二、二维码资料卡
 * ================================================================== */
function renderCardsView(ids) {
  setTitle('资料卡打印', '贴在设备机身上的完整信息卡，扫码可查全部详情');
  if (!ids || !ids.length) {
    $('#view').innerHTML = '<div class="card"><div class="empty"><h4>还没有选择设备</h4><p>请从设备列表或设备详情页点击「资料卡」</p><div style="margin-top:14px"><a class="btn" href="#/devices">返回设备列表</a></div></div></div>';
    return;
  }
  $('#view').innerHTML = '<div class="card"><div class="empty"><h4>正在生成资料卡…</h4><p>正在生成二维码</p></div></div>';

  Promise.all(ids.map(async (id) => {
    try {
      const [r, q] = await Promise.all([
        api('/api/devices/' + encodeURIComponent(id)),
        api('/api/devices/' + encodeURIComponent(id) + '/qr?size=260'),
      ]);
      return { d: r.device, raw: r.raw || {}, qr: q.svg };
    } catch (_) { return null; }
  })).then((items) => {
    const list = items.filter(Boolean);
    if (!list.length) {
      $('#view').innerHTML = '<div class="card"><div class="empty"><h4>设备加载失败</h4><p>请返回列表重试</p></div></div>';
      return;
    }
    const s = state.settings || {};
    $('#view').innerHTML = `
      <div class="print-bar no-print">
        <a class="btn" href="#/devices">${ico('back', 15)} 返回</a>
        <div class="pb-group">
          <label>卡片版式</label>
          <select id="cardSize">
            <option value="a6">A6 资料卡（105 × 148 mm，一页 2 张）</option>
            <option value="l54">名牌卡（90 × 54 mm，一页 8 张）</option>
            <option value="l70">标签卡（70 × 50 mm，一页 9 张）</option>
          </select>
        </div>
        <div class="pb-group pb-hint">共 <b>${list.length}</b> 张</div>
        <div class="spacer"></div>
        <button class="btn btn-primary" id="doPrint">${ico('print', 15)} 打印</button>
      </div>
      <div class="print-tip no-print">
        打印前请在打印设置里把「边距」设为无、「缩放」设为 100%，不要勾选「适应页面」，纸张选 A4。
        贴到机箱侧面或显示器背面，手机扫码即可查看完整硬件与流转记录。
      </div>
      <div class="card-sheet size-a6" id="cardSheet">
        ${list.map((it) => assetCardHtml(it, s)).join('')}
      </div>`;
    applyCardSize('a6');
    const sel = $('#cardSize');
    if (sel) sel.addEventListener('change', () => applyCardSize(sel.value));
    $('#doPrint').addEventListener('click', async () => {
      try {
        await api('/api/audit/print', { method: 'POST', body: JSON.stringify({ kind: '资料卡', title: '资料卡', count: list.length, names: list.map((x) => x.d.hostname).join('、') }) });
      } catch (_) {}
      window.print();
    });
  });
}

function assetCardHtml(it, s) {
  const d = it.d;
  const raw = it.raw || {};
  const hw = raw.hardware || {};
  const sys = hw.system || {};
  const asset = d.asset || {};
  const sn = (sys.serial && !/^default string$/i.test(sys.serial)) ? sys.serial : '';
  const mem = hw.memory || {};
  const cpu = hw.cpu || {};
  const disks = hw.disks || [];
  const specBits = [];
  if (cpu.model) specBits.push(shortCpu(cpu.model));
  if (mem.total) specBits.push(gb(mem.total) + (mem.type ? ' ' + mem.type : ''));
  if (disks.length) specBits.push(gb(disks.reduce((a, x) => a + (Number(x.size) || 0), 0)) + ' ' + (disks[0].media || ''));

  /* ===== 硬件明细（资料卡上直接全部展示） ===== */
  const cleanCpu = (cpu.model || '').replace(/\(R\)|\(TM\)/g, '').replace(/\s+@\s*[\d.]+GHz/i, '').replace(/\s+/g, ' ').trim();
  const cpuMhz = cpu.mhz ? ' @ ' + (cpu.mhz / 1000).toFixed(2) + 'GHz' : '';
  const cpuLine = cleanCpu
    ? cleanCpu + cpuMhz
      + (cpu.cores ? ` · ${cpu.cores}核${cpu.threads || cpu.cores}线程` : '')
      + (cpu.socket ? ` · ${cpu.socket}` : '')
    : '';
  const mods = (mem.slots || []).filter((m) => Number(m.size) > 0);
  const memHead = mem.total
    ? `${gb(mem.total)}${mem.type ? ' ' + mem.type : ''}${mem.speed ? ' ' + mem.speed + 'MT/s' : ''}${mods.length ? `（${mods.length} 条）` : ''}`
    : '';
  const memMods = mods.map((m, i) =>
    `${m.slot || '插槽' + (i + 1)}：${gb(m.size)}${m.type ? ' ' + m.type : ''}${m.speed ? ' ' + m.speed + 'MT/s' : ''}`
    + `${m.manufacturer ? ' ' + m.manufacturer : ''}${m.partNumber ? ' ' + m.partNumber : ''}${m.serial ? ' SN:' + m.serial : ''}`
  ).join('；');
  const diskLines = disks.map((x, i) => {
    const size = Number(x.size) || 0;
    return `${i + 1}. ${x.model || '硬盘'} · ${size ? gb(size) : '容量未知'}${x.media ? ' ' + x.media : ''}`
      + `${x.health && x.smart !== undefined ? `（${x.health}）` : ''}${x.serial ? ' SN:' + x.serial : ''}`;
  }).join('；');
  const vols = (hw.volumes || []).filter((v) => Number(v.total) > 0).map((v) =>
    `${v.drive || ''}${v.total ? ' ' + gb(v.total) : ''}（剩 ${gb(Number(v.free) || 0)}）`
  ).join(' · ');
  const gpus = (hw.gpu || []).filter((g) => g && (g.name || g.model)).map((g) =>
    `${g.name || g.model}${g.vram ? ' ' + gb(Number(g.vram) || 0) : ''}${g.resolution ? ' · ' + g.resolution : ''}`
  ).join('；');
  const mb = hw.motherboard || {};
  const bios = hw.bios || {};
  const mbLine = [mb.manufacturer, mb.product].filter(Boolean).join(' ');
  const biosLine = [bios.vendor, bios.version, bios.date].filter(Boolean).join(' · ');
  const nets = (hw.network || []).filter((n) => n && (n.ip || n.mac)).map((n) =>
    `${n.name || '网卡'} · ${n.ip || '未联网'}${n.mac ? ' MAC:' + n.mac : ''}${n.speedMbps ? ' ' + n.speedMbps + 'Mbps' : ''}`
  ).join('；');
  const mons = (hw.monitors || []).map((m) => (typeof m === 'string' ? m : (m.name || m.model || ''))).filter(Boolean).join('；');
  const osLine = raw.os || d.os || '';
  const ipLine = d.ip || (hw.network || []).map((n) => n.ip).filter(Boolean)[0] || '';

  const sec = (title, body) => body ? `<div class="ac-sec"><h6>${title}</h6><p>${esc(body)}</p></div>` : '';

  return `
    <div class="asset-card">
      <div class="ac-top">
        <span class="ac-org">${esc(s.org || s.title || '')}</span>
        <span class="ac-kind">IT 资产</span>
      </div>
      <div class="ac-body">
        <div class="ac-qr">${it.qr || ''}</div>
        <div class="ac-info">
          <div class="ac-host">${esc(d.hostname)}</div>
          <div class="ac-type">${esc(d.deviceType || asset.type || '')} ${esc([d.deviceVendor, d.deviceModel].filter(Boolean).join(' '))}</div>
          <div class="ac-grid">
            <span>资产编号</span><b>${esc(asset.assetNo || '—')}</b>
            <span>使用人</span><b>${esc(asset.owner || '未分配')}</b>
            <span>部门</span><b>${esc(asset.department || '—')}</b>
            <span>位置</span><b>${esc(asset.location || '—')}</b>
            ${sn ? `<span>序列号</span><b class="mono">${esc(sn)}</b>` : ''}
            ${ipLine ? `<span>IP 地址</span><b class="mono">${esc(ipLine)}</b>` : ''}
          </div>
        </div>
      </div>
      <div class="ac-hw">
        ${sec('处理器 CPU', cpuLine)}
        ${sec('内存 RAM', memHead + (memMods ? '　' + memMods : ''))}
        ${sec('硬盘' + (disks.length ? '（' + disks.length + ' 块）' : ''), diskLines + (vols ? '　分区：' + vols : ''))}
        ${sec('显卡 GPU', gpus)}
        ${sec('主板 / BIOS', [mbLine, biosLine].filter(Boolean).join('　'))}
        ${sec('网络', nets)}
        ${sec('显示器', mons)}
        ${sec('操作系统', osLine)}
      </div>
      <div class="ac-foot">
        <span>扫码查看完整硬件与流转记录</span>
        ${s.phone ? `<b>报修 ${esc(s.phone)}</b>` : ''}
      </div>
      ${s.cardNote ? `<div class="ac-note">${esc(s.cardNote)}</div>` : ''}
    </div>`;
}

function applyCardSize(key) {
  const sheet = $('#cardSheet');
  if (!sheet) return;
  sheet.className = 'card-sheet size-' + key;
  let st = document.getElementById('printPageStyle');
  if (!st) { st = document.createElement('style'); st.id = 'printPageStyle'; document.head.appendChild(st); }
  st.textContent = '@page{size:A4;margin:8mm}';
}
