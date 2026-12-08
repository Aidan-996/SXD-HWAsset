'use strict';
/* ==================================================================
 *  扩展功能前端：扫码入库 / 资料卡 / 领用借用单 / 操作日志 / 用户
 * ================================================================== */

/* ---------------------------- 通用弹层 ---------------------------- */
function openSheet(opt) {
  closeSheet();
  const wrap = document.createElement('div');
  wrap.id = 'sheetLayer';
  wrap.className = 'modal';
  wrap.innerHTML = `
    <div class="modal-mask" data-sheet-close></div>
    <div class="modal-card" style="max-width:${opt.maxWidth || '560px'}">
      <div class="modal-head">
        <div><h3>${esc(opt.title || '')}</h3><p>${esc(opt.sub || '')}</p></div>
        <button class="icon-btn" data-sheet-close title="关闭">✕</button>
      </div>
      <div class="modal-body">${opt.body || ''}</div>
      <div class="modal-foot">${opt.foot || '<button class="btn" data-sheet-close>关闭</button>'}</div>
    </div>`;
  document.body.appendChild(wrap);
  wrap.querySelectorAll('[data-sheet-close]').forEach((el) => el.addEventListener('click', closeSheet));
  if (opt.onMount) opt.onMount(wrap);
  return wrap;
}
function closeSheet() {
  const el = document.getElementById('sheetLayer');
  if (el) el.remove();
}

/* ---------------------------- 扫码能力 ---------------------------- */
const Scanner = {
  reader: null,
  stream: null,
  video: null,
  running: false,

  hasCamera() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.isSecureContext);
  },

  async start(videoEl, onCode, onErr) {
    if (!this.hasCamera()) {
      if (onErr) onErr('当前是 http 局域网访问，手机浏览器不允许网页调用摄像头。请改用「拍照识别」，或用手机相机/微信扫一扫。');
      return false;
    }
    try {
      this.reader = this.reader || new ZXing.BrowserMultiFormatReader();
      this.video = videoEl;
      await this.reader.decodeFromVideoDevice(null, videoEl, (result, err) => {
        if (result) onCode(result.getText(), result.getBarcodeFormat && result.getBarcodeFormat());
      });
      this.running = true;
      return true;
    } catch (e) {
      if (onErr) onErr('无法打开摄像头：' + (e.message || e));
      return false;
    }
  },

  stop() {
    try { if (this.reader) this.reader.reset(); } catch (_) {}
    if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; }
    this.running = false;
  },

  async decodeFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = () => rej(new Error('图片无法读取'));
        img.src = url;
      });
      const reader = new ZXing.BrowserMultiFormatReader();
      const hints = new Map();
      hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
      hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [
        ZXing.BarcodeFormat.QR_CODE, ZXing.BarcodeFormat.CODE_128, ZXing.BarcodeFormat.CODE_39,
        ZXing.BarcodeFormat.CODE_93, ZXing.BarcodeFormat.DATA_MATRIX, ZXing.BarcodeFormat.EAN_13,
        ZXing.BarcodeFormat.EAN_8, ZXing.BarcodeFormat.ITF, ZXing.BarcodeFormat.UPC_A,
        ZXing.BarcodeFormat.PDF_417, ZXing.BarcodeFormat.AZTEC,
      ]);
      const res = await reader.decodeFromImageElement(img, hints);
      return res.getText();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 3000);
    }
  },
};

/** 扫码输入卡：摄像头 / 拍照 / 手动，三通道统一回调 */
function scanCardHtml(idPrefix, tip) {
  return `
    <div class="scan-box" id="${idPrefix}Box">
      <div class="scan-stage" id="${idPrefix}Stage">
        <video id="${idPrefix}Video" playsinline muted></video>
        <div class="scan-hint" id="${idPrefix}Hint">
          <div class="scan-ico">${ico('qr', 30)}</div>
          <b>扫一扫设备上的条码 / 二维码</b>
          <span>${esc(tip || '支持厂商序列号条码、资产标签二维码')}</span>
        </div>
      </div>
      <div class="scan-actions">
        <button class="btn btn-primary btn-sm" id="${idPrefix}Cam">${ico('scan', 14)} 打开摄像头</button>
        <label class="btn btn-sm" for="${idPrefix}File">${ico('card', 14)} 拍照 / 相册</label>
        <input type="file" id="${idPrefix}File" accept="image/*" capture="environment" hidden>
        <button class="btn btn-sm" id="${idPrefix}Manual">手动输入</button>
      </div>
      <div class="scan-manual hidden" id="${idPrefix}ManualBox">
        <input id="${idPrefix}Input" placeholder="粘贴或输入条码内容 / 资产编号 / 序列号" autocomplete="off">
        <button class="btn btn-sm btn-primary" id="${idPrefix}Go">识别</button>
      </div>
      <div class="scan-note" id="${idPrefix}Note"></div>
    </div>`;
}

function bindScanCard(prefix, onCode) {
  const camBtn = $('#' + prefix + 'Cam');
  const fileInput = $('#' + prefix + 'File');
  const manualBtn = $('#' + prefix + 'Manual');
  const manualBox = $('#' + prefix + 'ManualBox');
  const input = $('#' + prefix + 'Input');
  const goBtn = $('#' + prefix + 'Go');
  const video = $('#' + prefix + 'Video');
  const hint = $('#' + prefix + 'Hint');
  const note = $('#' + prefix + 'Note');

  const say = (msg, cls) => {
    note.textContent = msg || '';
    note.className = 'scan-note ' + (cls || '');
  };

  if (camBtn) camBtn.addEventListener('click', async () => {
    if (Scanner.running) {
      Scanner.stop();
      camBtn.innerHTML = ico('scan', 14) + ' 打开摄像头';
      return;
    }
    say('正在打开摄像头…');
    const ok = await Scanner.start(video, (code) => {
      if (navigator.vibrate) navigator.vibrate(60);
      say('识别成功：' + code, 'ok');
      onCode(code);
    }, (err) => say(err, 'warn'));
    if (ok) {
      camBtn.innerHTML = ico('scan', 14) + ' 停止摄像头';
      if (hint) hint.classList.add('hidden');
      say('把条码对准摄像头，识别后会自动填入', 'ok');
    }
  });

  if (fileInput) fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    say('正在识别图片…');
    try {
      const code = await Scanner.decodeFile(f);
      say('识别成功：' + code, 'ok');
      if (navigator.vibrate) navigator.vibrate(60);
      onCode(code);
    } catch (e) {
      say('没能识别出条码，请把条码拍得更大更清晰，或改用手动输入', 'warn');
    }
    fileInput.value = '';
  });

  if (manualBtn) manualBtn.addEventListener('click', () => {
    manualBox.classList.toggle('hidden');
    if (!manualBox.classList.contains('hidden')) input.focus();
  });

  const submit = () => {
    const v = (input.value || '').trim();
    if (!v) return;
    say('已提交：' + v, 'ok');
    onCode(v);
  };
  if (goBtn) goBtn.addEventListener('click', submit);
  if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
}

/* ==================================================================
 *  一、扫码入库
 * ================================================================== */
let STOCKIN_SCAN = '';

