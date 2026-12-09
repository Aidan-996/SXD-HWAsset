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
