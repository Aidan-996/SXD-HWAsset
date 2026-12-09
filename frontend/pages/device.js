/* ------------------------- 设备详情 ------------------------- */
async function renderDevice(id) {
  setTitle('设备详情', '');
  let data;
  try {
    data = await api('/api/devices/' + encodeURIComponent(id));
  } catch (e) {
    $('#view').innerHTML = `<div class="card"><div class="empty"><h4>设备不存在或已被删除</h4>
      <p>${esc(e.message)}</p><div style="margin-top:14px"><a class="btn" href="#/devices">返回列表</a></div></div></div>`;
    return;
  }
  const d = data.device;
  const raw = data.raw || {};
  state.current = d;
  state.history = (data.history || []).slice(-120);
  const hw = raw.hardware || {};
  const asset = d.asset || {};
  const isManual = !!d.manual;

  setTitle(d.hostname, (d.owner || '未指定使用人') + ' · ' + (isManual ? (asset.type || '手动录入 · 未接入') : (d.ip || '无 IP')));

  $('#view').innerHTML = `
    <button class="btn btn-ghost btn-sm back-btn" onclick="location.hash='#/devices'">${ico('back', 15)} 返回设备列表</button>

    <div class="card" style="padding:20px;margin-bottom:16px">
      <div class="detail-head" style="margin-bottom:0">
        <div class="cell-host" style="gap:14px">
          <div class="avatar" style="width:46px;height:46px;border-radius:12px;flex:0 0 46px">${ico('monitor', 22)}</div>
          <div>
            <div class="detail-title">
              <h2>${esc(d.hostname)}</h2>
              ${d.deviceType ? `<span class="dtype ${d.deviceTypeKey}">${esc(d.deviceType)}</span>` : ''}
              ${isManual
                ? '<span class="badge blue">手动录入</span>'
                : `<span class="badge ${d.online ? 'on' : 'off'}" id="d-status"><i class="dot ${d.online ? 'on' : 'off'}"></i>${d.online ? '在线' : '离线'}</span>`}
              <span class="badge ${isManual ? 'warn' : 'blue'}">${esc(asset.status || '在用')}</span>
            </div>
            <div class="detail-meta">
              ${isManual ? '' : `<span>IP ${esc(d.ip || '—')}</span><span>${esc(d.os || '')}</span><span id="d-seen">最后上报 ${timeAgo(d.lastSeen)}</span>`}
              <span>${esc([d.deviceVendor, d.deviceModel].filter(Boolean).join(' ') || (isManual ? '手动登记' : '机型待采集'))}</span>
              <span>${esc(asset.department || '未分部门')}</span>
              <span>资产编号 ${esc(asset.assetNo || '—')}</span>
              <span>存放位置 ${esc(asset.location || '—')}</span>
            </div>
          </div>
        </div>
        <div class="detail-actions">
          <a class="btn" href="#/devices">${ico('back', 15)} 列表</a>
          <button class="btn" id="printLabelBtn" title="打印资产标签，含二维码">${ico('tag', 15)} 打印标签</button>
          <button class="btn" id="printCardBtn" title="打印资料卡，信息更全，贴在机身上">${ico('card', 15)} 资料卡</button>
          ${canPerm('form.create') ? `<button class="btn" id="issueBtn">${ico('sign', 15)} 领用 / 借用</button>` : ''}
          ${isManual && canPerm('device.edit') ? `<button class="btn" id="editManualBtn">${ico('edit', 15)} 编辑配置</button>` : ''}
          ${canPerm('device.delete') ? `<button class="btn" id="delBtn" style="color:var(--danger)">删除设备</button>` : ''}
        </div>
      </div>
    </div>

    ${isManual ? `
      <div class="notice">
        <div class="notice-ico">${ico('info', 18)}</div>
        <div>
          <b>该设备为手动录入的资产台账</b>
          <p>没有安装采集端，因此不显示实时运行数据。若这台电脑后续接入网络并安装采集端，会自动作为新设备出现在列表中（届时可删除本条手动记录）。</p>
        </div>
      </div>
    ` : `<div class="live-grid">
      ${gaugeCard('cpu', 'CPU 使用率', d.metrics.cpu, '#2563eb', shortCpu(d.cpu.model) + ' · ' + d.cpu.cores + '核' + d.cpu.threads + '线程')}
      ${gaugeCard('mem', '内存使用率', d.metrics.memUsedPct, '#0ea5e9', gb(d.metrics.memUsed) + ' / ' + gb(d.memory.total))}
      ${gaugeCard('disk', '磁盘占用', maxDiskPct(d), '#16a34a', diskSummary(d))}
    </div>

    <div class="card chart-card">
      <div class="card-head">
        <h3>实时负载趋势 <span class="sub">/ 最近 30 分钟</span></h3>
        <div class="chart-legend">
          <span><i style="background:#2563eb"></i>CPU</span>
          <span><i style="background:#0ea5e9"></i>内存</span>
          <span><i style="background:#e2e8f0"></i>更新时间 <b id="d-ts" style="font-weight:500">—</b></span>
        </div>
      </div>
      <div class="card-body" style="padding:10px 12px 4px">
        <svg class="spark" id="cpuMemChart"></svg>
      </div>
    </div>`}

    <div class="info-grid">
      <div>
        <div class="card" style="margin-bottom:16px">
          <div class="card-head"><h3>硬件配置</h3><span class="sub">更新于 ${d.hardwareUpdatedAt ? timeAgo(d.hardwareUpdatedAt) : '—'}</span></div>
          <div class="card-body">
            ${thermalSection(d.thermal)}
            ${hwSection('处理器', [['型号', hw.cpu && hw.cpu.model], ['核心 / 线程', (hw.cpu && hw.cpu.cores) ? hw.cpu.cores + ' 核 / ' + hw.cpu.threads + ' 线程' : ''], ['主频', hw.cpu && hw.cpu.mhz ? hw.cpu.mhz + ' MHz' : ''], ['插槽', hw.cpu && hw.cpu.socket]])}
            ${memSection(hw.memory)}
            ${diskSection(hw.disks, hw.volumes)}
            ${gpuSection(hw.gpu)}
            ${hwSection('主板与 BIOS', [['主板厂商', hw.motherboard && hw.motherboard.manufacturer], ['主板型号', hw.motherboard && hw.motherboard.product], ['主板序列号', hw.motherboard && hw.motherboard.serial], ['BIOS 版本', hw.bios && hw.bios.version], ['BIOS 日期', hw.bios && hw.bios.date]])}
            ${netSection(hw.network)}
            ${hwSection('整机', [['品牌 / 型号', [hw.system && hw.system.manufacturer, hw.system && hw.system.model].filter(Boolean).join(' ')], ['整机序列号', hw.system && hw.system.serial], ['主机 UUID', hw.system && hw.system.uuid], ['MAC 地址', d.mac], ['运行时长', uptime(d.metrics.uptime)]])}
            ${monitorSection(hw.monitors)}
          </div>
        </div>
      </div>

      <div>
        <div class="card">
          <div class="card-head"><h3>资产信息</h3><span class="sub">${canPerm('device.edit') ? '手动填写，采集端不会覆盖' : '只读查看'}</span></div>
          <div class="card-body">
            <div class="form-grid${canPerm('device.edit') ? '' : ' ro'}">
              <div class="field"><label>使用人</label><input id="f-owner" value="${esc(asset.owner || d.loginName || '')}" placeholder="姓名" ${roAttr()}></div>
              <div class="field"><label>部门</label>
                <select id="f-department" ${roAttr()}>
                  <option value="">未分部门</option>
                  ${optAll().departments.map((s) => `<option value="${esc(s)}" ${(asset.department || '').trim() === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
                  ${(asset.department || '').trim() && !optAll().departments.includes((asset.department || '').trim()) ? `<option value="${esc(asset.department.trim())}" selected>${esc(asset.department.trim())}（历史值）</option>` : ''}
                </select>
              </div>
              <div class="field"><label>资产编号</label><input id="f-assetNo" value="${esc(asset.assetNo || '')}" placeholder="如 IT-2024-001" ${roAttr()}></div>
              <div class="field"><label>使用状态</label>
                <select id="f-status" ${roAttr()}>
                  ${optAll().statuses.map((s) => `<option ${asset.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
                  ${asset.status && !optAll().statuses.includes(asset.status) ? `<option selected>${esc(asset.status)}</option>` : ''}
                </select>
              </div>
              <div class="field"><label>使用位置</label>
                <select id="f-location" ${roAttr()}>
                  ${locationOptionsHtml(asset.location, '未设置位置')}
                </select>
              </div>
              <div class="field"><label>采购价（元）</label><input id="f-price" type="number" min="0" step="0.01" value="${esc(asset.price || '')}" placeholder="设备采购价" ${roAttr()}></div>
              <div class="field"><label>入账日期</label><input id="f-purchaseDate" type="date" value="${esc(asset.purchaseDate || '')}" ${roAttr()}></div>
              <div class="field"><label>联系电话</label><input id="f-phone" value="${esc(asset.phone || '')}" placeholder="选填" ${roAttr()}></div>
              <div class="field full"><label>备注</label><textarea id="f-notes" placeholder="采购日期、保修信息、异常记录…" ${roAttr()}>${esc(asset.notes || '')}</textarea></div>
            </div>
            ${canPerm('device.edit') || canPerm('device.transfer') ? `<div style="display:flex;gap:8px;margin-top:16px">
              ${canPerm('device.edit') ? `<button class="btn btn-primary" id="saveAsset">保存资产信息</button>` : ''}
              ${canPerm('device.transfer') ? `<button class="btn" id="transferBtn">${ico('swap', 15)} 转交</button>` : ''}
              ${canPerm('device.edit') && !d.manual ? `<button class="btn" id="toIdleBtn" title="清空使用人，设备退回 IT 仓库转闲置，全程留痕">${ico('box', 15)} 回库转闲置</button>` : ''}
              ${canPerm('device.edit') ? `<button class="btn" id="resetAsset">重置</button>` : ''}
            </div>` : `<p class="ro-tip">${ico('info', 14)} 当前账号无编辑权限，如需修改资产信息请联系管理员授权。</p>`}
          </div>
        </div>

        <div class="card" style="margin-top:16px">
          <div class="card-head"><h3>资产标签二维码</h3><span class="sub">手机扫码查看详情与流转</span></div>
          <div class="card-body">
            <div class="qr-wrap">
              <div class="qr-box" id="qrBox"><div class="qr-skel">二维码生成中…</div></div>
              <div class="qr-side">
                <p class="qr-tip">扫码可查看设备配置、当前使用人以及全部流转记录，无需登录。</p>
                <input class="qr-link" id="qrLink" readonly value="生成中…">
                <div class="qr-btns">
                  <button class="btn btn-sm" id="copyQrBtn">复制链接</button>
                  ${canPerm('device.qr') ? `<button class="btn btn-sm" id="resetQrBtn" title="重置后旧标签上的二维码立即失效">重置</button>` : ''}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="card" style="margin-top:16px">
          <div class="card-head"><h3>使用与流转记录</h3><span class="sub" id="ulogCount">共 0 条</span></div>
          <div class="card-body" style="padding-top:4px;padding-bottom:10px">
            <div id="usageLog">${usageList(raw.usageHistory)}</div>
          </div>
        </div>

        <div class="card" style="margin-top:16px">
          <div class="card-head">
            <h3>${ico('wrench', 16)} 维修 / 保养记录</h3>
            ${canPerm('repair.create') ? `<button class="btn btn-sm" id="mtAddBtn">${ico('plus', 13)} 登记一条</button>` : ''}
          </div>
          <div class="card-body" style="padding-top:6px;padding-bottom:10px">
            <div id="mtDevLog">${canPerm('repair.view') ? '<div class="muted">加载中…</div>' : '<div class="muted">当前账号无查看权限</div>'}</div>
          </div>
        </div>

        <div class="card" style="margin-top:16px">
          <div class="card-head"><h3>接入信息</h3></div>
          <div class="card-body" style="padding-top:6px;padding-bottom:6px">
            ${infoRow('设备 ID', `<span class="mono" style="font-size:11.5px">${esc(d.id)}</span>`)}
            ${isManual
              ? infoRow('录入方式', '手动录入（资产台账）') + infoRow('录入时间', dt(d.firstSeen))
              : infoRow('登录用户', esc(d.loginUser || '—')) +
                infoRow('域 / 工作组', esc(d.domain || '—')) +
                infoRow('系统架构', esc(d.arch || '—')) +
                infoRow('首次接入', dt(d.firstSeen)) +
                infoRow('最后上报', dt(d.lastSeen)) +
                infoRow('累计上报', d.reportCount + ' 次') +
                infoRow('采集端版本', esc(raw.agentVersion || '—'))}
          </div>
        </div>
      </div>
    </div>
  `;

  if (!isManual) drawChart();
  const editBtn = $('#editManualBtn');
  if (editBtn) editBtn.addEventListener('click', () => openManualModal(d, raw));

  /* ---------- 维修 / 保养记录（本设备） ---------- */
  const mtAdd = $('#mtAddBtn');
  if (mtAdd) mtAdd.addEventListener('click', () => { location.hash = '#/maintain?dev=' + encodeURIComponent(d.id); });
  const mtBox = $('#mtDevLog');
  if (mtBox && canPerm('repair.view')) {
    api('/api/maintenance/device/' + encodeURIComponent(d.id)).then((r) => {
      const box = $('#mtDevLog');
      if (!box) return;
      const list = r.records || [];
      box.innerHTML = list.length ? list.slice(0, 6).map((x) => `
        <div class="mt-mini">
          <span class="mt-badge ${x.type}">${x.typeName}</span>
          <div class="mt-mini-main">
            <b>${esc(x.title)}</b>
            <span>${dt(x.at)} · ${esc(x.category || '其它')}${x.cost ? ' · ¥' + x.cost : ''}${x.operator ? ' · ' + esc(x.operator) : ''}</span>
          </div>
        </div>`).join('') + (list.length > 6 ? `<div class="muted" style="font-size:12px;padding-top:6px">还有 ${list.length - 6} 条，点「登记一条」查看完整列表</div>` : '')
        : '<div class="muted" style="font-size:12.5px">暂无维修 / 保养记录</div>';
    }).catch(() => {
      const box = $('#mtDevLog');
      if (box) box.innerHTML = '<div class="muted">记录加载失败</div>';
    });
  }

  // ---------- 标签 / 二维码 / 转交 ----------
  const printBtn = $('#printLabelBtn');
  if (printBtn) printBtn.addEventListener('click', () => { location.hash = '#/print/' + encodeURIComponent(d.id); });
  const cardBtn = $('#printCardBtn');
  if (cardBtn) cardBtn.addEventListener('click', () => { location.hash = '#/cards/' + encodeURIComponent(d.id); });
  const issueBtn = $('#issueBtn');
  if (issueBtn) issueBtn.addEventListener('click', () => openNewFormModal('receive', [d.id]));
  const transferBtn = $('#transferBtn');
  if (transferBtn) transferBtn.addEventListener('click', () => openTransferModal(d));
  const toIdleBtn = $('#toIdleBtn');
  if (toIdleBtn) toIdleBtn.addEventListener('click', async () => {
    if (!confirm('确定把「' + d.hostname + '」回库转闲置吗？\n\n将清空使用人、状态改为闲置、位置记为 IT仓库，并写入流转记录。')) return;
    try {
      await api('/api/devices/' + encodeURIComponent(d.id) + '/to-idle', { method: 'POST', body: JSON.stringify({}) });
      toast('已回库转闲置，流转记录已留痕');
      await loadDevices();
      renderDevice(d.id);
    } catch (e) { toast(e.message); }
  });
  const copyBtn = $('#copyQrBtn');
  if (copyBtn) copyBtn.addEventListener('click', async () => {
    const v = $('#qrLink').value || '';
    try { await navigator.clipboard.writeText(v); toast('扫码链接已复制'); }
    catch (_) { $('#qrLink').select(); toast('已选中链接，按 Ctrl+C 复制'); }
  });
  const resetQrBtn = $('#resetQrBtn');
  if (resetQrBtn) resetQrBtn.addEventListener('click', async () => {
    if (!confirm('重置后旧标签上的二维码将立即失效，需要重新打印标签。确定重置吗？')) return;
    try {
      await api('/api/devices/' + encodeURIComponent(d.id) + '/qr/reset', { method: 'POST' });
      toast('已重置，请重新打印标签');
      loadQr(d.id);
    } catch (e) { toast(e.message); }
  });
  // 二维码接口需要 device.qr 权限：无权限时整块隐藏，避免显示"生成失败"
  if (canPerm('device.qr')) {
    loadQr(d.id);
  } else {
    const copyBtnEl = $('#copyQrBtn');
    const qcard = copyBtnEl && copyBtnEl.closest('.card');
    if (qcard) qcard.style.display = 'none';
  }

  const delBtn = $('#delBtn');
  if (delBtn) delBtn.addEventListener('click', async () => {
    if (!confirm('确定要删除设备「' + d.hostname + '」吗？该设备下次上报时会重新出现。')) return;
    try {
      await api('/api/devices/' + encodeURIComponent(d.id), { method: 'DELETE' });
      toast('设备已删除');
      location.hash = '#/devices';
    } catch (e) { toast(e.message); }
  });

  const collect = () => ({
    owner: $('#f-owner').value.trim(),
    department: $('#f-department').value.trim(),
    assetNo: $('#f-assetNo').value.trim(),
    status: $('#f-status').value,
    location: $('#f-location').value.trim(),
    phone: $('#f-phone').value.trim(),
    notes: $('#f-notes').value.trim(),
    price: $('#f-price') ? $('#f-price').value : '',
    purchaseDate: $('#f-purchaseDate') ? $('#f-purchaseDate').value : '',
  });
  const saveBtn = $('#saveAsset');
  if (saveBtn) saveBtn.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      const r = await api('/api/devices/' + encodeURIComponent(d.id), { method: 'PATCH', body: JSON.stringify(collect()) });
      state.current = r.device;
      toast('资产信息已保存');
      setTitle(r.device.hostname, (r.device.owner || '未指定使用人') + ' · ' + (r.device.ip || ''));
    } catch (err) { toast(err.message); }
    e.target.disabled = false;
  });
  const resetAssetBtn = $('#resetAsset');
  if (resetAssetBtn) resetAssetBtn.addEventListener('click', () => renderDevice(d.id));
}