function renderStockinView() {
  if (!canPerm('device.import')) { renderNoPerm('扫码入库'); return; }
  setTitle('扫码入库', '扫设备条码，自动带出品牌、型号、序列号');
  Scanner.stop();

  $('#view').innerHTML = `
    <button class="btn btn-ghost btn-sm back-btn" onclick="location.hash='#/devices'">${ico('back', 15)} 返回设备列表</button>
    <div class="grid-2 stockin-grid">
      <div>
        <div class="card">
          <div class="card-head"><h3>扫码识别</h3><span class="sub">摄像头 / 拍照 / 手动输入</span></div>
          <div class="card-body">
            ${scanCardHtml('si', '厂商序列号条码、资产标签二维码都可以')}
            <div class="si-result" id="siResult"></div>
          </div>
        </div>
        <div class="card" style="margin-top:16px">
          <div class="card-head"><h3>入库说明</h3></div>
          <div class="card-body">
            <ul class="tip-list">
              <li>扫到<b>厂商序列号条码</b>（Dell / HP / 联想机身贴纸）：自动填序列号、品牌、型号。</li>
              <li>扫到<b>本系统的资产标签</b>：说明这台机器已经在台账里，会直接跳转到设备详情。</li>
              <li>如果这台电脑已经装了采集端并开机上报，扫码会自动带出<b>完整硬件配置</b>，不用手填。</li>
              <li>资产编号留空时，系统按 <b>IT-年份-序号</b> 自动生成。</li>
            </ul>
          </div>
        </div>
      </div>

      <div>
        <div class="card">
          <div class="card-head">
            <h3>入库信息</h3>
            <span class="sub">带 * 为必填，其余可后补</span>
          </div>
          <div class="card-body">
            <div id="siMatched" class="scan-banner hidden"></div>
            <div class="form-grid">
              <div class="field full"><label>设备名称 / 主机名 <em>*</em></label>
                <input id="si-hostname" maxlength="60" placeholder="如 财务部-王芳-台式机">
              </div>
              <div class="field"><label>品牌</label><input id="si-brand" maxlength="60" placeholder="如 Lenovo"></div>
              <div class="field"><label>型号</label><input id="si-model" maxlength="80" placeholder="如 ThinkPad T14"></div>
              <div class="field"><label>序列号 SN</label><input id="si-serial" maxlength="60" placeholder="机身序列号"></div>
              <div class="field"><label>设备类型</label>
                <select id="si-type">
                  <option value="">未指定</option><option>台式机</option><option>笔记本</option>
                  <option>一体机</option><option>工作站</option><option>服务器</option><option>其他</option>
                </select>
              </div>
              <div class="field"><label>处理器</label><input id="si-cpu" maxlength="120" placeholder="如 i5-12400"></div>
              <div class="field"><label>内存（GB）</label><input id="si-memGB" type="number" min="0" step="1" placeholder="16"></div>
              <div class="field"><label>硬盘（GB）</label><input id="si-diskGB" type="number" min="0" step="1" placeholder="512"></div>
              <div class="field"><label>硬盘类型</label>
                <select id="si-diskType"><option value="">未指定</option><option>固态硬盘 SSD</option><option>机械硬盘 HDD</option></select>
              </div>
              <div class="field"><label>资产编号</label><input id="si-assetNo" maxlength="40" placeholder="留空自动生成"></div>
              <div class="field"><label>部门</label>
                <select id="si-department">
                  <option value="">未分部门</option>
                  ${optAll().departments.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}
                </select>
              </div>
              <div class="field"><label>存放位置</label><input id="si-location" maxlength="80" placeholder="如 3 楼工位 B12"></div>
              <div class="field"><label>使用人</label><input id="si-owner" maxlength="40" placeholder="闲置可留空"></div>
              <div class="field"><label>使用状态</label>
                <select id="si-status"><option>闲置</option><option>在用</option><option>备用</option><option>维修中</option></select>
              </div>
              <div class="field full"><label>备注</label><textarea id="si-notes" maxlength="500" placeholder="采购日期、保修期、外观状况等"></textarea></div>
            </div>
            <div class="form-err" id="siErr"></div>
            <div style="display:flex;gap:8px;margin-top:14px">
              <button class="btn btn-primary" id="siSave">${ico('check', 15)} 确认入库</button>
              <button class="btn" id="siReset">清空重填</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  bindScanCard('si', handleStockinCode);

  const reset = () => {
    ['hostname', 'brand', 'model', 'serial', 'cpu', 'memGB', 'diskGB', 'assetNo', 'department', 'location', 'owner', 'notes'].forEach((k) => {
      const el = $('#si-' + k); if (el) el.value = '';
    });
    ['type', 'diskType', 'status'].forEach((k) => { const el = $('#si-' + k); if (el) el.selectedIndex = 0; });
    STOCKIN_SCAN = '';
    $('#siResult').innerHTML = '';
    $('#siMatched').classList.add('hidden');
    $('#siErr').textContent = '';
  };
  $('#siReset').addEventListener('click', reset);
  $('#siSave').addEventListener('click', submitStockin);
}

async function handleStockinCode(code) {
  STOCKIN_SCAN = code;
  const box = $('#siResult');
  box.innerHTML = '<div class="scan-loading">正在查询台账…</div>';
  let r;
  try {
    r = await api('/api/scan/resolve?code=' + encodeURIComponent(code));
  } catch (e) {
    box.innerHTML = `<div class="scan-msg warn">${esc(e.message)}</div>`;
    return;
  }
  const p = r.prefill || {};
  $('#si-hostname').value = p.hostname || '';
  $('#si-brand').value = p.brand || '';
  $('#si-model').value = p.model || '';
  $('#si-serial').value = p.serial || '';
  $('#si-cpu').value = p.cpu || '';
  $('#si-memGB').value = p.memGB || '';
  $('#si-diskGB').value = p.diskGB || '';
  $('#si-owner').value = p.owner || '';
  const depSel = $('#si-department');
  if (depSel) {
    const dv = p.department || '';
    if (dv && !Array.from(depSel.options).some((o) => o.value === dv)) depSel.add(new Option(dv, dv, true, true));
    depSel.value = dv;
  }
  $('#si-location').value = p.location || '';

  const setSel = (id, val) => {
    const el = $(id); if (!el || !val) return;
    const opt = Array.from(el.options).find((o) => o.value === val || o.text === val);
    if (opt) el.value = opt.value;
  };
  setSel('#si-type', p.type);
  setSel('#si-diskType', p.diskType);
  setSel('#si-status', p.status);

  const banner = $('#siMatched');
  if (r.matched) {
    banner.className = 'scan-banner ok';
    banner.innerHTML = `${ico('check', 16)} <div><b>${esc(r.message)}</b>
      <p>已自动带出该机器的完整信息，核对无误后可直接入库或补充资产信息。</p>
      <a href="#/devices/${encodeURIComponent(p.deviceId)}">查看设备详情 →</a></div>`;
    banner.classList.remove('hidden');
    box.innerHTML = `<div class="scan-msg ok">匹配到台账设备：<b>${esc(p.hostname)}</b>，品牌型号序列号已自动填充</div>`;
    if (!p.assetNo) $('#si-assetNo').value = '';
  } else {
    banner.className = 'scan-banner info';
    banner.innerHTML = `${ico('info', 16)} <div><b>新设备，未在台账中</b>
      <p>已按条码解析出 ${p.serial ? '序列号 ' + esc(p.serial) : '部分信息'}${p.brand ? '，品牌 ' + esc(p.brand) : ''}${p.model ? '，型号 ' + esc(p.model) : ''}。</p></div>`;
    banner.classList.remove('hidden');
    box.innerHTML = `<div class="scan-msg">${esc(r.message)}</div>`;
    if (!$('#si-hostname').value && p.serial) $('#si-hostname').value = p.serial;
  }
}

async function submitStockin() {
  const btn = $('#siSave');
  const hostname = $('#si-hostname').value.trim();
  if (!hostname) { $('#siErr').textContent = '请填写设备名称'; $('#si-hostname').focus(); return; }
  btn.disabled = true;
  try {
    const payload = {
      hostname,
      brand: $('#si-brand').value.trim(),
      model: $('#si-model').value.trim(),
      serial: $('#si-serial').value.trim(),
      type: $('#si-type').value,
      cpu: $('#si-cpu').value.trim(),
      memGB: Number($('#si-memGB').value) || 0,
      diskGB: Number($('#si-diskGB').value) || 0,
      diskType: $('#si-diskType').value,
      assetNo: $('#si-assetNo').value.trim(),
      department: $('#si-department').value.trim(),
      location: $('#si-location').value.trim(),
      owner: $('#si-owner').value.trim(),
      status: $('#si-status').value,
      notes: $('#si-notes').value.trim(),
      scanCode: STOCKIN_SCAN,
    };
    const r = await api('/api/stockin', { method: 'POST', body: JSON.stringify(payload) });
    toast('入库成功，资产编号 ' + r.assetNo);
    await loadDevices();
    location.hash = '#/devices/' + encodeURIComponent(r.device.id);
  } catch (e) {
    $('#siErr').textContent = e.message;
  }
  btn.disabled = false;
}

function renderNoPerm(name) {
  setTitle(name || '无权限', '');
  $('#view').innerHTML = `<div class="card"><div class="empty">
    <h4>没有访问权限</h4>
    <p>当前账号（${esc((state.user && state.user.roleName) || '')}）无权访问「${esc(name)}」，请联系系统管理员。</p>
    <div style="margin-top:14px"><a class="btn" href="#/overview">返回概览</a></div>
  </div></div>`;
}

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

/* ==================================================================
 *  三、领用 / 借用单
 * ================================================================== */
let FORMS_CACHE = [];
let CONS_CACHE = [];

/* ---------------- 领用与借出（卡片式） ---------------- */
function renderFormsView() {
  setTitle('领用与借出');
  if (!state.formTab) state.formTab = 'asset';
  if (!state.formMode) state.formMode = 'cards';
  const isAssetTab = state.formTab === 'asset';

  $('#view').innerHTML = `
    <div class="filter-card card">
      <div class="filter-row">
        <button class="chip ${isAssetTab ? 'active' : ''}" data-ftab="asset">${ico('monitor', 14)} 电脑</button>
        ${canPerm('printer.view') ? `<button class="chip ${!isAssetTab ? 'active' : ''}" data-ftab="cons">${ico('bag', 14)} 打印机耗材</button>` : ''}
        <div class="search" style="max-width:260px">
          ${ico('search', 16)}
          <input id="loanSearch" placeholder="搜索资产名称 / 使用人 / 部门">
        </div>
        ${isAssetTab ? `
        <select class="fsel" id="loanStatus">
          <option value="">使用中</option>
          <option value="overdue">已逾期</option>
          <option value="all">全部记录</option>
        </select>` : ''}
        <div class="spacer"></div>
        ${canPerm('form.create') ? `
          <button class="qbtn" id="loanListBtn">${ico('log', 15)} 单据列表</button>
          <button class="qbtn primary" id="loanNewBtn">${ico('plus', 15)} 领用/借用登记</button>` : ''}
      </div>
    </div>
    <div id="loanCards"><div class="muted" style="padding:24px;text-align:center">加载中…</div></div>
  `;

  $('#loanStatus') && ($('#loanStatus').value = state.loanStatus || '');

  const draw = () => {
    if (isAssetTab) drawLoanCards($('#loanSearch').value || '');
    else drawConsCards($('#loanSearch').value || '');
  };

  $('#loanSearch').addEventListener('input', draw);
  $$('.chip[data-ftab]').forEach((c) => c.addEventListener('click', () => {
    state.formTab = c.dataset.ftab;
    renderFormsView();
  }));
  const ls = $('#loanStatus');
  if (ls) ls.addEventListener('change', () => { state.loanStatus = ls.value; draw(); });
  const lb = $('#loanListBtn');
  if (lb) lb.addEventListener('click', () => { state.formMode = 'table'; location.hash = '#/formlist'; });
  const nb = $('#loanNewBtn');
  if (nb) nb.addEventListener('click', () => openNewFormModal('receive'));

  Promise.all([
    api('/api/forms').then((r) => { FORMS_CACHE = r.forms || []; }),
    api('/api/consumables').then((r) => { CONS_CACHE = r.rows || []; }).catch(() => { CONS_CACHE = []; }),
  ]).then(draw).catch(draw);
}

function loanCardsHtml(rows) {
  if (!rows.length) {
    return '<div class="card"><div class="empty"><h4>没有使用中的记录</h4><p>点击右上角「领用/借用登记」为员工登记设备领用</p></div></div>';
  }
  const nowT = Date.now();
  return rows.map((x) => {
    const { f, it, dev } = x;
    const dl = f.type === 'borrow' && f.expectReturn ? Math.ceil((f.expectReturn - nowT) / 86400000) : null;
    const badges = [
      f.type === 'borrow' ? '<span class="badge blue">借用</span>' : '<span class="badge">领用</span>',
      '<span class="badge on">使用中</span>',
      dl == null ? '' : dl < 0 ? `<span class="badge danger">已逾期 ${-dl} 天</span>` : dl === 0 ? '<span class="badge warn">今天到期</span>' : `<span class="badge warn">剩 ${dl} 天</span>`,
    ].filter(Boolean).join('');
    const devId = (dev && dev.id) || it.id;
    return `<div class="card loan-card">
      <div class="lc-head">
        <div class="lc-title"><b>${esc(it.hostname || it.model || '设备')}</b><span class="mono">${esc(it.serial || it.assetNo || f.no)}</span></div>
        <div class="lc-badges">${badges}</div>
      </div>
      <div class="lc-meta">
        <span><i>使用人</i>${esc(f.applicant)}</span>
        <span><i>部门</i>${esc(f.department || '—')}</span>
        <span><i>电话</i>${esc(f.phone || '—')}</span>
        <span><i>备注</i>${esc(f.reason || f.note || '—')}</span>
        <span><i>${f.type === 'borrow' ? '归还' : '借出日期'}</i>${f.type === 'borrow' && f.expectReturn ? dt(f.expectReturn).slice(0, 10) : (f.signedAt ? dt(f.signedAt).slice(0, 10) : '—')}</span>
      </div>
      <div class="lc-ops">
        <a class="rbtn" href="#/devices/${encodeURIComponent(devId)}">查看</a>
        <a class="rbtn" href="#/forms/${encodeURIComponent(f.id)}">签名清单</a>
        ${canPerm('device.transfer') ? `<button class="rbtn" data-loan="transfer" data-dev="${esc(devId)}">转交</button>` : ''}
        ${canPerm('form.return') ? `<button class="rbtn success" data-loan="return" data-fid="${esc(f.id)}" data-item="${esc(it.id)}">归还</button>` : ''}
        ${canPerm('form.delete') ? `<button class="rbtn danger" data-loan="del" data-fid="${esc(f.id)}">删除</button>` : ''}
      </div>
    </div>`;
  }).join('');
}

function drawLoanCards(kw) {
  const box = $('#loanCards');
  if (!box) return;
  const status = state.loanStatus || '';
  const nowT = Date.now();
  const rows = [];
  for (const f of FORMS_CACHE) {
    if (f.status !== 'signed') continue;
    for (const it of f.items || []) {
      const dev = (state.devices || []).find((d) => d.id === it.id);
      const stillOut = dev && dev.asset && dev.asset.owner === f.applicant;
      if (!stillOut) continue;
      const dl = f.type === 'borrow' && f.expectReturn ? Math.ceil((f.expectReturn - nowT) / 86400000) : null;
      if (status === 'overdue' && !(dl != null && dl < 0)) continue;
      const q = String(kw || '').toLowerCase();
      if (q && ![it.hostname, f.applicant, f.department, it.assetNo, it.serial].join(' ').toLowerCase().includes(q)) continue;
      rows.push({ f, it, dev, dl });
    }
  }
  box.innerHTML = loanCardsHtml(rows);
  bindLoanOps();
}

function bindLoanOps() {
  $$('#loanCards [data-loan]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const act = btn.dataset.loan;
      if (act === 'transfer') {
        const dev = (state.devices || []).find((d) => d.id === btn.dataset.dev);
        if (dev && typeof openTransferModal === 'function') openTransferModal(dev);
        return;
      }
      if (act === 'return') {
        if (!confirm('确认该设备已归还入库？归还后设备状态改为「备用」，使用人清空。')) return;
        try {
          await api('/api/forms/' + encodeURIComponent(btn.dataset.fid) + '/return', {
            method: 'POST', body: JSON.stringify({ itemId: btn.dataset.item }),
          });
          toast('已归还入库');
          const r = await api('/api/forms'); FORMS_CACHE = r.forms || [];
          await loadDevices();
          drawLoanCards($('#loanSearch') ? $('#loanSearch').value : '');
        } catch (e) { toast(e.message); }
        return;
      }
      if (act === 'del') {
        if (!confirm('确定删除该单据吗？删除后记录不可恢复。')) return;
        try {
          await api('/api/forms/' + encodeURIComponent(btn.dataset.fid), { method: 'DELETE' });
          toast('单据已删除');
          const r = await api('/api/forms'); FORMS_CACHE = r.forms || [];
          drawLoanCards($('#loanSearch') ? $('#loanSearch').value : '');
        } catch (e) { toast(e.message); }
      }
    });
  });
}

function drawConsCards(kw) {
  const box = $('#loanCards');
  if (!box) return;
  const takes = [];
  for (const c of CONS_CACHE) {
    for (const t of c.takes || []) {
      const q = String(kw || '').toLowerCase();
      if (q && ![c.name, t.taker, t.department].join(' ').toLowerCase().includes(q)) continue;
      takes.push({ c, t });
    }
  }
  takes.sort((a, b) => b.t.at - a.t.at);
  if (!takes.length) {
    box.innerHTML = '<div class="card"><div class="empty"><h4>没有耗材领用记录</h4><p>到「打印机设备」页为员工登记耗材领用</p></div></div>';
    return;
  }
  box.innerHTML = takes.map(({ c, t }) => `
    <div class="card loan-card">
      <div class="lc-head">
        <div class="lc-title"><b>${esc(c.name)}</b><span>${esc(c.brand || '')} ${esc(c.model || '')}</span></div>
        <div class="lc-badges"><span class="badge">领用</span><span class="badge on">使用中</span></div>
      </div>
      <div class="lc-meta">
        <span><i>领用人</i>${esc(t.taker || '—')}</span>
        <span><i>部门</i>${esc(t.department || '—')}</span>
        <span><i>数量</i>${t.qty} ${esc(c.unit || '')}</span>
        <span><i>日期</i>${esc(t.date || '')}</span>
        <span><i>备注</i>${esc(t.note || '—')}</span>
      </div>
      <div class="lc-ops">
        ${canPerm('printer.manage') ? `<button class="rbtn success" data-cons="${esc(c.id)}" data-qty="${t.qty}" data-at="${t.at}">归还入库</button>` : ''}
      </div>
    </div>`).join('');
  $$('#loanCards [data-cons]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('确认归还入库 ' + btn.dataset.qty + ' 个？')) return;
      try {
        await api('/api/consumables/' + encodeURIComponent(btn.dataset.cons) + '/restore', {
          method: 'POST', body: JSON.stringify({ qty: Number(btn.dataset.qty), at: Number(btn.dataset.at) }),
        });
        toast('已归还入库');
        const r = await api('/api/consumables'); CONS_CACHE = r.rows || [];
        drawConsCards($('#loanSearch') ? $('#loanSearch').value : '');
      } catch (e) { toast(e.message); }
    });
  });
}

/* ---------------- 单据列表（旧表格视图） ---------------- */
function renderFormListView() {
  setTitle('单据列表');
  $('#view').innerHTML = `
    <div class="toolbar">
      <button class="qbtn" id="backLoan">${ico('back', 15)} 返回领用与借出</button>
      <div class="spacer"></div>
      ${canPerm('form.create') ? `<button class="qbtn primary" id="newReceive">${ico('plus', 15)} 领用单</button>
      <button class="qbtn primary" id="newBorrow">${ico('plus', 15)} 借用单</button>` : ''}
    </div>
    <div class="card table-card">
      <div class="table-scroll">
        <table class="forms-table">
          <thead><tr><th>单号</th><th>类型</th><th>领用 / 借用人</th><th>设备</th><th>状态</th><th>创建时间</th><th></th></tr></thead>
          <tbody id="formRows">${formRowsHtml(FORMS_CACHE)}</tbody>
        </table>
      </div>
    </div>`;
  $('#backLoan').addEventListener('click', () => { state.formMode = 'cards'; location.hash = '#/forms'; });
  const nr = $('#newReceive'); if (nr) nr.addEventListener('click', () => openNewFormModal('receive'));
  const nb = $('#newBorrow'); if (nb) nb.addEventListener('click', () => openNewFormModal('borrow'));
  const load = () => api('/api/forms').then((r) => {
    FORMS_CACHE = r.forms || [];
    $('#formRows').innerHTML = formRowsHtml(FORMS_CACHE);
    bindFormRows();
  }).catch(() => {});
  bindFormRows();
  load();
}

function formRowsHtml(rows) {
  if (!rows.length) return '<tr><td colspan="7"><div class="empty"><h4>还没有单据</h4><p>点击右上角「领用单 / 借用单」新建</p></div></td></tr>';
  const STATUS = { pending: ['待签署', 'warn'], signed: ['已生效', 'on'], void: ['已作废', 'off'] };
  return rows.map((f) => {
    const st = STATUS[f.status] || ['—', ''];
    return `<tr data-fid="${esc(f.id)}">
      <td><b class="mono">${esc(f.no)}</b></td>
      <td>${f.type === 'borrow' ? '<span class="badge blue">借用</span>' : '<span class="badge">领用</span>'}</td>
      <td><div style="font-weight:500">${esc(f.applicant)}</div><div style="font-size:11.5px;color:var(--muted-2)">${esc(f.department || '—')}</div></td>
      <td>${(f.items || []).length} 台</td>
      <td><span class="badge ${st[1]}">${st[0]}</span></td>
      <td style="color:var(--muted)">${dt(f.createdAt)}</td>
      <td style="text-align:right"><a class="btn btn-sm" href="#/forms/${esc(f.id)}">查看</a></td>
    </tr>`;
  }).join('');
}

function bindFormRows() {
  $$('#formRows tr[data-fid]').forEach((tr) => {
    tr.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      location.hash = '#/forms/' + encodeURIComponent(tr.dataset.fid);
    });
  });
}

function openNewFormModal(type, presetIds) {
  const t = type === 'borrow' ? 'borrow' : 'receive';
  const devs = state.devices.filter((d) => !d.manual || true);
  openSheet({
    title: t === 'borrow' ? '新建设备借用单' : '新建设备领用单',
    sub: '选择设备并填写信息，生成后打印签字即可',
    maxWidth: '640px',
    body: `
      <div class="form-grid">
        <div class="field"><label>${t === 'borrow' ? '借用人' : '领用人'} <em>*</em></label><input id="nf-applicant" maxlength="40" placeholder="姓名"></div>
        <div class="field"><label>部门</label>
          <select id="nf-department">
            <option value="">未分部门</option>
            ${optAll().departments.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>联系电话</label><input id="nf-phone" maxlength="30" placeholder="选填"></div>
        <div class="field"><label>资产管理员</label><input id="nf-keeper" maxlength="40" value="${esc((state.user && state.user.name) || '')}"></div>
        ${t === 'borrow' ? `<div class="field"><label>借用天数</label><input id="nf-days" type="number" min="0" max="3650" value="30"></div>` : ''}
        <div class="field ${t === 'borrow' ? '' : 'full'}"><label>用机场景</label>
          <select id="nf-reason-sel">
            <option value="新人入职配机">新人入职配机</option>
            <option value="更换使用人">更换使用人</option>
            <option value="备用机借用">备用机借用</option>
            <option value="离职电脑收回">离职电脑收回</option>
            <option value="设备维修临时替换">设备维修临时替换</option>
            <option value="项目临时用机">项目临时用机</option>
            <option value="出差 / 外勤借用">出差 / 外勤借用</option>
            <option value="会议 / 培训用机">会议 / 培训用机</option>
            <option value="测试 / 开发用机">测试 / 开发用机</option>
            <option value="__custom__">其他（手动填写）…</option>
          </select>
        </div>
        <div class="field full" id="nf-reason-custom" style="display:none"><label>自定义用途 / 备注</label><input id="nf-reason" maxlength="200" placeholder="填写具体用途"></div>
        <div class="field full">
          <label>选择设备 <em>*</em> <span id="nf-count" style="color:var(--muted-2);font-weight:400"></span></label>
          <div class="pick-box">
            <input id="nf-search" placeholder="搜索设备名 / 资产编号 / 使用人" autocomplete="off">
            <div class="pick-list" id="nf-list"></div>
          </div>
        </div>
      </div>
      <div class="form-err" id="nf-err"></div>`,
    foot: `<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="nf-save">生成单据</button>`,
    onMount(root) {
      const picked = new Set(presetIds || []);
      const listEl = $('#nf-list', root);
      const draw = (kw) => {
        const q = String(kw || '').toLowerCase();
        const rows = devs.filter((d) => !q || [d.hostname, d.asset.assetNo, d.owner, d.asset.department].join(' ').toLowerCase().includes(q)).slice(0, 200);
        listEl.innerHTML = rows.map((d) => `<label class="pick-row">
          <input type="checkbox" value="${esc(d.id)}" ${picked.has(d.id) ? 'checked' : ''}>
          <span class="pr-main"><b>${esc(d.hostname)}</b><em>${esc(d.asset.assetNo || '无编号')} · ${esc(d.owner || '未分配')} · ${esc(d.asset.department || '—')}</em></span>
          <span class="badge ${d.online ? 'on' : 'off'}">${d.manual ? '台账' : d.online ? '在线' : '离线'}</span>
        </label>`).join('') || '<div class="pick-empty">没有匹配的设备</div>';
        listEl.querySelectorAll('input[type=checkbox]').forEach((cb) => {
          cb.addEventListener('change', () => {
            if (cb.checked) picked.add(cb.value); else picked.delete(cb.value);
            updateCount();
          });
        });
        updateCount();
      };
      const updateCount = () => {
        const n = $('#nf-count', root);
        if (n) n.textContent = '已选 ' + picked.size + ' 台';
      };
      draw('');
      $('#nf-search', root).addEventListener('input', (e) => draw(e.target.value));

      /* 用机场景：下拉预设，选"其他"时显示自定义输入框 */
      const reasonSel = $('#nf-reason-sel', root);
      const reasonBox = $('#nf-reason-custom', root);
      const reasonInput = $('#nf-reason', root);
      reasonSel.addEventListener('change', () => {
        const custom = reasonSel.value === '__custom__';
        reasonBox.style.display = custom ? '' : 'none';
        if (!custom) reasonInput.value = '';
      });
      reasonInput.value = reasonSel.value === '__custom__' ? '' : reasonSel.value;

      $('#nf-save', root).addEventListener('click', async () => {
        const applicant = $('#nf-applicant', root).value.trim();
        const errEl = $('#nf-err', root);
        if (!applicant) { errEl.textContent = '请填写' + (t === 'borrow' ? '借用人' : '领用人'); return; }
        if (!picked.size) { errEl.textContent = '请至少选择一台设备'; return; }
        const reason = reasonSel.value === '__custom__' ? reasonInput.value.trim() : reasonSel.value;
        if (!reason) { errEl.textContent = '请填写具体用途'; return; }
        const btn = $('#nf-save', root);
        btn.disabled = true;
        try {
          const r = await api('/api/forms', {
            method: 'POST',
            body: JSON.stringify({
              type: t,
              applicant,
              department: $('#nf-department', root).value.trim(),
              phone: $('#nf-phone', root).value.trim(),
              keeper: $('#nf-keeper', root).value.trim(),
              borrowDays: t === 'borrow' ? Number($('#nf-days', root).value) || 0 : 0,
              reason,
              deviceIds: Array.from(picked),
            }),
          });
          closeSheet();
          FORMS_CACHE = [];
          toast('已生成单据 ' + r.form.no);
          location.hash = '#/forms/' + encodeURIComponent(r.form.id);
        } catch (e) {
          errEl.textContent = e.message;
          btn.disabled = false;
        }
      });
    },
  });
}

async function renderFormView(id) {
  setTitle('单据详情', '');
  let data;
  try {
    data = await api('/api/forms/' + encodeURIComponent(id));
  } catch (e) {
    $('#view').innerHTML = `<div class="card"><div class="empty"><h4>单据不存在</h4><p>${esc(e.message)}</p>
      <div style="margin-top:14px"><a class="btn" href="#/forms">返回单据列表</a></div></div></div>`;
    return;
  }
  const f = data.form;
  const s = state.settings || {};
  const isBorrow = f.type === 'borrow';
  const sigs = f.signatures || {};
  const statusMap = { pending: ['待签署', 'warn'], signed: ['已生效', 'on'], void: ['已作废', 'off'] };
  const st = statusMap[f.status] || ['—', ''];

  setTitle(f.no, (isBorrow ? '设备借用单' : '设备领用单') + ' · ' + f.applicant);

  const sigCard = (role, label, name) => {
    const sig = sigs[role];
    return `<div class="sig-card ${sig ? 'signed' : ''}">
      <div class="sg-label">${label}</div>
      <div class="sg-name">${esc((sig && sig.name) || name || '')}</div>
      <div class="sg-body">
        ${sig && sig.file
          ? `<img src="/api/signs/${esc(sig.file)}" alt="签名">`
          : sig
            ? '<div class="sg-paper">已纸质签字</div>'
            : '<div class="sg-empty">待签字</div>'}
      </div>
      <div class="sg-meta">${sig ? dt(sig.at) + (sig.mode === 'electronic' ? ' · 电子签' : ' · 纸质签') : ''}</div>
      ${canPerm('form.sign') && f.status !== 'void' ? `<div class="sg-actions">
        <button class="btn btn-sm" data-sign="${role}">${sig ? '重新签署' : '签署'}</button>
      </div>` : ''}
    </div>`;
  };

  $('#view').innerHTML = `
    <button class="btn btn-ghost btn-sm back-btn no-print" onclick="location.hash='#/forms'">${ico('back', 15)} 返回单据列表</button>

    <div class="print-bar no-print">
      <div class="pb-group" style="gap:8px">
        <span class="badge ${st[1]}">${st[0]}</span>
        <span class="badge blue">${isBorrow ? '借用' : '领用'}</span>
      </div>
      <div class="pb-group pb-hint">${f.items.length} 台设备 · ${esc(f.applicant)}</div>
      <div class="spacer"></div>
      <button class="btn" id="printForm">${ico('print', 15)} 打印单据</button>
      ${canPerm('form.void') && f.status === 'pending' ? `<button class="btn" id="voidForm" style="color:var(--danger)">作废</button>` : ''}
      ${canPerm('form.delete') ? `<button class="btn" id="delForm" style="color:var(--danger)">删除</button>` : ''}
    </div>

    <div class="doc-wrap">
      <div class="doc-paper" id="formPaper">
        <div class="doc-head">
          <div class="doc-org">${esc(s.org || s.title || '')}</div>
          <h1>${isBorrow ? '设备借用单' : '设备领用单'}</h1>
          <div class="doc-no">编号：${esc(f.no)}</div>
        </div>
        <table class="doc-meta">
          <tr>
            <td><span>${isBorrow ? '借用人' : '领用人'}</span><b>${esc(f.applicant)}</b></td>
            <td><span>部门</span><b>${esc(f.department || '')}</b></td>
            <td><span>联系电话</span><b>${esc(f.phone || '')}</b></td>
          </tr>
          <tr>
            <td><span>用途</span><b>${esc(f.reason || '')}</b></td>
            <td><span>${isBorrow ? '借用期限' : '领用日期'}</span><b>${isBorrow ? (f.borrowDays ? f.borrowDays + ' 天' : '') : dt(f.createdAt).slice(0, 10)}</b></td>
            <td><span>经办人</span><b>${esc(f.createdByName || '')}</b></td>
          </tr>
        </table>

        <table class="doc-table">
          <thead><tr><th style="width:36px">序号</th><th>设备名称</th><th>资产编号</th><th>品牌型号</th><th>序列号</th></tr></thead>
          <tbody>
            ${f.items.map((it, i) => `<tr>
              <td style="text-align:center">${i + 1}</td>
              <td>${esc(it.hostname)}</td>
              <td>${esc(it.assetNo || '')}</td>
              <td>${esc([it.brand, it.model].filter(Boolean).join(' '))}</td>
              <td class="mono" style="font-size:10.5px">${esc(it.serial || '')}</td>
            </tr>`).join('')}
          </tbody>
        </table>

        <div class="doc-terms">
          <b>说明与承诺</b>
          <p>1. 以上设备属公司固定资产，${isBorrow ? '借用期间' : '领用后'}由本人负责保管与日常维护，不得擅自转借、拆改或带离公司。</p>
          <p>2. 因人为原因造成损坏或遗失的，按公司资产管理规定承担相应责任。</p>
          <p>${isBorrow ? '3. 借用到期应按时归还，如需续借请提前告知资产管理员。' : '3. 岗位变动或离职时，应将设备完整交回资产管理员。'}</p>
        </div>

        <div class="doc-signs">
          <div class="doc-sign">
            <span>${isBorrow ? '借用人' : '领用人'}签字</span>
            <div class="ds-img">${sigs.applicant && sigs.applicant.file ? `<img src="/api/signs/${esc(sigs.applicant.file)}">` : ''}</div>
            <em>日期：${sigs.applicant ? dt(sigs.applicant.at).slice(0, 10) : '　　年　　月　　日'}</em>
          </div>
          <div class="doc-sign">
            <span>资产管理员签字</span>
            <div class="ds-img">${sigs.keeper && sigs.keeper.file ? `<img src="/api/signs/${esc(sigs.keeper.file)}">` : ''}</div>
            <em>日期：${sigs.keeper ? dt(sigs.keeper.at).slice(0, 10) : '　　年　　月　　日'}</em>
          </div>
          <div class="doc-sign">
            <span>部门负责人签字</span>
            <div class="ds-img">${sigs.manager && sigs.manager.file ? `<img src="/api/signs/${esc(sigs.manager.file)}">` : ''}</div>
            <em>日期：${sigs.manager ? dt(sigs.manager.at).slice(0, 10) : '　　年　　月　　日'}</em>
          </div>
        </div>
        ${f.note ? `<div class="doc-note">备注：${esc(f.note)}</div>` : ''}
      </div>
    </div>

    <div class="card no-print" style="margin-top:16px">
      <div class="card-head"><h3>签署状态</h3><span class="sub">纸质单签字后点「签署」登记即可；也可直接手写电子签名</span></div>
      <div class="card-body">
        <div class="sig-grid">
          ${sigCard('applicant', isBorrow ? '借用人' : '领用人', f.applicant)}
          ${sigCard('keeper', '资产管理员', f.keeper || '')}
          ${sigCard('manager', '部门负责人', '')}
        </div>
      </div>
    </div>`;

  $('#printForm').addEventListener('click', async () => {
    try {
      await api('/api/audit/print', { method: 'POST', body: JSON.stringify({ kind: '单据', title: f.no, count: 1, names: f.applicant }) });
    } catch (_) {}
    window.print();
  });
  const vf = $('#voidForm');
  if (vf) vf.addEventListener('click', async () => {
    if (!confirm('作废后单据不可再签署，确定吗？')) return;
    try { await api('/api/forms/' + f.id + '/void', { method: 'POST' }); toast('已作废'); renderFormView(f.id); } catch (e) { toast(e.message); }
  });
  const df = $('#delForm');
  if (df) df.addEventListener('click', async () => {
    if (!confirm('删除后不可恢复，确定删除该单据？')) return;
    try { await api('/api/forms/' + f.id, { method: 'DELETE' }); FORMS_CACHE = []; toast('已删除'); location.hash = '#/forms'; } catch (e) { toast(e.message); }
  });
  $$('[data-sign]').forEach((b) => b.addEventListener('click', () => openSignDialog(f, b.dataset.sign)));
}

function openSignDialog(f, role) {
  const labelMap = { applicant: f.type === 'borrow' ? '借用人' : '领用人', keeper: '资产管理员', manager: '部门负责人' };
  const roleLabel = labelMap[role] || role;
  const defName = role === 'applicant' ? f.applicant : role === 'keeper' ? (f.keeper || (state.user && state.user.name) || '') : '';
  const hasOwn = !!(state.user && state.user.hasSignature);

  openSheet({
    title: roleLabel + '签字',
    sub: '可以手写电子签名，也可以先在纸上签好再点「仅登记」',
    maxWidth: '560px',
    body: `
      <div class="field"><label>签字人姓名</label><input id="sg-name" maxlength="40" value="${esc(defName)}"></div>
      <div class="sign-tabs">
        <button class="chip active" data-mode="draw">手写电子签名</button>
        ${hasOwn ? '<button class="chip" data-mode="own">使用我的签名档</button>' : ''}
        <button class="chip" data-mode="paper">纸质已签字，仅登记</button>
      </div>
      <div class="sign-panel" id="sg-draw">
        <canvas id="sg-canvas" class="sign-canvas"></canvas>
        <div class="sign-tools">
          <span>用手指或鼠标在框内签名</span>
          <button class="btn btn-sm" id="sg-clear">清除</button>
        </div>
      </div>
      ${hasOwn ? '<div class="sign-panel hidden" id="sg-own"><p style="color:var(--muted);font-size:13px">将使用你在账号里保存的签名图片。</p><img class="own-sig" src="' + esc(state.user.signatureUrl) + '?t=' + Date.now() + '"></div>' : ''}
      <div class="sign-panel hidden" id="sg-paper"><p style="color:var(--muted);font-size:13px">适用于：打印纸质单据 → 本人手写签字 → 回到系统登记「已签字」。</p></div>
      <div class="form-err" id="sg-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="sg-save">确认签署</button>',
    onMount(root) {
      let mode = 'draw';
      const canvas = $('#sg-canvas', root);
      const pad = makeSignPad(canvas);
      $$('.sign-tabs .chip', root).forEach((c) => c.addEventListener('click', () => {
        mode = c.dataset.mode;
        $$('.sign-tabs .chip', root).forEach((x) => x.classList.toggle('active', x === c));
        ['draw', 'own', 'paper'].forEach((m) => { const el = $('#sg-' + m, root); if (el) el.classList.toggle('hidden', m !== mode); });
      }));
      $('#sg-clear', root).addEventListener('click', pad.clear);
      $('#sg-save', root).addEventListener('click', async () => {
        const errEl = $('#sg-err', root);
        const name = $('#sg-name', root).value.trim();
        if (!name) { errEl.textContent = '请填写签字人姓名'; return; }
        let dataUrl = '';
        if (mode === 'draw') {
          if (pad.isEmpty()) { errEl.textContent = '请先在框内签名'; return; }
          dataUrl = pad.toDataURL();
        }
        const btn = $('#sg-save', root);
        btn.disabled = true;
        try {
          await api('/api/forms/' + f.id + '/sign', {
            method: 'POST',
            body: JSON.stringify({ role, name, dataUrl: mode === 'draw' ? dataUrl : '', useOwnSignature: mode === 'own', note: mode === 'paper' ? '纸质签字' : '' }),
          });
          closeSheet();
          toast('已签署');
          renderFormView(f.id);
        } catch (e) {
          errEl.textContent = e.message;
          btn.disabled = false;
        }
      });
    },
  });
}

