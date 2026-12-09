/* ---------------------- 维修 / 保养记录 ---------------------- */
const MT = {
  type: 'all', q: '', open: false, devSel: '', clock: null,
  // 与 server/maintenance.js 的 CATEGORIES 保持一致：首屏就能选类别，服务端返回后再覆盖
  cats: {
    repair: ['硬件故障', '系统/软件', '网络问题', '外设故障', '其他'],
    maintain: ['清洁除尘', '系统优化', '更换耗材', '硬件检测', '其他'],
  },
};

function mtTypeName(t) { return t === 'maintain' ? '保养' : '维修'; }
function mtMoney(n) { const v = Number(n) || 0; return v ? '¥' + (Math.round(v * 100) / 100).toLocaleString('zh-CN') : ''; }

/* 设备搜索用的索引文本：计算机名 / 使用人姓名 / 部门 / 位置 / IP 都能搜 */
function mtDevText(d) {
  const a = d.asset || {};
  return [d.hostname, a.owner, d.loginName, d.loginUser, a.department, a.location, a.assetNo, d.ip, d.mac, d.group]
    .filter(Boolean).join(' ').toLowerCase();
}
function mtDevLabel(d) {
  const a = d.asset || {};
  return [d.hostname, a.owner || d.loginName || d.loginUser, a.location].filter(Boolean).join(' · ');
}
/* 命中片段高亮（先转义再插 mark，避免 XSS） */
function mtHl(text, q) {
  const t = String(text || '');
  if (!q || !t) return esc(t);
  const i = t.toLowerCase().indexOf(q);
  if (i < 0) return esc(t);
  return esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
}