function gaugeCard(kind, name, value, color, sub) {
  const p = pct(value);
  return `<div class="card gauge-card">
    <div class="gauge" id="g-${kind}">${ringSvg(p, color)}</div>
    <div class="gauge-name">${name}</div>
    <div class="gauge-sub" id="gsub-${kind}">${esc(sub)}</div>
  </div>`;
}

function ringSvg(p, color) {
  const r = 56;
  const c = 2 * Math.PI * r;
  const off = c * (1 - pct(p) / 100);
  return `<svg viewBox="0 0 132 132" width="100%" height="100%">
    <circle cx="66" cy="66" r="${r}" fill="none" stroke="#eef2f8" stroke-width="11"></circle>
    <circle cx="66" cy="66" r="${r}" fill="none" stroke="${color}" stroke-width="11" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${off}" style="transition:stroke-dashoffset .6s cubic-bezier(.2,.8,.2,1)"></circle>
  </svg>
  <div class="gauge-center"><b>${Math.round(pct(p))}<i>%</i></b><span>${gaugeLabel(p)}</span></div>`;
}

function gaugeLabel(p) {
  if (p >= 90) return '极高';
  if (p >= 70) return '偏高';
  if (p >= 40) return '正常';
  if (p > 0) return '空闲';
  return '—';
}