/* 手写签名板 */
function makeSignPad(canvas) {
  if (!canvas) return { clear() {}, isEmpty() { return true; }, toDataURL() { return ''; } };
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(320, rect.width || 480);
  const h = 180;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = '100%';
  canvas.style.height = h + 'px';
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#111827';
  let drawing = false;
  let empty = true;

  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    const p = e.touches ? e.touches[0] : e;
    return { x: p.clientX - r.left, y: p.clientY - r.top };
  };
  const down = (e) => { e.preventDefault(); drawing = true; empty = false; const p = pos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); };
  const move = (e) => { if (!drawing) return; e.preventDefault(); const p = pos(e); ctx.lineTo(p.x, p.y); ctx.stroke(); };
  const up = () => { drawing = false; };

  canvas.addEventListener('mousedown', down);
  canvas.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
  canvas.addEventListener('touchstart', down, { passive: false });
  canvas.addEventListener('touchmove', move, { passive: false });
  canvas.addEventListener('touchend', up);

  return {
    clear() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      empty = true;
    },
    isEmpty() { return empty; },
    toDataURL() {
      // 裁掉大块空白，减小体积
      const tmp = document.createElement('canvas');
      tmp.width = canvas.width;
      tmp.height = canvas.height;
      tmp.getContext('2d').drawImage(canvas, 0, 0);
      return tmp.toDataURL('image/png');
    },
  };
}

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

