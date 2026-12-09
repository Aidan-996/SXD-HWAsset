/* ------------------- 划分部门（列表行内 / 批量） ------------------- */
function openDeptModal(ids) {
  const m = $('#deptModal');
  if (!m || !ids || !ids.length) return;
  m.dataset.ids = JSON.stringify(ids);
  const first = state.devices.find((x) => x.id === ids[0]);
  const cur = (first && first.asset && first.asset.department) || '';
  $('#deptSub').textContent = ids.length === 1
    ? (first ? first.hostname + ' · ' : '') + '从已有部门中选择，保存后立即生效'
    : `已选 ${ids.length} 台设备 · 从已有部门中选择`;
  $('#dp-sel').innerHTML = deptOptionsHtml(ids.length === 1 ? cur : '');
  const sel = state.devSel && state.devSel.size > 0;
  const brow = $('#dp-batch-row');
  if (brow) {
    brow.classList.toggle('hidden', !sel);
    const n = $('#dp-batch-n');
    if (n) n.textContent = state.devSel.size;
    const cb = $('#dp-batch');
    if (cb) cb.checked = false;
  }
  $('#dpErr').textContent = '';
  m.classList.remove('hidden');
}

function closeDeptModal() {
  const m = $('#deptModal');
  if (m) m.classList.add('hidden');
}

/* ---- 使用状态快捷修改（列表操作列） ---- */
function openStatusModal(ids) {
  const m = $('#statusModal');
  if (!m || !ids || !ids.length) return;
  m.dataset.ids = JSON.stringify(ids);
  const first = state.devices.find((x) => x.id === ids[0]);
  const cur = (first && first.asset && first.asset.status) || '在用';
  $('#stSub').textContent = ids.length === 1
    ? (first ? first.hostname + ' · ' : '') + '选择新的使用状态，保存后立即生效'
    : `已选 ${ids.length} 台设备 · 统一修改使用状态`;
  $('#st-sel').innerHTML = optAll().statuses.map((v) =>
    `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const sel = state.devSel && state.devSel.size > 0;
  const brow = $('#st-batch-row');
  if (brow) {
    brow.classList.toggle('hidden', !sel);
    const n = $('#st-batch-n');
    if (n) n.textContent = state.devSel.size;
    const cb = $('#st-batch');
    if (cb) cb.checked = false;
  }
  $('#stErr').textContent = '';
  m.classList.remove('hidden');
}

function closeStatusModal() {
  const m = $('#statusModal');
  if (m) m.classList.add('hidden');
}

async function submitStatus() {
  const m = $('#statusModal');
  if (!m) return;
  const st = $('#st-sel').value;
  let ids = [];
  try { ids = JSON.parse(m.dataset.ids || '[]'); } catch (e) { ids = []; }
  const batchCb = $('#st-batch');
  if (batchCb && batchCb.checked && state.devSel && state.devSel.size) {
    ids = [...new Set(ids.concat([...state.devSel]))];
  }
  if (!ids.length) { $('#stErr').textContent = '没有要修改的设备'; return; }
  const btn = $('#stSave');
  btn.disabled = true;
  let ok = 0, fail = 0;
  for (const id of ids) {
    try {
      await api('/api/devices/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ status: st }) });
      ok++;
    } catch (e) { fail++; }
  }
  btn.disabled = false;
  closeStatusModal();
  if (state.devSel) { state.devSel.clear(); }
  toast(fail ? `修改完成：${ok} 台成功，${fail} 台失败` : `使用状态已改为「${st}」（${ok} 台）`);
  await loadDevices();
  if (state.route.name === 'device') await renderDevice(state.route.id);
  else renderDevicesView();
}

async function submitDept() {
  const m = $('#deptModal');
  if (!m) return;
  const dep = $('#dp-sel').value;
  let ids = [];
  try { ids = JSON.parse(m.dataset.ids || '[]'); } catch (e) { ids = []; }
  const batchCb = $('#dp-batch');
  if (batchCb && batchCb.checked && state.devSel && state.devSel.size) {
    ids = [...new Set(ids.concat([...state.devSel]))];
  }
  if (!ids.length) { $('#dpErr').textContent = '没有要划分的设备'; return; }
  const btn = $('#dpSave');
  btn.disabled = true;
  let ok = 0, fail = 0;
  for (const id of ids) {
    try {
      await api('/api/devices/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ department: dep }) });
      ok++;
    } catch (e) { fail++; }
  }
  btn.disabled = false;
  closeDeptModal();
  if (state.devSel) { state.devSel.clear(); }
  toast(fail ? `划分完成：${ok} 台成功，${fail} 台失败` : (dep ? `已划分到「${dep}」（${ok} 台）` : `已清除部门（${ok} 台）`));
  await loadDevices();
  if (state.route.name === 'device') await renderDevice(state.route.id);
  else renderDevicesView();
}

/* 转交原因：下拉选预设，或「其他」时取自定义输入 */
function transferNoteValue() {
  const sel = $('#t-note-sel');
  const input = $('#t-note');
  if (sel) return sel.value === '__custom__' ? (input ? input.value.trim() : '') : sel.value;
  return input ? input.value.trim() : '';
}

async function submitTransfer() {
  const m = $('#transferModal');
  if (!m) return;
  const id = m.dataset.devId;
  const to = $('#t-to').value.trim();
  if (!to) { $('#tErr').textContent = '请填写接收人'; return; }
  const btn = $('#tSave');
  btn.disabled = true;
  try {
    await api('/api/devices/' + encodeURIComponent(id) + '/transfer', {
      method: 'POST',
      body: JSON.stringify({
        to,
        department: $('#t-department').value.trim(),
        location: $('#t-location').value.trim(),
        note: transferNoteValue(),
      }),
    });
    closeTransferModal();
    toast('已转交给 ' + to);
    if (state.route.name === 'device' && state.route.id === id) await renderDevice(id);
    loadDevices();
  } catch (e) {
    $('#tErr').textContent = e.message;
  }
  btn.disabled = false;
}
