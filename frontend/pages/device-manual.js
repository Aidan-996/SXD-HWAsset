/* ------------------------- 手动录入设备 ------------------------- */
let manualEditId = null;

function openManualModal(dev, raw) {
  const a = (dev && dev.asset) || {};
  const hw = (raw && raw.hardware) || {};
  const memBytes = (hw.memory && hw.memory.total) || 0;
  const diskBytes = (hw.disks || []).reduce((s, x) => s + (Number(x.size) || 0), 0);
  const O = optAll();
  const fillSel = (sel, list, withEmpty) => {
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = (withEmpty ? '<option value="">未指定</option>' : '')
      + list.map((v) => `<option>${esc(v)}</option>`).join('');
    if (cur) sel.value = cur;
  };
  fillSel($('#m-status'), O.statuses, false);
  fillSel($('#m-type'), O.types, true);
  fillSel($('#m-department'), O.departments, true);
  syncLocDatalist();

  manualEditId = dev ? dev.id : null;
  $('#modalTitle').textContent = dev ? '编辑设备信息' : '手动添加设备';
  $('#modalSub').textContent = dev ? '修改后立即生效，不会影响采集端上报的数据' : '用于登记闲置、未开机或暂未安装采集端的电脑';
  $('#m-hostname').value = dev ? dev.hostname : '';
  $('#m-status').value = a.status || '闲置';
  $('#m-type').value = a.type || '';
  $('#m-owner').value = a.owner || '';
  $('#m-department').value = a.department || '';
  {
    const md = $('#m-department'); const mdv = a.department || '';
    if (mdv && md && !Array.from(md.options).some((o) => o.value === mdv)) md.add(new Option(mdv, mdv, true, true));
    md.value = mdv;
  }
  $('#m-assetNo').value = a.assetNo || '';
  $('#m-location').value = a.location || '';
  $('#m-model').value = (hw.system && hw.system.model) || '';
  $('#m-cpu').value = (hw.cpu && hw.cpu.model) || '';
  $('#m-memGB').value = memBytes ? Math.round(memBytes / 1073741824) : '';
  $('#m-diskGB').value = diskBytes ? Math.round(diskBytes / 1073741824) : '';
  $('#m-diskType').value = (hw.disks && hw.disks[0] && hw.disks[0].media) || '';
  $('#m-phone').value = a.phone || '';
  $('#m-notes').value = a.notes || '';
  $('#modalErr').textContent = '';
  $('#modal').classList.remove('hidden');
  setTimeout(() => { const el = $('#m-hostname'); if (el) el.focus(); }, 80);
}

function closeModal() { $('#modal').classList.add('hidden'); }

async function saveManual() {
  const payload = {
    hostname: $('#m-hostname').value.trim(),
    status: $('#m-status').value,
    type: $('#m-type').value,
    owner: $('#m-owner').value.trim(),
    department: $('#m-department').value.trim(),
    assetNo: $('#m-assetNo').value.trim(),
    location: $('#m-location').value.trim(),
    model: $('#m-model').value.trim(),
    cpu: $('#m-cpu').value.trim(),
    memGB: Number($('#m-memGB').value) || 0,
    diskGB: Number($('#m-diskGB').value) || 0,
    diskType: $('#m-diskType').value,
    phone: $('#m-phone').value.trim(),
    notes: $('#m-notes').value.trim(),
  };
  if (!payload.hostname) {
    $('#modalErr').textContent = '请填写设备名称';
    $('#m-hostname').focus();
    return;
  }
  const btn = $('#modalSave');
  btn.disabled = true;
  btn.textContent = '保存中…';
  try {
    if (manualEditId) {
      await api('/api/devices/' + encodeURIComponent(manualEditId) + '/manual', {
        method: 'PATCH', body: JSON.stringify(payload),
      });
    } else {
      await api('/api/devices', { method: 'POST', body: JSON.stringify(payload) });
    }
    const wasEdit = !!manualEditId;
    closeModal();
    toast(wasEdit ? '设备信息已更新' : '设备「' + payload.hostname + '」已添加');
    await loadDevices();
    await loadStats();
    if (state.route.name === 'overview') patchOverview(state.stats);
  } catch (e) {
    $('#modalErr').textContent = e.message;
  }
  btn.disabled = false;
  btn.textContent = '保存';
}

function bindModal() {
  const tm = $('#transferModal');
  if (tm) {
    $$('[data-tclose]', tm).forEach((el) => el.addEventListener('click', closeTransferModal));
    const tSave = $('#tSave');
    if (tSave) tSave.addEventListener('click', submitTransfer);
    const tTo = $('#t-to');
    if (tTo) tTo.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitTransfer(); } });
  }

  const dm = $('#deptModal');
  if (dm) {
    $$('[data-dclose]', dm).forEach((el) => el.addEventListener('click', closeDeptModal));
    const dSave = $('#dpSave');
    if (dSave) dSave.addEventListener('click', submitDept);
    const dSel = $('#dp-sel');
    if (dSel) dSel.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitDept(); } });
  }

  const sm = $('#statusModal');
  if (sm) {
    $$('[data-dclose]', sm).forEach((el) => el.addEventListener('click', closeStatusModal));
    const sSave = $('#stSave');
    if (sSave) sSave.addEventListener('click', submitStatus);
    const sSel = $('#st-sel');
    if (sSel) sSel.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitStatus(); } });
  }

  const modal = $('#modal');
  if (!modal) return;
  $$('[data-close]', modal).forEach((el) => el.addEventListener('click', closeModal));
  $('#modalSave').addEventListener('click', saveManual);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#modal').classList.contains('hidden')) closeModal();
      const tmx = $('#transferModal');
      if (tmx && !tmx.classList.contains('hidden')) closeTransferModal();
      const dmx = $('#deptModal');
      if (dmx && !dmx.classList.contains('hidden')) closeDeptModal();
      const smx = $('#statusModal');
      if (smx && !smx.classList.contains('hidden')) closeStatusModal();
    }
  });
  $('#m-hostname').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveManual(); }
  });
}