function maxDiskPct(d) {
  const disks = (d.metrics && d.metrics.disks) || [];
  if (!disks.length) return 0;
  return Math.max(...disks.map((x) => Number(x.usedPct) || 0));
}
function diskSummary(d) {
  const disks = (d.metrics && d.metrics.disks) || [];
  if (!disks.length) return '—';
  return disks.slice(0, 3).map((x) => `${x.drive} ${Math.round(x.usedPct)}%`).join(' · ');
}

function applyLive(d) {
  const setRing = (kind, val, sub) => {
    const box = $('#g-' + kind);
    if (box) {
      const color = kind === 'cpu' ? '#2563eb' : kind === 'mem' ? '#0ea5e9' : '#16a34a';
      box.innerHTML = ringSvg(val, color);
    }
    const s = $('#gsub-' + kind);
    if (s && sub) s.textContent = sub;
  };
  setRing('cpu', d.metrics.cpu, shortCpu(d.cpu.model) + ' · ' + d.cpu.cores + '核' + d.cpu.threads + '线程');
  setRing('mem', d.metrics.memUsedPct, gb(d.metrics.memUsed) + ' / ' + gb(d.memory.total));
  setRing('disk', maxDiskPct(d), diskSummary(d));

  const st = $('#d-status');
  if (st) {
    st.className = 'badge ' + (d.online ? 'on' : 'off');
    st.innerHTML = `<i class="dot ${d.online ? 'on' : 'off'}"></i>${d.online ? '在线' : '离线'}`;
  }
  const seen = $('#d-seen');
  if (seen) seen.textContent = '最后上报 ' + timeAgo(d.lastSeen);

  state.history.push({ t: Date.now(), cpu: d.metrics.cpu, mem: d.metrics.memUsedPct });
  if (state.history.length > 120) state.history.splice(0, state.history.length - 120);
  const now = Date.now();
  if (now - state.lastChartDraw > 2000) { state.lastChartDraw = now; drawChart(); }
}