/* ==================================================================
 *  六、用户管理（需 user.manage 权限）
 * ================================================================== */

/* 权限点数据：登录后拉取一次并缓存 */
async function ensurePerms() {
  if (state.permsDef && state.rolePerms) return;
  try {
    const r = await api('/api/perms');
    state.permsDef = r.perms || [];
    state.rolePerms = {};
    state.roleList = r.roles || [];
    (r.roles || []).forEach((x) => { state.rolePerms[x.key] = x.perms || []; });
  } catch (_) {
    state.permsDef = [];
    state.rolePerms = {};
  }
}

function roleDefPerms(role) {
  if (role === 'admin') return (state.permsDef || []).map((p) => p.key);
  return (state.rolePerms && state.rolePerms[role]) || [];
}

/** 权限勾选面板：角色默认项锁定，其余可单独授权 */
function permPickerHtml(role, grants) {
  const def = roleDefPerms(role);
  const g = Array.isArray(grants) ? grants : [];
  const groups = [];
  const map = {};
  (state.permsDef || []).forEach((p) => {
    if (!map[p.group]) { map[p.group] = { name: p.group, items: [] }; groups.push(map[p.group]); }
    map[p.group].items.push(p);
  });
  if (role === 'admin') {
    return '<div class="perm-admin-tip">系统管理员默认拥有全部权限，无需单独授权。</div>';
  }
  return groups.map((grp) => `
    <div class="perm-group">
      <div class="perm-group-head">${esc(grp.name)}</div>
      ${grp.items.map((p) => {
        const isDef = def.indexOf(p.key) >= 0;
        const on = isDef || g.indexOf(p.key) >= 0;
        return `<label class="perm-item ${isDef ? 'fixed' : ''}">
          <input type="checkbox" data-perm-key="${p.key}" ${on ? 'checked' : ''} ${isDef ? 'disabled' : ''}>
          <span class="perm-text"><b>${esc(p.name)}${isDef ? '<i class="perm-tag">角色默认</i>' : ''}</b><em>${esc(p.desc)}</em></span>
        </label>`;
      }).join('')}
    </div>`).join('');
}

/** 读取额外授权的权限点（角色默认项不算） */
function readPermPicker(root) {
  return Array.prototype.slice.call(root.querySelectorAll('input[data-perm-key]'))
    .filter((el) => el.checked && !el.disabled)
    .map((el) => el.dataset.permKey);
}

