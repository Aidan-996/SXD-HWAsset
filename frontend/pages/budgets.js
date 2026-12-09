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
