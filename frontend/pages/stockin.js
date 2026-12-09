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