async function renderUsersView() {
  if (!canPerm('user.manage')) { renderNoPerm('用户与权限'); return; }
  await ensurePerms();
  setTitle('用户与权限', '添加账号、分配角色，并按需单独授权');
  let data;
  try { data = await api('/api/users'); } catch (e) { renderNoPerm('用户与权限'); return; }
  const users = data.users || [];
  const roles = (state.roleList && state.roleList.length ? state.roleList : (state.settings && state.settings.roles) || []);
  const nameOf = (k) => ((state.permsDef || []).find((p) => p.key === k) || {}).name || k;

  $('#view').innerHTML = `
    <div class="toolbar">
      <div class="toolbar-count">共 ${users.length} 个账号 · 在线 ${users.filter((u) => u.onlineCount > 0).length} 人</div>
      <div class="spacer"></div>
      <button class="btn btn-sm btn-primary" id="newUser">${ico('plus', 14)} 添加账号</button>
    </div>
    <div class="card table-card">
      <div class="table-scroll">
        <table class="user-table">
          <thead><tr><th>姓名</th><th>账号</th><th>角色</th><th>权限</th><th>部门</th><th>状态</th><th>最近登录</th><th style="width:230px"></th></tr></thead>
          <tbody>
            ${users.map((u) => {
              const extra = (u.grants || []).filter((k) => (roleDefPerms(u.role)).indexOf(k) < 0);
              return `<tr data-uid="${esc(u.id)}">
              <td><b>${esc(u.name)}</b>${u.id === (state.user && state.user.id) ? '<span class="badge blue" style="margin-left:6px">我</span>' : ''}</td>
              <td class="mono" style="font-size:12.5px">${esc(u.username)}</td>
              <td><span class="badge ${u.role === 'admin' ? 'blue' : u.role === 'operator' ? 'on' : ''}">${esc(u.roleName)}</span></td>
              <td style="font-size:12px">
                ${u.role === 'admin' ? '<span class="badge blue">全部权限</span>'
                  : `<span class="badge">${(u.perms || []).length} 项</span>${extra.length ? `<span class="perm-extra" title="${esc(extra.map(nameOf).join('、'))}">+${extra.length} 额外</span>` : ''}`}
              </td>
              <td>${esc(u.department || '—')}</td>
              <td>${u.enabled === false ? '<span class="badge off">已停用</span>' : u.onlineCount > 0 ? '<span class="badge on">在线</span>' : '<span class="badge">离线</span>'}</td>
              <td style="color:var(--muted);font-size:12.5px">${u.lastLoginAt ? dt(u.lastLoginAt) : '从未'}</td>
              <td style="text-align:right;white-space:nowrap">
                <button class="btn btn-sm" data-userperm="${esc(u.id)}">权限</button>
                <button class="btn btn-sm" data-edit="${esc(u.id)}">编辑</button>
                <button class="btn btn-sm" data-pwd="${esc(u.id)}">重置密码</button>
                ${u.id !== (state.user && state.user.id) ? `<button class="btn btn-sm" data-del="${esc(u.id)}" style="color:var(--danger)">删除</button>` : ''}
              </td>
            </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="card-head"><h3>角色默认权限</h3><span class="sub">在角色基础上可对单个账号额外授权</span></div>
      <div class="card-body">
        ${roles.map((r) => {
          const keys = r.key === 'admin' ? (state.permsDef || []).map((p) => p.key) : (r.perms || []);
          return `<div class="role-row"><b>${esc(r.name)}</b><span>${esc(r.desc)}</span>
            <div class="role-perms">${keys.length ? keys.map((k) => `<i>${esc(nameOf(k))}</i>`).join('') : '<i class="none">仅查看</i>'}</div>
          </div>`;
        }).join('')}
        <p class="ro-tip">${ico('info', 14)} 想让某人也能看屏幕回放、操作日志或删除电脑，点该账号的「权限」单独勾选即可，无需改角色。</p>
      </div>
    </div>`;

  $('#newUser').addEventListener('click', () => openUserModal(null, roles));
  $$('[data-userperm]').forEach((b) => b.addEventListener('click', () => {
    const u = users.find((x) => x.id === b.dataset.userperm);
    openPermModal(u);
  }));
  $$('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    const u = users.find((x) => x.id === b.dataset.edit);
    openUserModal(u, roles);
  }));
  $$('[data-pwd]').forEach((b) => b.addEventListener('click', () => {
    const u = users.find((x) => x.id === b.dataset.pwd);
    openResetPwd(u);
  }));
  $$('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const u = users.find((x) => x.id === b.dataset.del);
    if (!confirm(`确定删除账号「${u.name}（${u.username}）」吗？删除后该账号立即失效。`)) return;
    try { await api('/api/users/' + u.id, { method: 'DELETE' }); toast('已删除'); renderUsersView(); } catch (e) { toast(e.message); }
  }));
}

/** 单独调整某账号的权限 */
function openPermModal(u) {
  const isAdminUser = u.role === 'admin';
  openSheet({
    title: '权限设置',
    sub: u.name + '（' + u.username + '）· ' + (u.roleName || ''),
    maxWidth: '620px',
    body: `${isAdminUser ? '<div class="perm-admin-tip">系统管理员默认拥有全部权限。</div>' : ''}
      <div class="perm-picker" id="p-box">${permPickerHtml(u.role, u.grants || [])}</div>
      <p class="ro-tip" style="margin-top:12px">${ico('info', 14)} 勾选即授权，取消勾选即收回；「角色默认」为角色自带的权限，如需收回请调整该账号的角色。</p>
      <div class="form-err" id="p-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="p-save">保存权限</button>',
    onMount(root) {
      $('#p-save', root).addEventListener('click', async () => {
        try {
          const grants = isAdminUser ? [] : readPermPicker($('#p-box', root));
          await api('/api/users/' + u.id, { method: 'PATCH', body: JSON.stringify({ grants }) });
          closeSheet();
          toast('权限已更新');
          if (u.id === (state.user && state.user.id)) {
            const s = await api('/api/session');
            if (s && s.user) { state.user = s.user; applyRoleUI(); }
          }
          renderUsersView();
        } catch (e) { $('#p-err', root).textContent = e.message; }
      });
    },
  });
}