/* 实时曲线 */
function drawChart() {
  const svg = $('#cpuMemChart');
  if (!svg) return;
  const w = Math.max(320, svg.clientWidth || 720);
  const h = 190;
  const padL = 34, padR = 12, padT = 12, padB = 22;
  const iw = w - padL - padR;
  const ih = h - padT - padB;
  const hist = state.history;
  const ts = $('#d-ts');

  if (!hist.length) {
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.innerHTML = `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" fill="#94a3b8" font-size="12">暂无实时数据</text>`;
    return;
  }
  const newest = hist[hist.length - 1].t;
  if (ts) ts.textContent = new Date(newest).toLocaleTimeString('zh-CN', { hour12: false });

  const x = (i) => padL + (hist.length === 1 ? iw : (i / (hist.length - 1)) * iw);
  const y = (v) => padT + ih - (pct(v) / 100) * ih;

  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const v = i * 25;
    const yy = y(v);
    grid += `<line x1="${padL}" y1="${yy}" x2="${w - padR}" y2="${yy}" stroke="#eef2f8" stroke-width="1"></line>
      <text x="${padL - 8}" y="${yy + 3.5}" text-anchor="end" fill="#a8b4c4" font-size="10">${v}</text>`;
  }

  const line = (key, color, fill) => {
    const pts = hist.map((p, i) => `${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');
    const area = `${padL},${y(0)} ${pts} ${x(hist.length - 1).toFixed(1)},${y(0)}`;
    return `${fill ? `<polygon points="${area}" fill="${color}" opacity=".07"></polygon>` : ''}
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></polyline>`;
  };

  const last = hist[hist.length - 1];
  const dot = (v, color) => `<circle cx="${x(hist.length - 1)}" cy="${y(v)}" r="3.2" fill="#fff" stroke="${color}" stroke-width="2"></circle>`;

  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.innerHTML = `${grid}
    ${line('cpu', '#2563eb', true)}
    ${line('mem', '#0ea5e9', false)}
    ${dot(last.cpu, '#2563eb')}
    ${dot(last.mem, '#0ea5e9')}
    <text x="${padL}" y="${h - 5}" fill="#a8b4c4" font-size="10">30 分钟前</text>
    <text x="${w - padR}" y="${h - 5}" text-anchor="end" fill="#a8b4c4" font-size="10">现在</text>`;
}

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (state.route.name === 'device') drawChart(); }, 200);
});

/* 硬件区块渲染 */
function hwSection(title, rows) {
  const valid = rows.filter((r) => r[1] !== undefined && r[1] !== null && String(r[1]).trim() !== '');
  if (!valid.length) return '';
  return `<div style="margin-bottom:18px">
    <div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:4px">${title}</div>
    ${valid.map(([k, v]) => `<div class="spec-row"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`).join('')}
  </div>`;
}

/* 温度阈值（来自设置页） */
function thermalCfgOf() {
  const s = (state.settings && state.settings.thermal) || {};
  return {
    enabled: s.enabled !== false,
    cpu: Number(s.cpu) || 85,
    gpu: Number(s.gpu) || 85,
    mem: Number(s.mem) || 80,
    disk: Number(s.disk) || 60,
    board: Number(s.board) || 75,
  };
}

/* 0 正常 / 1 偏高 / 2 超限 / 3 严重；-1 表示该机型无此传感器 */
function tempLevel(v, limit) {
  const n = Number(v) || 0;
  if (n <= 0) return -1;
  if (!limit) return 0;
  if (n >= limit + 10) return 3;
  if (n >= limit) return 2;
  if (n >= limit - 5) return 1;
  return 0;
}

const TEMP_COLOR = ['#16a34a', '#f59e0b', '#dc2626', '#991b1b'];

function tempCardHtml(label, value, limit) {
  const lv = tempLevel(value, limit);
  if (lv < 0) {
    return `<div class="temp-card no-data"><span class="tc-l">${label}</span>
      <b class="tc-v">—</b><span class="tc-s">无传感器</span></div>`;
  }
  const color = TEMP_COLOR[lv] || '#334155';
  return `<div class="temp-card lv${lv}" style="--tc:${color}">
    <span class="tc-l">${label}</span>
    <b class="tc-v">${Math.round(Number(value) * 10) / 10}<i>℃</i></b>
    <span class="tc-s">${lv >= 2 ? '⚠ 超过阈值 ' + limit + '℃' : '阈值 ' + limit + '℃'}</span>
  </div>`;
}

/* 详情页温度区块：CPU / 显卡 / 内存 / 硬盘 / 主板 + 逐块硬盘明细 + 风扇 */
function thermalSection(t) {
  if (!t) return '';
  const cfg = thermalCfgOf();
  const cards = [
    tempCardHtml('CPU', t.cpu, cfg.cpu),
    tempCardHtml('显卡 GPU', t.gpu, cfg.gpu),
    tempCardHtml('内存 RAM', t.mem, cfg.mem),
    tempCardHtml('硬盘 Disk', t.disk, cfg.disk),
    tempCardHtml('主板 Board', t.board, cfg.board),
  ].join('');

  const disks = (t.disks || []).filter((x) => Number(x.temp) > 0);
  const diskLine = disks.length
    ? disks.map((x) => {
      const lv = tempLevel(x.temp, cfg.disk);
      return `<span class="temp-chip" style="color:${TEMP_COLOR[lv] || '#334155'}">${esc(x.name || '硬盘')} ${Math.round(x.temp)}℃</span>`;
    }).join('')
    : '';

  const fans = (t.fans || []).filter((f) => f && (Number(f.rpm) > 0 || Number(f.pct) > 0));
  const fanLine = fans.length
    ? fans.slice(0, 6).map((f) => `<span class="temp-chip">${esc(f.name || '风扇')} ${f.pct ? f.pct + '%' : Math.round(f.rpm) + ' RPM'}</span>`).join('')
    : '';

  const allZero = !Number(t.cpu) && !Number(t.gpu) && !Number(t.mem) && !Number(t.disk) && !Number(t.board);
  const badge = t.level >= 2
    ? `<span class="badge danger">${esc(t.levelText || '温度超限')} · 最高 ${Math.round((t.hottest || 0) * 10) / 10}℃</span>`
    : (allZero ? '<span class="badge off">未采集到温度</span>' : '<span class="badge on">温度正常</span>');

  return `<div class="temp-block">
    <div class="temp-head">
      <span class="temp-title">温度</span>
      <span class="temp-time">${t.at ? '采集于 ' + timeAgo(t.at) : '尚无温度数据'}</span>
      ${badge}
    </div>
    <div class="temp-grid">${cards}</div>
    ${disks.length > 1 || (disks.length === 1) ? `<div class="temp-line"><span class="tl-k">硬盘逐块</span>${diskLine}</div>` : ''}
    ${fanLine ? `<div class="temp-line"><span class="tl-k">风扇</span>${fanLine}</div>` : ''}
    ${t.note && allZero ? `<div class="temp-note">${ico('info', 13)} ${esc(t.note)}</div>` : ''}
    ${t.mem <= 0 && !allZero ? `<div class="temp-note">${ico('info', 13)} 内存温度需要主板支持 DIMM 温感（服务器/高端主板），普通办公机通常读不到</div>` : ''}
  </div>`;
}

function memSection(mem) {
  if (!mem) return '';
  const slots = mem.slots || [];
  if (!mem.total && !slots.length) return '';
  const head = `<div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:6px">内存</div>`;
  const summary = `<div class="spec-row"><span class="k">总容量</span><span class="v">${gb(mem.total)}${slots.length ? ' · 共 ' + slots.length + ' 条' : ''}</span></div>
    ${mem.type ? `<div class="spec-row"><span class="k">类型 / 频率</span><span class="v">${esc(mem.type)}${mem.speed ? ' / ' + mem.speed + ' MHz' : ''}</span></div>` : ''}`;
  if (!slots.length) return `<div style="margin-bottom:18px">${head}${summary}</div>`;
  return `<div style="margin-bottom:18px">${head}${summary}
    ${slots.map((s, i) => `<div class="spec-item"><div class="idx">${i + 1}</div><div class="body">
      <b>${gb(s.size)} ${esc(s.type || '')} ${s.speed ? s.speed + 'MHz' : ''}</b>
      <span>${esc([s.manufacturer, s.partNumber, s.serial ? 'SN ' + s.serial : '', slots.length > 1 && s.slot ? '插槽 ' + s.slot : ''].filter(Boolean).join(' · ') || '插槽 ' + (i + 1))}</span>
    </div></div>`).join('')}
  </div>`;
}

function diskSection(disks, vols) {
  if ((!disks || !disks.length) && (!vols || !vols.length)) return '';
  return `<div style="margin-bottom:18px">
    <div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:6px">存储</div>
    ${(disks || []).map((d, i) => {
      const hc = d.health === '健康' || d.smart === 'Healthy' ? '#15803d'
        : (d.health === '警告' || d.smart === 'Warning') ? '#a16207'
        : (d.health === '异常' || d.smart === 'Unhealthy') ? '#be123c' : '';
      const extra = [d.media || d.type, d.interface, d.serial ? 'SN ' + d.serial : '',
        d.health ? 'SMART ' + d.health : '', d.temp ? d.temp + '℃' : '',
        d.powerOnHours ? '通电 ' + Math.round(d.powerOnHours / 24 / 365 * 10) / 10 + ' 年' : '']
        .filter(Boolean).join(' · ');
      return `<div class="spec-item"><div class="idx">${i + 1}</div><div class="body">
      <b>${esc(d.model || '磁盘')} ${d.size ? '· ' + tb(d.size) : ''}${hc ? ` <span style="color:${hc};font-size:11.5px;font-weight:600">● ${esc(d.health || '')}</span>` : ''}</b>
      <span>${esc(extra)}</span>
    </div></div>`;
    }).join('')}
    ${(vols || []).map((v) => {
      const p = v.total ? Math.round(((v.total - v.free) / v.total) * 100) : 0;
      return `<div class="spec-row"><span class="k">分区 ${esc(v.drive)}</span>
        <span class="v">${tb(v.total - v.free)} / ${tb(v.total)} 已用（${p}%）${v.label ? ' · ' + esc(v.label) : ''}</span></div>`;
    }).join('')}
  </div>`;
}

function gpuSection(gpus) {
  if (!gpus || !gpus.length) return '';
  return `<div style="margin-bottom:18px">
    <div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:6px">显卡</div>
    ${gpus.map((g, i) => `<div class="spec-item"><div class="idx">${i + 1}</div><div class="body">
      <b>${esc(g.name || '显卡')}</b>
      <span>${esc([g.vram ? '显存 ' + gb(g.vram) : '', g.driver ? '驱动 ' + g.driver : '', g.resolution].filter(Boolean).join(' · '))}</span>
    </div></div>`).join('')}
  </div>`;
}

function netSection(nets) {
  if (!nets || !nets.length) return '';
  return `<div style="margin-bottom:18px">
    <div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:6px">网络</div>
    ${nets.slice(0, 4).map((n, i) => `<div class="spec-item"><div class="idx">${i + 1}</div><div class="body">
      <b>${esc(n.name || '网卡')}</b>
      <span>${esc([n.ip ? 'IP ' + n.ip : '', n.mac ? 'MAC ' + n.mac : '',
        n.speedMbps ? (n.speedMbps >= 1000 ? (n.speedMbps / 1000) + ' Gbps' : n.speedMbps + ' Mbps') : '',
        n.link === false ? '未连接' : (n.speedMbps ? '已连接' : '')].filter(Boolean).join(' · '))}</span>
    </div></div>`).join('')}
  </div>`;
}

function monitorSection(monitors) {
  if (!monitors || !monitors.length) return '';
  return `<div style="margin-bottom:2px">
    <div style="font-size:12px;font-weight:700;color:var(--brand-2);letter-spacing:.3px;margin-bottom:6px">显示器</div>
    ${monitors.map((m, i) => `<div class="spec-item"><div class="idx">${i + 1}</div><div class="body">
      <b>${esc([m.manufacturer, m.name].filter(Boolean).join(' ') || '显示器')}</b>
      <span>${esc([m.year, m.serial ? 'SN ' + m.serial : ''].filter(Boolean).join(' · '))}</span>
    </div></div>`).join('')}
  </div>`;
}

function infoRow(k, v) {
  return `<div class="setting-row"><div class="k">${esc(k)}</div><div class="v">${v}</div></div>`;
}