async function renderMaintainView() {
  setTitle('维修 / 保养');
  const m = String(location.hash).match(/[?&]dev=([^&]+)/);
  MT.devSel = m ? decodeURIComponent(m[1]) : '';
  MT.open = !!MT.devSel;
  if (MT.clock) { clearInterval(MT.clock); MT.clock = null; }
  const canCreate = canPerm('repair.create');
  const canManage = canPerm('repair.manage');

  $('#view').innerHTML = `
    <div class="card mt-hero">
      <div class="mt-hero-main">
        <h2>${ico('wrench', 20)} 维修 / 保养记录</h2>
        <p>手机端即可登记 · 日期自动记录为提交时刻，无需手动填写</p>
      </div>
      ${canCreate ? `<button class="btn btn-primary mt-new" id="mtNewBtn">${ico('plus', 15)} 登记维修 / 保养</button>` : ''}
    </div>

    <div class="kpis mt-kpis" id="mtKpis">
      <div class="kpi red"><div class="kpi-top"><span class="kpi-ico">${ico('wrench', 18)}</span><span class="kpi-name">本月维修</span></div><div class="kpi-value" id="mtkRepair">—</div><div class="kpi-foot">次</div></div>
      <div class="kpi green"><div class="kpi-top"><span class="kpi-ico">${ico('check', 18)}</span><span class="kpi-name">本月保养</span></div><div class="kpi-value" id="mtkMaintain">—</div><div class="kpi-foot">次</div></div>
      <div class="kpi amber"><div class="kpi-top"><span class="kpi-ico">${ico('coin', 18)}</span><span class="kpi-name">本月费用</span></div><div class="kpi-value" id="mtkCost">—</div><div class="kpi-foot">维修 / 更换配件合计</div></div>
      <div class="kpi blue"><div class="kpi-top"><span class="kpi-ico">${ico('log', 18)}</span><span class="kpi-name">累计记录</span></div><div class="kpi-value" id="mtkTotal">—</div><div class="kpi-foot" id="mtkDevices">涉及 0 台设备</div></div>
    </div>

    <div class="card mt-form-card${MT.open ? '' : ' hidden'}" id="mtFormCard">
      <div class="card-head"><h3>${ico('edit', 16)} 登记记录</h3><span class="sub">带 * 为必填 · 时间由服务器自动记录</span></div>
      <div class="card-body">
        <form id="mtForm" class="mt-form">
          <div class="field full"><label>选择电脑 *</label>
            <div class="mt-combo" id="mtCombo">
              <div class="mt-combo-box">
                ${ico('search', 15)}
                <input id="mtDevInput" class="mt-dev-input" autocomplete="off" spellcheck="false"
                  placeholder="输入姓名或计算机名搜索，如 张伟 / MT-TEST-PC">
                <button type="button" class="mt-combo-clear hidden" id="mtDevClear" title="清除">×</button>
              </div>
              <input type="hidden" id="mtDevice">
              <div class="mt-combo-list hidden" id="mtDevList"></div>
            </div>
          </div>
          <div class="field full"><label>类型 *</label>
            <div class="mt-types" id="mtTypes">
              <button type="button" class="mt-type on" data-t="repair">${ico('wrench', 14)} 维修</button>
              <button type="button" class="mt-type" data-t="maintain">${ico('check', 14)} 保养</button>
            </div>
          </div>
          <div class="field"><label>类别</label><select id="mtCat" class="mt-sel"></select></div>
          <div class="field"><label>费用（元）</label><input id="mtCost" type="number" min="0" step="0.01" placeholder="0"></div>
          <div class="field full"><label id="mtTitleLabel">故障现象 *</label><input id="mtTitle" maxlength="120" placeholder="如：开机蓝屏 / 风扇异响 / 无法联网"></div>
          <div class="field full"><label>详细说明</label><textarea id="mtDetail" rows="2" maxlength="1000" placeholder="故障经过、检测过程、更换的配件…"></textarea></div>
          <div class="field full"><label>处理结果</label><input id="mtResult" maxlength="500" placeholder="如：更换硬盘后恢复正常 / 已清理灰尘，温度下降 8℃"></div>
          <div class="field"><label>维修单位 / 经办</label><input id="mtVendor" maxlength="80" placeholder="选填"></div>
          <div class="field"><label>登记人</label><input id="mtOperator" maxlength="40" value="${esc((state.user && (state.user.name || state.user.username)) || '')}"></div>
          <div class="field full"><label>登记时间</label>
            <div class="mt-time">${ico('clock2', 14)} <b id="mtNow">—</b><span>提交时自动记录，不可修改</span></div>
          </div>
          <div class="field full mt-form-actions">
            <button type="submit" class="btn btn-primary" id="mtSave">${ico('check', 15)} 保存记录</button>
            <button type="button" class="btn" id="mtCancel">取消</button>
          </div>
        </form>
      </div>
    </div>

    <div class="card mt-list-card">
      <div class="card-head"><h3>${ico('log', 16)} 记录列表</h3><span class="sub" id="mtCount"></span></div>
      <div class="mt-toolbar">
        <div class="mt-chips" id="mtChips">
          <button class="mt-chip on" data-f="all">全部</button>
          <button class="mt-chip" data-f="repair">维修</button>
          <button class="mt-chip" data-f="maintain">保养</button>
        </div>
        <input id="mtSearch" class="mt-search" placeholder="搜索设备 / 故障 / 经办人">
      </div>
      <div id="mtList" class="mt-list"><div class="muted" style="padding:16px">加载中…</div></div>
    </div>
  `;

  /* 表单显示 / 隐藏 */
  const formCard = $('#mtFormCard');
  // 没有登记权限就不展示表单，避免填完提交才被服务端拒绝
  if (!canCreate) formCard.classList.add('hidden');
  const toggleForm = (show) => {
    MT.open = show;
    formCard.classList.toggle('hidden', !show);
    if (show) {
      formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => { const el = $('#mtTitle'); if (el) el.focus(); }, 250);
    }
  };
  const newBtn = $('#mtNewBtn');
  if (newBtn) newBtn.addEventListener('click', () => toggleForm(true));
  const cancelBtn = $('#mtCancel');
  if (cancelBtn) cancelBtn.addEventListener('click', () => toggleForm(false));

  /* 实时时钟（展示用，真正入库时间由服务器决定） */
  const tick = () => {
    const el = $('#mtNow');
    if (!el) { clearInterval(MT.clock); MT.clock = null; return; }
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    el.textContent = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };
  tick();
  MT.clock = setInterval(tick, 1000);

  /* 类型切换：同步类别下拉与标题占位 */
  let curType = 'repair';
  const fillCats = (type) => {
    const cats = (MT.cats && MT.cats[type]) || [];
    const sel = $('#mtCat');
    if (sel) sel.innerHTML = cats.map((c) => `<option>${esc(c)}</option>`).join('');
    const lb = $('#mtTitleLabel');
    const ti = $('#mtTitle');
    if (lb) lb.textContent = type === 'repair' ? '故障现象 *' : '保养内容 *';
    if (ti) ti.placeholder = type === 'repair' ? '如：开机蓝屏 / 风扇异响 / 无法联网' : '如：季度除尘保养 / 更换导热硅脂';
  };
  $$('#mtTypes .mt-type').forEach((b) => b.addEventListener('click', () => {
    curType = b.dataset.t;
    $$('#mtTypes .mt-type').forEach((x) => x.classList.toggle('on', x === b));
    fillCats(curType);
  }));
  fillCats(curType);

  /* ---------- 选择电脑：可直接输入姓名 / 计算机名搜索的组合框 ---------- */
  const combo = $('#mtCombo');
  const devInput = $('#mtDevInput');
  const devHidden = $('#mtDevice');
  const devList = $('#mtDevList');
  const devClear = $('#mtDevClear');
  let devRows = [];
  let devIdx = -1;

  const devAll = () => (state.devices || []).slice()
    .sort((a, b) => String(a.hostname).localeCompare(String(b.hostname), 'zh-CN'));

  function devClose() {
    if (!devList) return;
    devList.classList.add('hidden');
    if (combo) combo.classList.remove('open');
  }

  function devMark(i) {
    const rows = devList.querySelectorAll('.mt-opt');
    rows.forEach((el, n) => el.classList.toggle('on', n === i));
    const cur = rows[i];
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  }

  function devRender(q) {
    if (!devList) return;
    const kw = String(q || '').trim().toLowerCase();
    devRows = devAll().filter((d) => !kw || mtDevText(d).includes(kw));
    devIdx = devRows.length ? 0 : -1;
    if (!devRows.length) {
      devList.innerHTML = '<div class="mt-combo-empty">没有匹配的电脑<br><span>试试输入使用人姓名、计算机名或部门</span></div>';
    } else {
      devList.innerHTML = devRows.slice(0, 80).map((d, i) => {
        const a = d.asset || {};
        const owner = a.owner || d.loginName || d.loginUser;
        const meta = [a.department, a.location].filter(Boolean).join(' · ');
        return `<button type="button" class="mt-opt${i === 0 ? ' on' : ''}" data-i="${i}" data-id="${esc(d.id)}">
          <span class="mt-opt-main"><b>${mtHl(d.hostname, kw)}</b>${owner ? `<em>${mtHl(owner, kw)}</em>` : ''}</span>
          <span class="mt-opt-meta">${meta ? esc(meta) : esc(d.ip || '')}</span>
        </button>`;
      }).join('') + (devRows.length > 80
        ? `<div class="mt-combo-more">还有 ${devRows.length - 80} 台，继续输入可缩小范围</div>` : '');
    }
    devList.classList.remove('hidden');
    if (combo) combo.classList.add('open');
  }

  function devPick(id) {
    const d = devAll().find((x) => x.id === id);
    if (!d) return;
    devHidden.value = d.id;
    devInput.value = mtDevLabel(d);
    devClear.classList.remove('hidden');
    devClose();
  }

  function devReset() {
    devHidden.value = '';
    devInput.value = '';
    devClear.classList.add('hidden');
    devClose();
  }

  /* 带 ?dev= 进入时预选 */
  if (MT.devSel) devPick(MT.devSel);

  devInput.addEventListener('focus', () => {
    devInput.select();
    devRender('');
  });
  devInput.addEventListener('input', () => {
    devHidden.value = '';                 // 重新输入即视为重新选择
    devClear.classList.toggle('hidden', !devInput.value);
    devRender(devInput.value);
  });
  devInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (devList.classList.contains('hidden')) { devRender(devInput.value); return; }
      if (devRows.length) { devIdx = Math.min(devRows.length - 1, devIdx + 1); devMark(devIdx); }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (devRows.length) { devIdx = Math.max(0, devIdx - 1); devMark(devIdx); }
    } else if (e.key === 'Enter') {
      if (!devList.classList.contains('hidden') && devIdx >= 0 && devRows[devIdx]) {
        e.preventDefault();
        devPick(devRows[devIdx].id);
      }
    } else if (e.key === 'Escape') {
      devClose();
      devInput.blur();
    }
  });
  devInput.addEventListener('blur', () => {
    setTimeout(() => {
      // 已重新聚焦（例如点了清除按钮后立刻再输入），不清理，避免把刚输入的内容抹掉
      if (document.activeElement === devInput || combo.contains(document.activeElement)) return;
      devClose();
      if (!devHidden.value && devInput.value.trim()) devInput.value = '';  // 未选中则清空，避免误以为已选
    }, 160);
  });
  devList.addEventListener('mousedown', (e) => {
    const btn = e.target.closest('.mt-opt');
    if (!btn) return;
    e.preventDefault();
    devPick(btn.dataset.id);
    devInput.blur();
  });
  devClear.addEventListener('mousedown', (e) => e.preventDefault());   // 不抢焦点，避免触发 blur 清理
  devClear.addEventListener('click', () => { devReset(); devInput.focus(); });
  devList.addEventListener('mouseover', (e) => {
    const btn = e.target.closest('.mt-opt');
    if (!btn) return;
    devIdx = Number(btn.dataset.i);
    devMark(devIdx);
  });

  /* 提交 */
  const form = $('#mtForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#mtSave');
    const payload = {
      deviceId: $('#mtDevice').value,
      type: curType,
      category: $('#mtCat').value,
      title: $('#mtTitle').value.trim(),
      detail: $('#mtDetail').value.trim(),
      result: $('#mtResult').value.trim(),
      cost: Number($('#mtCost').value) || 0,
      vendor: $('#mtVendor').value.trim(),
      operator: $('#mtOperator').value.trim(),
    };
    if (!payload.deviceId) {
      toast(devInput.value.trim() ? '请从搜索列表中选择一台电脑' : '请先选择电脑');
      devInput.focus();
      return;
    }
    if (!payload.title) { toast(curType === 'repair' ? '请填写故障现象' : '请填写保养内容'); return; }
    btn.disabled = true;
    btn.textContent = '保存中…';
    try {
      const r = await api('/api/maintenance', { method: 'POST', body: JSON.stringify(payload) });
      toast('已登记（' + (r.record ? dt(r.record.at) : '') + '）');
      form.reset();
      $('#mtOperator').value = (state.user && (state.user.name || state.user.username)) || '';
      fillCats(curType);
      devPick(payload.deviceId);            // 保留刚登记的电脑，连续登记同一台更方便
      await mtLoadList();
    } catch (err) {
      toast(err.message);
    }
    btn.disabled = false;
    btn.innerHTML = ico('check', 15) + ' 保存记录';
  });

  /* 列表筛选 */
  $$('#mtChips .mt-chip').forEach((b) => b.addEventListener('click', () => {
    MT.type = b.dataset.f;
    $$('#mtChips .mt-chip').forEach((x) => x.classList.toggle('on', x === b));
    mtLoadList();
  }));
  const ms = $('#mtSearch');
  let st = null;
  ms.addEventListener('input', () => {
    if (st) clearTimeout(st);
    st = setTimeout(() => { MT.q = ms.value.trim(); mtLoadList(); }, 220);
  });

  MT.canManage = canManage;
  await mtLoadList();
}