function openUserModal(u, roles) {
  const isNew = !u;
  openSheet({
    title: isNew ? '添加账号' : '编辑账号',
    sub: isNew ? '为同事分配一个账号，可多端同时登录' : (u.username || ''),
    maxWidth: '640px',
    body: `
      <div class="form-grid">
        <div class="field"><label>账号 <em>*</em></label><input id="u-username" maxlength="24" value="${esc(u ? u.username : '')}" ${isNew ? '' : 'disabled'} placeholder="如 lisi"></div>
        <div class="field"><label>姓名 <em>*</em></label><input id="u-name" maxlength="30" value="${esc(u ? u.name : '')}" placeholder="如 李四"></div>
        ${isNew ? '<div class="field"><label>初始密码 <em>*</em></label><input id="u-pwd" type="text" value="123456" maxlength="30"></div>' : ''}
        <div class="field"><label>角色</label>
          <select id="u-role">${roles.map((r) => `<option value="${r.key}" ${(u ? u.role === r.key : r.key === 'operator') ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
        </div>
        <div class="field"><label>部门</label><input id="u-dept" maxlength="40" value="${esc(u ? u.department || '' : '')}"></div>
        ${isNew ? '' : `<div class="field"><label>账号状态</label>
          <select id="u-enabled"><option value="1" ${u.enabled !== false ? 'selected' : ''}>启用</option><option value="0" ${u.enabled === false ? 'selected' : ''}>停用</option></select></div>`}
      </div>
      <div class="perm-section">
        <div class="perm-section-head">额外权限授权 <span>角色默认以外的权限，按需勾选</span></div>
        <div class="perm-picker" id="u-perms">${permPickerHtml(u ? u.role : 'operator', u ? u.grants || [] : [])}</div>
      </div>
      <div class="form-err" id="u-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="u-save">保存</button>',
    onMount(root) {
      const roleSel = $('#u-role', root);
      roleSel.addEventListener('change', () => {
        const keep = readPermPicker($('#u-perms', root));
        $('#u-perms', root).innerHTML = permPickerHtml(roleSel.value, keep);
      });
      $('#u-save', root).addEventListener('click', async () => {
        const errEl = $('#u-err', root);
        const name = $('#u-name', root).value.trim();
        if (!name) { errEl.textContent = '请填写姓名'; return; }
        const role = roleSel.value;
        const grants = role === 'admin' ? [] : readPermPicker($('#u-perms', root));
        try {
          if (isNew) {
            const username = $('#u-username', root).value.trim();
            const pwd = $('#u-pwd', root).value;
            if (!username) { errEl.textContent = '请填写账号'; return; }
            await api('/api/users', { method: 'POST', body: JSON.stringify({ username, name, password: pwd, role, department: $('#u-dept', root).value.trim(), grants }) });
            toast('账号已创建');
          } else {
            await api('/api/users/' + u.id, { method: 'PATCH', body: JSON.stringify({ name, role, department: $('#u-dept', root).value.trim(), enabled: $('#u-enabled', root).value === '1', grants }) });
            toast('已保存');
          }
          closeSheet();
          renderUsersView();
        } catch (e) { errEl.textContent = e.message; }
      });
    },
  });
}

function openResetPwd(u) {
  openSheet({
    title: '重置密码',
    sub: u.name + '（' + u.username + '）',
    maxWidth: '420px',
    body: `<div class="field"><label>新密码 <em>*</em></label><input id="rp-pwd" type="text" value="123456" maxlength="30"></div>
      <p style="font-size:12px;color:var(--muted-2);margin:10px 0 0">重置后该用户所有已登录设备会被强制退出。</p>
      <div class="form-err" id="rp-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="rp-save">确认重置</button>',
    onMount(root) {
      $('#rp-save', root).addEventListener('click', async () => {
        try {
          await api('/api/users/' + u.id, { method: 'PATCH', body: JSON.stringify({ password: $('#rp-pwd', root).value }) });
          closeSheet(); toast('密码已重置'); renderUsersView();
        } catch (e) { $('#rp-err', root).textContent = e.message; }
      });
    },
  });
}

function openChangePwdModal() {
  openSheet({
    title: '修改我的密码',
    sub: '修改后需要重新登录',
    maxWidth: '420px',
    body: `<div class="field"><label>原密码</label><input id="cp-old" type="password" maxlength="40"></div>
      <div class="field" style="margin-top:12px"><label>新密码（至少 6 位）</label><input id="cp-new" type="password" maxlength="40"></div>
      <div class="field" style="margin-top:12px"><label>确认新密码</label><input id="cp-new2" type="password" maxlength="40"></div>
      <div class="form-err" id="cp-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="cp-save">确认修改</button>',
    onMount(root) {
      $('#cp-save', root).addEventListener('click', async () => {
        const a = $('#cp-old', root).value;
        const b = $('#cp-new', root).value;
        const c = $('#cp-new2', root).value;
        if (b !== c) { $('#cp-err', root).textContent = '两次输入的新密码不一致'; return; }
        try {
          await api('/api/me/password', { method: 'POST', body: JSON.stringify({ oldPassword: a, newPassword: b }) });
          closeSheet(); toast('密码已修改，请重新登录');
          setTimeout(() => location.reload(), 1200);
        } catch (e) { $('#cp-err', root).textContent = e.message; }
      });
    },
  });
}

function openMySignatureModal() {
  openSheet({
    title: '我的签名档',
    sub: '保存后签署单据时可一键使用',
    maxWidth: '560px',
    body: `
      ${state.user && state.user.hasSignature ? `<div class="own-sig-wrap"><span>当前签名</span><img class="own-sig" src="${esc(state.user.signatureUrl)}?t=${Date.now()}"></div>` : ''}
      <canvas id="ms-canvas" class="sign-canvas"></canvas>
      <div class="sign-tools"><span>在框内签名</span><button class="btn btn-sm" id="ms-clear">清除</button></div>
      <div class="form-err" id="ms-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="ms-save">保存签名档</button>',
    onMount(root) {
      const pad = makeSignPad($('#ms-canvas', root));
      $('#ms-clear', root).addEventListener('click', pad.clear);
      $('#ms-save', root).addEventListener('click', async () => {
        if (pad.isEmpty()) { $('#ms-err', root).textContent = '请先签名'; return; }
        try {
          const r = await api('/api/me/signature', { method: 'POST', body: JSON.stringify({ dataUrl: pad.toDataURL() }) });
          state.user.hasSignature = true;
          state.user.signatureUrl = r.signatureUrl;
          closeSheet();
          toast('签名档已保存');
          renderSettings();
        } catch (e) { $('#ms-err', root).textContent = e.message; }
      });
    },
  });
}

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

/* ==================================================================
 *  七、手机端「更多」
 * ================================================================== */
function renderMoreView() {
  setTitle('更多', '日志、用户与设置');
  const items = [
    { href: '#/devices', icon: 'monitor', name: '电脑资产管理', desc: '设备清单与硬件详情', perm: 'device.view' },
    { href: '#/maintain', icon: 'wrench', name: '维修保养', desc: '手机登记维修 / 保养，时间自动记录', perm: 'repair.view' },
    { href: '#/thermal', icon: 'warn', name: '温度监控', desc: '全机温度一览与超限告警', perm: 'alert.view' },
    { href: '#/consumables', icon: 'box', name: '打印机设备', desc: '打印计数 / 月报 / 耗材库存领用', perm: '' },
    { href: '#/stockin', icon: 'scan', name: '扫码入库', desc: '扫条码自动建档', perm: 'device.import' },
    { href: '#/stocktakes', icon: 'scan', name: '扫码盘点', desc: '创建盘点任务，扫码核对资产在位', perm: 'stocktake.manage' },
    { href: '#/budgets', icon: 'box', name: '年度预算', desc: '资产与耗材预算 / 支出对比', perm: 'budget.edit' },
    { href: '#/forms', icon: 'sign', name: '领用与借出', desc: '签名单据与流转', perm: 'form.create' },
    { href: '#/screens', icon: 'monitor', name: '屏幕监控', desc: '实时画面与历史回放', perm: 'monitor.view' },
    { href: '#/remote', icon: 'remote', name: '远程协助', desc: '远程桌面观看与鼠标键盘控制', perm: 'remote.view' },
    { href: '#/activity', icon: 'app', name: '员工行为', desc: '应用使用时长统计', perm: 'monitor.activity' },
    { href: '#/alerts', icon: 'warn', name: '硬件告警', desc: '内存/硬盘变更与温度超限提醒', perm: 'alert.view' },
    { href: '#/logs', icon: 'log', name: '操作日志', desc: '谁在什么时候做了什么', perm: 'log.view' },
    { href: '#/users', icon: 'users', name: '用户与权限', desc: '添加账号、分配权限', perm: 'user.manage' },
    { href: '#/locations', icon: 'tag', name: '使用位置', desc: '位置字典与设备分布', perm: 'settings.edit' },
    { href: '#/settings', icon: 'settings', name: '设置', desc: '账号、资料卡、采集端部署', perm: 'settings.edit' },
  ];
  $('#view').innerHTML = `<div class="card more-list">
    ${items.filter((i) => i.perm === '' || canPerm(i.perm)).map((i) => `
      <a class="more-row" href="${i.href}">
        <span class="more-ico">${ico(i.icon, 18)}</span>
        <span class="more-main"><b>${i.name}</b><em>${i.desc}</em></span>
        <span class="more-arrow">›</span>
      </a>`).join('')}
  </div>`;
}

/* ==================================================================
 *  八、屏幕监控 / 行为审计（仅管理员）
 * ================================================================== */
const MON = {
  id: null, day: '', frames: [], idx: 0, act: [], allFrames: [],
  grain: 300,           // 时间轴粒度（秒）：默认每 5 分钟一个记录点
  playing: false, speed: 1, timer: null, cfg: null, devices: [], live: true,
};

/* 按粒度抽取记录点：每个时间桶取最接近桶起点的帧，保证每 N 分钟至少一条 */
function pickByGrain(list, grainSec) {
  if (!grainSec) return list.slice();
  const out = [];
  let lastBucket = null;
  for (const f of list) {
    const b = Math.floor(f.ts / (grainSec * 1000));
    if (b !== lastBucket) { out.push(f); lastBucket = b; }
  }
  return out;
}

function monStop() {
  if (MON.timer) { clearInterval(MON.timer); MON.timer = null; }
  MON.playing = false;
  if (typeof closeMonFull === 'function') closeMonFull();
}
function monAlive() { return (location.hash || '').indexOf('#/screens') === 0; }

function clockOf(ts, withSec) {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = (n) => (n < 10 ? '0' + n : '' + n);
  return p(d.getHours()) + ':' + p(d.getMinutes()) + (withSec ? ':' + p(d.getSeconds()) : '');
}
function durText(ms) {
  const m = Math.round((ms || 0) / 60000);
  if (m < 60) return m + ' 分钟';
  return Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分';
}

async function renderScreensView(id) {
  monStop();
  setTitle('屏幕监控', '实时查看客户端桌面与历史回放，仅管理员可访问');
  if (!canPerm('monitor.view')) { renderNoPerm('屏幕监控'); return; }
  MON.id = id || null;
  if (id) return renderScreenDetail(id);
  return renderScreenGrid();
}

/* ------------------------- 监控总览 ------------------------- */
async function renderScreenGrid() {
  MON.id = null;
  $('#view').innerHTML = `
    <div class="mon-bar">
      <div class="mon-state" id="monState"><i></i>加载中…</div>
      <div class="spacer"></div>
      <button class="btn btn-sm" id="monCfgBtn">${ico('settings', 14)} 监控设置</button>
    </div>
    <div class="mon-grid" id="monGrid"><div class="muted" style="padding:24px">正在读取客户端画面…</div></div>`;

  const load = async () => {
    if (!monAlive() || MON.id) { return; }
    try {
      const r = await api('/api/monitor/overview');
      MON.cfg = r.config;
      MON.devices = r.devices || [];
      paintMonGrid(r);
    } catch (e) {
      const g = $('#monGrid');
      if (g) g.innerHTML = `<div class="empty" style="padding:30px"><h4>读取失败</h4><p>${esc(e.message)}</p></div>`;
    }
  };
  await load();
  if (MON.timer) clearInterval(MON.timer);
  MON.timer = setInterval(load, 5000);

  const cfgBtn = $('#monCfgBtn');
  if (cfgBtn) cfgBtn.addEventListener('click', openMonitorConfig);
}

function paintMonGrid(r) {
  const st = $('#monState');
  const c = r.config || {};
  if (st) {
    st.className = 'mon-state ' + (c.screenEnabled ? 'on' : 'off');
    st.innerHTML = `<i></i>` + (c.screenEnabled
      ? `监控采集中 · 每 ${c.screenInterval} 秒一帧 · 在拍 ${r.shootingCount} 台 / 在线 ${r.onlineCount} 台 · 保留 ${c.retainDays} 天`
      : `屏幕监控未开启，采集端不会上传画面（行为记录${c.activityEnabled ? '已开启' : '已关闭'}）`);
  }
  const grid = $('#monGrid');
  if (!grid) return;

  if (!c.screenEnabled && !r.devices.length) {
    grid.innerHTML = `<div class="mon-tip">
      <b>屏幕监控当前是关闭状态</b>
      <p>开启后，采集端会按设定间隔截取桌面并上传，管理员可在此实时查看与回放。请先完成员工告知与制度公示，再开启该功能。</p>
      <button class="btn btn-primary btn-sm" id="monEnableNow">开启监控</button>
    </div>`;
    const b = $('#monEnableNow');
    if (b) b.addEventListener('click', openMonitorConfig);
    return;
  }

  grid.innerHTML = r.devices.map((d) => {
    const has = d.shotAt && d.day && d.file;
    const url = has ? `/api/screens/${encodeURIComponent(d.id)}/frame/${d.day}/${encodeURIComponent(d.file)}` : '';
    const fresh = d.shotAt && Date.now() - d.shotAt < Math.max(120000, (c.screenInterval || 60) * 3000);
    /* 三种状态要分开说清楚，否则「电脑开着却没画面」会被误读成离线：
       离线 = 心跳停了；无画面 = 在线但没截到图（未开启/空闲/截屏失败） */
    let tag = '';
    if (!d.online) tag = '<i class="mon-off">离线</i>';
    else if (has && !fresh) tag = '<i class="mon-off" title="心跳正常，但最新画面已过期">画面过期</i>';
    else if (!has) tag = '<i class="mon-off">无画面</i>';
    return `<a class="mon-card" href="#/screens/${encodeURIComponent(d.id)}">
      <div class="mon-thumb">
        ${has ? `<img src="${url}" loading="lazy" onerror="this.style.display='none'">` : `<div class="mon-ph">${ico('monitor', 26)}<span>暂无画面</span></div>`}
        ${fresh ? '<i class="mon-live">实时</i>' : ''}
        ${tag}
      </div>
      <div class="mon-info">
        <b>${esc(d.hostname || d.id)}</b>
        <span>${esc(d.owner || '未指定使用人')}${d.department ? ' · ' + esc(d.department) : ''}</span>
        <em>${d.app ? esc(d.app) : (d.title ? esc(d.title) : '无行为记录')}</em>
        <i>${has ? clockOf(d.shotAt, true) + ' 抓拍' : '未采集'}</i>
      </div>
    </a>`;
  }).join('') || '<div class="empty" style="padding:30px"><h4>还没有设备</h4><p>先给电脑装采集端，设备上线后这里会出现画面</p></div>';
}

/* ------------------------- 单机回放 ------------------------- */
async function renderScreenDetail(id) {
  MON.id = id;
  MON.frames = []; MON.idx = 0; MON.playing = false; MON.live = true;
  const dev = (state.devices || []).find((d) => d.id === id) || {};
  $('#view').innerHTML = `
    <div class="mon-dhead">
      <button class="btn btn-sm" id="monBack">‹ 返回</button>
      <div class="mon-dtitle">
        <b>${esc(dev.hostname || id)}</b>
        <span>${esc(dev.owner || '未指定使用人')}${dev.asset && dev.asset.department ? ' · ' + esc(dev.asset.department) : ''}</span>
      </div>
      <div class="spacer"></div>
      <select class="fsel" id="monDay"></select>
      <button class="btn btn-sm" id="monFull">${ico('monitor', 14)} 全屏回放</button>
      <button class="btn btn-sm" id="monSaveFrame">${ico('download', 14)} 下载本帧</button>
      <button class="btn btn-sm" id="monExport">${ico('download', 14)} 下载全天ZIP</button>
      <button class="btn btn-sm" id="monLive">${ico('wifi', 14)} 看最新</button>
    </div>
    <div class="mon-stage" id="monStage">
      <div class="mon-ph big">${ico('monitor', 34)}<span>加载中…</span></div>
    </div>
    <div class="mon-ctrl">
      <button class="btn btn-sm" id="monPlay">${ico('play', 14)} 播放</button>
      <select class="fsel" id="monSpeed">
        <option value="1">1×</option><option value="2">2×</option><option value="4">4×</option><option value="8">8×</option>
      </select>
      <select class="fsel" id="monGrain" title="时间轴显示粒度">
        <option value="300">每 5 分钟记录</option>
        <option value="60">每 1 分钟记录</option>
        <option value="900">每 15 分钟记录</option>
        <option value="1800">每 30 分钟记录</option>
        <option value="0">全部原始帧</option>
      </select>
      <input type="range" id="monSlider" min="0" max="0" value="0" step="1">
      <span class="mon-clock" id="monClock">--:--:--</span>
    </div>
    <div class="mon-meta" id="monMeta"></div>`;

  $('#monBack').addEventListener('click', () => { monStop(); location.hash = '#/screens'; });
  $('#monSaveFrame').addEventListener('click', () => {
    if (!MON.curUrl || !MON.frames.length) { toast('还没有画面可下载'); return; }
    const f = MON.frames[MON.idx] || {};
    const host = (dev.hostname || MON.id || 'screen').replace(/[\\/:*?"<>|]/g, '_');
    const dlName = host + '_' + MON.day.slice(0, 4) + '-' + MON.day.slice(4, 6) + '-' + MON.day.slice(6, 8)
      + '_' + String(f.f || 'frame.jpg');
    const a = document.createElement('a');
    a.href = MON.curUrl; a.download = dlName;
    document.body.appendChild(a); a.click(); a.remove();
    toast('已开始下载当前画面');
  });
  $('#monExport').addEventListener('click', () => {
    if (!MON.day) { toast('还没有可选的日期'); return; }
    toast('正在打包 ' + MON.day.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') + ' 全天回放，请稍候…');
    const a = document.createElement('a');
    a.href = '/api/screens/' + encodeURIComponent(MON.id) + '/export?date=' + MON.day;
    a.download = '';
    document.body.appendChild(a); a.click(); a.remove();
  });
  $('#monFull').addEventListener('click', () => openMonFull(dev));
  $('#monStage').addEventListener('dblclick', () => openMonFull(dev));
  $('#monLive').addEventListener('click', () => {
    MON.live = true; MON.playing = false;
    syncPlayBtns();
    jumpLatest();
  });
  $('#monSlider').addEventListener('input', (e) => {
    MON.live = false;
    showFrame(Number(e.target.value));
  });
  $('#monPlay').addEventListener('click', () => toggleMonPlay());
  $('#monGrain').addEventListener('change', (e) => {
    const keepTs = MON.frames[MON.idx] ? MON.frames[MON.idx].ts : 0;
    MON.grain = Number(e.target.value) || 0;
    MON.frames = pickByGrain(MON.allFrames, MON.grain);
    const sl = $('#monSlider');
    if (sl) sl.max = Math.max(0, MON.frames.length - 1);
    if (!MON.frames.length) {
      $('#monStage').innerHTML = `<div class="mon-ph big">${ico('monitor', 34)}<span>这一天没有截图</span></div>`;
      return;
    }
    let best = 0, diff = Infinity;
    MON.frames.forEach((f, i) => { const d = Math.abs(f.ts - keepTs); if (d < diff) { diff = d; best = i; } });
    MON.live = false;
    showFrame(best);
    const label = MON.grain ? (MON.grain >= 60 ? (MON.grain / 60) + ' 分钟' : MON.grain + ' 秒') : '原始帧';
    toast('时间轴改为每 ' + label + ' 一档，共 ' + MON.frames.length + ' 个记录点');
  });
  $('#monSpeed').addEventListener('change', (e) => {
    MON.speed = Number(e.target.value) || 1;
    if (MON.playing) { monStop(); toggleMonPlay(); }
  });

  // 日期列表
  try {
    const r = await api('/api/screens/' + encodeURIComponent(id) + '/days');
    const days = r.days || [];
    const sel = $('#monDay');
    if (!sel) return;
    if (!days.length) {
      $('#monStage').innerHTML = `<div class="mon-ph big">${ico('monitor', 34)}<span>这台设备还没有上传过画面</span></div>`;
      $('#monMeta').innerHTML = '<span class="muted">请确认采集端已更新到 2.0 版本，且管理员已开启屏幕监控</span>';
      return;
    }
    const today = days[0].day;
    sel.innerHTML = days.map((d) => {
      const t = d.day;
      const label = t.slice(0, 4) + '-' + t.slice(4, 6) + '-' + t.slice(6, 8);
      return `<option value="${t}" ${t === today ? 'selected' : ''}>${label}（${d.count} 帧）</option>`;
    }).join('');
    sel.addEventListener('change', () => { MON.day = sel.value; MON.live = false; loadFrames(true); });
    MON.day = today;
  } catch (e) {
    toast(e.message);
  }
  await loadFrames(true);

  // 每 5 秒检查是否有新帧（实时模式）
  if (MON.timer) clearInterval(MON.timer);
  MON.timer = setInterval(async () => {
    if (!monAlive() || !MON.id) { monStop(); return; }
    if (!MON.live || MON.playing) return;
    const before = MON.frames.length;
    await loadFrames(false);
    if (MON.frames.length !== before) jumpLatest();
  }, 5000);
}

async function loadFrames(reset) {
  if (!MON.id || !MON.day) return;
  try {
    const [fr, ac] = await Promise.all([
      api('/api/screens/' + encodeURIComponent(MON.id) + '/frames?date=' + MON.day),
      canPerm('monitor.activity')
        ? api('/api/activity/' + encodeURIComponent(MON.id) + '?date=' + MON.day).catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] }),
    ]);
    MON.allFrames = fr.frames || [];
    MON.frames = pickByGrain(MON.allFrames, MON.grain);
    MON.act = ac.rows || [];
    const sl = $('#monSlider');
    if (sl) { sl.max = Math.max(0, MON.frames.length - 1); }
    if (reset) {
      if (!MON.frames.length) {
        $('#monStage').innerHTML = `<div class="mon-ph big">${ico('monitor', 34)}<span>这一天没有截图</span></div>`;
      } else {
        jumpLatest();
      }
    }
  } catch (e) { toast(e.message); }
}

function jumpLatest() {
  if (!MON.frames.length) return;
  showFrame(MON.frames.length - 1);
}

function showFrame(i) {
  if (!MON.frames.length) return;
  i = Math.max(0, Math.min(MON.frames.length - 1, i));
  MON.idx = i;
  const f = MON.frames[i];
  const stage = $('#monStage');
  const url = `/api/screens/${encodeURIComponent(MON.id)}/frame/${MON.day}/${encodeURIComponent(f.f)}`;
  MON.curUrl = url;
  if (stage) {
    const img = stage.querySelector('img');
    if (img) {
      if (img.dataset.src !== url) { img.dataset.src = url; img.src = url; }
    } else {
      stage.innerHTML = `<img id="monImg" src="${url}" alt="屏幕截图"><div class="mon-stamp">${clockOf(f.ts, true)}</div>`;
    }
  }
  const sl = $('#monSlider');
  if (sl) sl.value = i;
  const ck = $('#monClock');
  if (ck) ck.textContent = clockOf(f.ts, true) + '  (' + (i + 1) + '/' + MON.frames.length + ')';

  // 该时刻前台应用
  let cur = null;
  for (const a of MON.act) { if (a.at <= f.ts + 30000) cur = a; else break; }
  const meta = $('#monMeta');
  if (meta) {
    if (!canPerm('monitor.activity')) {
      meta.innerHTML = `<span class="muted">截图时间 ${clockOf(f.ts, true)}</span>`;
    } else {
      meta.innerHTML = cur
        ? `<span class="mon-app-ico">${ico('app', 15)}</span>
         <div><b>${esc(cur.app === 'idle' ? '空闲（无操作）' : cur.app)}</b>
         <em>${esc(cur.title || '—')}</em></div>
         <span class="mon-at">记录于 ${clockOf(cur.at, true)}</span>`
        : '<span class="muted">该时刻没有行为记录</span>';
    }
  }

  // 同步全屏层（若已打开）
  const fl = $('#monFullLayer');
  if (fl) {
    const fi = fl.querySelector('#monFullImg');
    if (fi && fi.getAttribute('src') !== url) fi.setAttribute('src', url);
    const fc = fl.querySelector('#monFullClock');
    if (fc) fc.textContent = clockOf(f.ts, true);
    const fsr = fl.querySelector('#monFullSlider');
    if (fsr) { fsr.max = Math.max(0, MON.frames.length - 1); fsr.value = i; }
    const fp = fl.querySelector('#monFullPos');
    if (fp) fp.textContent = (i + 1) + '/' + MON.frames.length;
  }
}

/* 播放/暂停按钮（页面 + 全屏层）统一同步 */
function syncPlayBtns() {
  const html = MON.playing ? ico('pause', 14) + ' 暂停' : ico('play', 14) + ' 播放';
  const b1 = $('#monPlay'); if (b1) b1.innerHTML = html;
  const b2 = $('#monFullPlay'); if (b2) b2.innerHTML = html;
}

/* ------------------------- 全屏观看 ------------------------- */
function closeMonFull() {
  const l = $('#monFullLayer');
  if (l) l.remove();
  if (document.fullscreenElement && document.exitFullscreen) {
    try { document.exitFullscreen(); } catch (_) {}
  }
  if (MON.fullCleanup) {
    MON.fullCleanup.forEach((fn) => fn());
    MON.fullCleanup = null;
  }
}

function openMonFull(dev) {
  if (!MON.curUrl) { toast('还没有画面可查看'); return; }
  closeMonFull();
  const cur = MON.frames[MON.idx] || {};
  const layer = document.createElement('div');
  layer.className = 'mon-full';
  layer.id = 'monFullLayer';
  layer.innerHTML = `
    <div class="mon-full-bar">
      <b>${esc((dev && dev.hostname) || MON.id || '')}</b>
      <span class="mon-full-clock" id="monFullClock">${clockOf(cur.ts || Date.now(), true)}</span>
      <div class="spacer"></div>
      <button class="btn btn-sm" id="monFullFit">1:1 放大</button>
      <button class="btn btn-sm" id="monFullClose">Esc 退出全屏</button>
    </div>
    <div class="mon-full-body" id="monFullBody"><img id="monFullImg" src="${MON.curUrl}" alt="屏幕画面"></div>
    <div class="mon-full-ctrl">
      <button class="btn btn-sm" id="monFullPlay">${MON.playing ? ico('pause', 14) + ' 暂停' : ico('play', 14) + ' 播放'}</button>
      <button class="btn btn-sm" id="monFullPrev" title="上一帧">‹</button>
      <input type="range" id="monFullSlider" min="0" max="${Math.max(0, MON.frames.length - 1)}" value="${MON.idx}" step="1">
      <button class="btn btn-sm" id="monFullNext" title="下一帧">›</button>
      <span class="mon-full-clock" id="monFullPos">${MON.frames.length ? (MON.idx + 1) + '/' + MON.frames.length : '0/0'}</span>
    </div>`;
  document.body.appendChild(layer);

  const body = layer.querySelector('#monFullBody');
  const img = layer.querySelector('#monFullImg');
  let zoom = false;
  const apply = () => {
    layer.classList.toggle('zoomed', zoom);
    const b = layer.querySelector('#monFullFit');
    if (b) b.textContent = zoom ? '适应屏幕' : '1:1 放大';
  };
  const toggleZoom = () => { zoom = !zoom; apply(); };

  img.addEventListener('click', (e) => { e.stopPropagation(); toggleZoom(); });
  layer.querySelector('#monFullFit').addEventListener('click', (e) => { e.stopPropagation(); toggleZoom(); });
  layer.querySelector('#monFullClose').addEventListener('click', () => closeMonFull());
  body.addEventListener('click', (e) => { if (e.target === body) closeMonFull(); });

  /* 全屏内播放控制：与页面时间轴共用同一状态 */
  layer.querySelector('#monFullPlay').addEventListener('click', (e) => { e.stopPropagation(); toggleMonPlay(); });
  layer.querySelector('#monFullPrev').addEventListener('click', (e) => {
    e.stopPropagation(); MON.live = false; showFrame(MON.idx - 1);
  });
  layer.querySelector('#monFullNext').addEventListener('click', (e) => {
    e.stopPropagation(); MON.live = false; showFrame(MON.idx + 1);
  });
  layer.querySelector('#monFullSlider').addEventListener('input', (e) => {
    MON.live = false; showFrame(Number(e.target.value));
  });

  // 1:1 时按住图片拖动平移
  img.addEventListener('pointerdown', (e) => {
    if (!zoom) return;
    try { img.setPointerCapture(e.pointerId); } catch (_) {}
    img.dataset.dragX = e.clientX; img.dataset.dragY = e.clientY;
    img.dataset.sl = body.scrollLeft; img.dataset.st = body.scrollTop;
    img.classList.add('dragging');
  });
  img.addEventListener('pointermove', (e) => {
    if (!img.dataset.dragX) return;
    body.scrollLeft = Number(img.dataset.sl) - (e.clientX - Number(img.dataset.dragX));
    body.scrollTop = Number(img.dataset.st) - (e.clientY - Number(img.dataset.dragY));
  });
  img.addEventListener('pointerup', () => {
    delete img.dataset.dragX; delete img.dataset.dragY;
    img.classList.remove('dragging');
  });

  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeMonFull(); } };
  const onHash = () => closeMonFull();
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('hashchange', onHash);
  MON.fullCleanup = [
    () => window.removeEventListener('keydown', onKey, true),
    () => window.removeEventListener('hashchange', onHash),
  ];

  // 优先用浏览器原生全屏（无边框），不支持时退化为覆盖层
  const req = layer.requestFullscreen || layer.webkitRequestFullscreen;
  if (req) { try { req.call(layer); } catch (_) {} }
  apply();
}

function toggleMonPlay() {
  if (MON.playing) {
    monStop();
    syncPlayBtns();
    return;
  }
  if (MON.frames.length < 2) { toast('这一天只有 1 帧，无法播放'); return; }
  MON.live = false;
  MON.playing = true;
  syncPlayBtns();
  if (MON.idx >= MON.frames.length - 1) showFrame(0);
  const step = Math.max(160, Math.round(1200 / (MON.speed || 1)));
  if (MON.timer) clearInterval(MON.timer);
  MON.timer = setInterval(() => {
    if (!monAlive()) { monStop(); return; }
    if (MON.idx >= MON.frames.length - 1) {
      monStop();
      syncPlayBtns();
      return;
    }
    showFrame(MON.idx + 1);
  }, step);
}

/* ------------------------- 监控设置 ------------------------- */
async function openMonitorConfig() {
  let cfg = MON.cfg;
  if (!cfg) {
    try { cfg = (await api('/api/monitor/config')).config; } catch (e) { toast(e.message); return; }
  }
  openSheet({
    title: '监控设置',
    body: `
      <div class="mon-warn">
        <b>使用前请确认</b>
        <p>屏幕监控与行为记录属于员工个人信息处理行为。请先以书面或系统公告方式告知员工
        （监控范围、目的、保留期限），并纳入公司规章制度。系统会把每一次查看、每一次配置变更
        写入操作日志，可追溯。</p>
      </div>
      <div class="form-grid">
        <div class="field full">
          <label>屏幕截图</label>
          <select id="m-enabled">
            <option value="1" ${cfg.screenEnabled ? 'selected' : ''}>开启（采集端定时截屏上传）</option>
            <option value="0" ${cfg.screenEnabled ? '' : 'selected'}>关闭</option>
          </select>
        </div>
        <div class="field"><label>截图间隔</label>
          <select id="m-interval">
            ${(() => {
              const opts = [5, 10, 15, 20, 30, 60, 120];
              if (!opts.includes(cfg.screenInterval)) opts.push(cfg.screenInterval);
              return opts.sort((a, b) => a - b).map((s) =>
                `<option value="${s}" ${cfg.screenInterval === s ? 'selected' : ''}>每 ${s} 秒一帧${s === 15 ? '（推荐，回放流畅）' : s <= 5 ? '（最流畅，占空间大）' : ''}</option>`).join('');
            })()}
          </select>
        </div>
        <div class="field"><label>画质</label>
          <select id="m-quality">
            ${[[60, '标准（体积最小）'], [75, '清晰'], [82, '高清（推荐）'], [90, '超清（体积大）']].map(([v, t]) =>
              `<option value="${v}" ${cfg.screenQuality === v ? 'selected' : ''}>${t}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>分辨率</label>
          <select id="m-width">
            ${[[1280, '720P · 1280 宽'], [1600, '900P · 1600 宽'], [1920, '1080P · 1920 宽（推荐）'], [2560, '2K · 2560 宽'], [3840, '4K · 原生不缩放']].map(([v, t]) =>
              `<option value="${v}" ${cfg.screenMaxWidth === v ? 'selected' : ''}>${t}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>保留天数</label><input id="m-retain" type="number" min="1" max="180" value="${cfg.retainDays}"></div>
        <div class="field full">
          <label>仅在有人操作时截图</label>
          <select id="m-active">
            <option value="1" ${cfg.onlyWhenActive ? 'selected' : ''}>是（推荐，节省存储）</option>
            <option value="0" ${cfg.onlyWhenActive ? '' : 'selected'}>否（全天候截屏）</option>
          </select>
        </div>
        <div class="field"><label>空闲判定（秒无操作）</label><input id="m-idle" type="number" min="30" max="3600" value="${cfg.idleSeconds}"></div>
        <div class="field">
          <label>前台应用记录</label>
          <select id="m-act">
            <option value="1" ${cfg.activityEnabled ? 'selected' : ''}>开启</option>
            <option value="0" ${cfg.activityEnabled ? '' : 'selected'}>关闭</option>
          </select>
        </div>
      </div>
      <p class="mon-hint" id="m-hint"></p>
      <div id="m-err" style="color:#e11d48;font-size:12px;margin-top:10px;min-height:16px"></div>`,
    foot: `<button class="btn" id="m-cancel">取消</button>
             <button class="btn btn-primary" id="m-save">保存设置</button>`,
  });
  $('#m-cancel').addEventListener('click', closeSheet);
  const updateHint = () => {
    const iv = Number($('#m-interval').value) || 15;
    const q = Number($('#m-quality').value) || 82;
    const w = Number($('#m-width').value) || 1920;
    const frameKB = Math.round((w * w * 0.5625) * 0.00013 * (q / 70));
    const frames = Math.round(8 * 3600 / iv);
    const perDay = Math.round(frames * frameKB / 1024 * 10) / 10;
    const hint = $('#m-hint');
    if (hint) {
      hint.innerHTML = `估算（按每人每天 8 小时、${iv} 秒一帧）：单帧约 <b>${frameKB} KB</b>（${w} 宽 / 画质 ${q}），
        每台每天约 <b>${frames}</b> 帧、占用 <b>${perDay} GB</b>；保留 ${cfg.retainDays} 天约 ${Math.round(perDay * cfg.retainDays * 10) / 10} GB。
        实际只在有人操作时截图，会明显更少。存储位置 <code>data/screens</code>，超过保留天数自动清理。`;
    }
  };
  ['m-interval', 'm-quality', 'm-width', 'm-retain'].forEach((id) => {
    const el = $('#' + id); if (el) el.addEventListener('change', updateHint);
  });
  updateHint();
  $('#m-save').addEventListener('click', async () => {
    const body = {
      screenEnabled: $('#m-enabled').value === '1',
      screenInterval: Number($('#m-interval').value) || 15,
      screenQuality: Number($('#m-quality').value) || 82,
      screenMaxWidth: Number($('#m-width').value) || 1920,
      retainDays: Number($('#m-retain').value) || 7,
      onlyWhenActive: $('#m-active').value === '1',
      idleSeconds: Number($('#m-idle').value) || 180,
      activityEnabled: $('#m-act').value === '1',
    };
    try {
      const r = await api('/api/monitor/config', { method: 'PUT', body: JSON.stringify(body) });
      MON.cfg = r.config;
      closeSheet();
      toast('监控设置已保存，采集端 1 分钟内自动生效');
      if (MON.id) renderScreenDetail(MON.id); else renderScreenGrid();
    } catch (e) { $('#m-err').textContent = e.message; }
  });
}

/* ------------------------- 员工行为看板 ------------------------- */
async function renderActivityView() {
  monStop();
  setTitle('员工行为', '前台应用使用时长统计');
  if (!canPerm('monitor.activity')) { renderNoPerm('员工行为'); return; }
  const today = new Date();
  const p = (n) => (n < 10 ? '0' + n : '' + n);
  const def = today.getFullYear() + p(today.getMonth() + 1) + p(today.getDate());
  $('#view').innerHTML = `
    <div class="mon-bar">
      <input type="date" class="fsel" id="avDate" value="${def.slice(0, 4)}-${def.slice(4, 6)}-${def.slice(6, 8)}">
      <div class="spacer"></div>
      <span class="muted" id="avCount"></span>
    </div>
    <div id="avList"><div class="muted" style="padding:20px">加载中…</div></div>`;
  const load = async () => {
    const v = $('#avDate').value.replace(/-/g, '');
    try {
      const r = await api('/api/activity/summary?date=' + v);
      const rows = r.rows || [];
      $('#avCount').textContent = rows.length + ' 台设备有记录';
      const box = $('#avList');
      if (!rows.length) {
        box.innerHTML = `<div class="empty" style="padding:34px"><h4>这一天没有行为记录</h4>
          <p>需要采集端升级到 2.0 并在监控设置中开启「前台应用记录」</p></div>`;
        return;
      }
      box.innerHTML = rows.map((d) => {
        const total = d.apps.reduce((s, a) => s + a.ms, 0) || 1;
        const top = d.apps.slice(0, 5);
        return `<div class="av-card">
          <div class="av-head">
            <span class="av-ava">${ico('user', 16)}</span>
            <div class="av-who"><b>${esc(d.owner || '未指定')}</b>
              <span>${esc(d.hostname)}${d.department ? ' · ' + esc(d.department) : ''}</span></div>
            <div class="spacer"></div>
            <div class="av-sum"><b>${durText(d.activeMs)}</b><span>${clockOf(d.firstAt)}–${clockOf(d.lastAt)}</span></div>
          </div>
          <div class="av-now">${d.current ? (d.current.app === 'idle' ? '当前：空闲' : '当前：' + esc(d.current.app) + (d.current.title ? ' — ' + esc(d.current.title) : '')) : ''}</div>
          <div class="av-bars">
            ${top.map((a) => `<div class="av-row">
              <span class="av-name">${esc(a.app)}</span>
              <span class="av-track"><i style="width:${Math.max(2, Math.round(a.ms / total * 100))}%"></i></span>
              <span class="av-dur">${durText(a.ms)}</span>
            </div>`).join('')}
          </div>
          <a class="av-more" href="#/screens/${encodeURIComponent(d.id)}">查看屏幕回放 ›</a>
        </div>`;
      }).join('');
    } catch (e) {
      $('#avList').innerHTML = `<div class="empty" style="padding:30px"><h4>读取失败</h4><p>${esc(e.message)}</p></div>`;
    }
  };
  $('#avDate').addEventListener('change', load);
  await load();
}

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

/* ==================================================================
 *  十、年度预算（对应服务端 /api/budgets）
 * ================================================================== */
function money(n) {
  const v = Number(n) || 0;
  return '¥' + v.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

async function renderBudgetsView() {
  if (!canPerm('budget.edit')) { renderNoPerm('年度预算'); return; }
  setTitle('年度预算', '资产与耗材的预算 / 实际支出对比');
  let d;
  try { d = await api('/api/budgets'); } catch (e) { renderNoPerm('年度预算'); return; }
  const rows = d.rows || [];
  const over = (r) => r.totalBudget > 0 && r.totalSpend > r.totalBudget;

  $('#view').innerHTML = `
    <div class="toolbar">
      <div class="toolbar-count">共 ${rows.length} 个年度 · 超支 ${rows.filter(over).length} 个</div>
      <div class="spacer"></div>
      <button class="btn btn-sm btn-primary" id="bgNew">${ico('plus', 14)} 设定预算</button>
    </div>
    <div class="card table-card">
      <div class="table-scroll">
        <table class="user-table">
          <thead><tr><th>年度</th><th>资产预算</th><th>资产支出</th><th>耗材预算</th><th>耗材支出</th><th>合计支出</th><th>结余</th><th>状态</th><th></th></tr></thead>
          <tbody>
            ${rows.map((r) => `<tr>
              <td><b>${r.year}</b>${r.year === Number(d.thisYear) ? '<span class="badge blue" style="margin-left:6px">今年</span>' : ''}</td>
              <td>${money(r.assetBudget)}</td>
              <td>${money(r.assetSpend)}<span style="color:var(--muted);font-size:11.5px"> · ${r.assetCount} 台</span></td>
              <td>${money(r.consumableBudget)}</td>
              <td>${money(r.consumableSpend)}</td>
              <td><b>${money(r.totalSpend)}</b></td>
              <td style="color:${r.balance < 0 ? 'var(--danger)' : 'var(--ok,#16a34a)'}">${money(r.balance)}</td>
              <td>${r.totalBudget === 0 ? '<span class="badge">未设定</span>' : over(r) ? '<span class="badge off">超预算</span>' : '<span class="badge on">正常</span>'}</td>
              <td style="text-align:right"><button class="btn btn-sm" data-edit-year="${r.year}">编辑</button></td>
            </tr>`).join('') || '<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:26px">还没有预算记录</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
    <p style="font-size:12px;color:var(--muted);margin-top:10px">支出口径：资产按设备「采购价 + 入账日期」年份汇总；耗材按「入库数量 × 单价 + 入库日期」汇总。</p>`;

  const openEdit = (row) => {
    const r = row || { year: new Date().getFullYear(), assetBudget: 0, consumableBudget: 0 };
    openSheet({
      title: '设定 ' + r.year + ' 年度预算',
      sub: '留空或 0 表示暂不设预算',
      body: `
        <div class="form-grid">
          <div class="field"><label>年度</label><input id="bg-year" maxlength="4" value="${r.year}"></div>
          <div class="field"><label>资产预算（元）</label><input id="bg-asset" type="number" min="0" step="0.01" value="${r.assetBudget || 0}"></div>
          <div class="field"><label>耗材预算（元）</label><input id="bg-cons" type="number" min="0" step="0.01" value="${r.consumableBudget || 0}"></div>
        </div>
        <div class="form-err" id="bg-err"></div>`,
      foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="bg-save">保存</button>',
      onMount(root) {
        $('#bg-save', root).addEventListener('click', async () => {
          const err = $('#bg-err', root);
          const year = $('#bg-year', root).value.trim();
          if (!/^\d{4}$/.test(year)) { err.textContent = '年份应为 4 位数字'; return; }
          try {
            await api('/api/budgets', {
              method: 'POST',
              body: JSON.stringify({
                year,
                asset: Number($('#bg-asset', root).value) || 0,
                consumable: Number($('#bg-cons', root).value) || 0,
              }),
            });
            closeSheet();
            toast('预算已保存');
            renderBudgetsView();
          } catch (e) { err.textContent = e.message; }
        });
      },
    });
  };
  $('#bgNew').addEventListener('click', () => openEdit(null));
  $$('[data-edit-year]').forEach((b) => b.addEventListener('click', () => {
    const row = rows.find((r) => String(r.year) === b.dataset.editYear);
    openEdit(row);
  }));
}
