/* ------------------- 二维码 / 流转记录 / 标签打印 ------------------- */
function usageList(hist) {
  const list = (hist || []).slice().reverse();
  if (!list.length) {
    return '<div class="ulog-empty">暂无使用记录。转交设备或修改使用人后，这里会自动记录「谁在什么时候从谁手里接走」。</div>';
  }
  return '<ul class="ulog">' + list.map((u) => {
    const label = u.action === 'transfer' ? '转交' : u.action === 'assign' ? '分配' : u.action === 'return' ? '归还' : '记录';
    const flow = u.from
      ? `${esc(u.from)}<span class="ar">→</span><b>${esc(u.to || '')}</b>`
      : `<b>${esc(u.to || '')}</b>`;
    const extra = [u.department, u.location].filter(Boolean).join(' · ');
    return `<li>
      <div class="t">${dt(u.at)}</div>
      <div class="b"><span class="act ${esc(u.action || '')}">${label}</span>${flow}
        ${extra ? `<i>${esc(extra)}</i>` : ''}
        ${u.note ? `<em>${esc(u.note)}</em>` : ''}
        ${u.by ? `<u>操作人 ${esc(u.by)}</u>` : ''}
      </div></li>`;
  }).join('') + '</ul>';
}

async function loadQr(id) {
  const box = $('#qrBox');
  if (!box) return;
  try {
    const r = await api('/api/devices/' + encodeURIComponent(id) + '/qr?size=200');
    box.innerHTML = r.svg;
    const link = $('#qrLink');
    if (link) link.value = r.url;
  } catch (e) {
    box.innerHTML = '<div class="qr-skel" style="color:var(--danger)">二维码生成失败</div>';
  }
}

function openTransferModal(d) {
  const m = $('#transferModal');
  if (!m) return;
  const asset = d.asset || {};
  m.dataset.devId = d.id;
  $('#transferSub').textContent = d.hostname + ' · 转交后自动生成流转记录，扫码即可查到';
  $('#tfFrom').textContent = asset.owner || '未指定';
  $('#tfTo').textContent = '新使用人';
  $('#t-to').value = '';
  $('#t-department').innerHTML = deptOptionsHtml(asset.department);
  syncLocDatalist();
  $('#t-location').value = asset.location || '';
  /* 转交原因：下拉预设，选「其他」时显示自定义输入框 */
  const noteSel = $('#t-note-sel');
  const noteBox = $('#t-note-custom');
  const noteInput = $('#t-note');
  if (noteSel) {
    noteSel.value = '更换使用人';
    if (noteBox) noteBox.style.display = 'none';
    if (noteInput) noteInput.value = '';
    noteSel.onchange = () => {
      const custom = noteSel.value === '__custom__';
      if (noteBox) noteBox.style.display = custom ? '' : 'none';
      if (noteInput && !custom) noteInput.value = '';
      if (custom && noteInput) noteInput.focus();
    };
  } else if (noteInput) {
    noteInput.value = '';
  }
  $('#tErr').textContent = '';
  $('#t-to').oninput = () => { $('#tfTo').textContent = $('#t-to').value.trim() || '新使用人'; };
  m.classList.remove('hidden');
  setTimeout(() => { const el = $('#t-to'); if (el) el.focus(); }, 60);
}

function closeTransferModal() {
  const m = $('#transferModal');
  if (m) m.classList.add('hidden');
}

/* 部门下拉选项：只允许划分到已有部门，不允许手填 */
function deptOptionsHtml(cur) {
  const deps = optAll().departments.slice();
  const c = (cur || '').trim();
  if (c && !deps.includes(c)) deps.unshift(c);
  return '<option value="">未分部门</option>' +
    deps.map((d) => `<option value="${esc(d)}" ${d === c ? 'selected' : ''}>${esc(d)}</option>`).join('');
}