async function mtLoadList() {
  const box = $('#mtList');
  if (!box) return;
  const qs = new URLSearchParams();
  if (MT.type && MT.type !== 'all') qs.set('type', MT.type);
  if (MT.q) qs.set('q', MT.q);
  try {
    const r = await api('/api/maintenance?' + qs.toString());
    if (!$('#mtList')) return;
    const st = r.stats || {};
    MT.cats = r.categories || MT.cats;
    const set = (id, v) => { const el = $('#' + id); if (el) el.textContent = v; };
    set('mtkRepair', st.monthRepair != null ? st.monthRepair : 0);
    set('mtkMaintain', st.monthMaintain != null ? st.monthMaintain : 0);
    set('mtkCost', st.monthCost ? mtMoney(st.monthCost) : '0');
    set('mtkTotal', st.total || 0);
    const dv = $('#mtkDevices');
    if (dv) dv.textContent = '涉及 ' + (st.devices || 0) + ' 台设备';
    const cnt = $('#mtCount');
    if (cnt) cnt.textContent = (r.records || []).length + ' 条记录';

    const list = r.records || [];
    if (!list.length) {
      box.innerHTML = `<div class="empty" style="margin:36px auto"><h4>暂无记录</h4><p>${MT.q || MT.type !== 'all' ? '换个筛选条件试试' : '点击「登记维修 / 保养」开始记录'}</p></div>`;
      return;
    }
    box.innerHTML = list.map((x) => `
      <div class="mt-row">
        <span class="mt-badge ${x.type}">${esc(x.typeName)}</span>
        <div class="mt-main">
          <div class="mt-line1">
            <b class="mt-host">${esc(x.hostname)}</b>
            <span class="mt-cat">${esc(x.category || '其它')}</span>
            ${x.cost ? `<span class="mt-cost">${mtMoney(x.cost)}</span>` : ''}
          </div>
          <div class="mt-title">${esc(x.title)}</div>
          ${x.detail ? `<div class="mt-detail">${esc(x.detail)}</div>` : ''}
          ${x.result ? `<div class="mt-result">${ico('check', 12)} ${esc(x.result)}</div>` : ''}
          <div class="mt-meta">
            <span>${dt(x.at)}</span>
            ${x.operator ? '<span>登记 ' + esc(x.operator) + '</span>' : ''}
            ${x.vendor ? '<span>' + esc(x.vendor) + '</span>' : ''}
          </div>
        </div>
        ${MT.canManage ? `<button class="rbtn danger mt-del" data-del="${esc(x.id)}" title="删除记录">删除</button>` : ''}
      </div>`).join('');

    $$('#mtList [data-del]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.del;
      if (!confirm('确定删除这条维修 / 保养记录吗？删除后不可恢复。')) return;
      try {
        await api('/api/maintenance/' + encodeURIComponent(id), { method: 'DELETE' });
        toast('已删除');
        mtLoadList();
      } catch (e) { toast(e.message); }
    }));
  } catch (e) {
    box.innerHTML = `<div class="empty" style="margin:36px auto"><h4>加载失败</h4><p>${esc(e.message)}</p></div>`;
  }
}
