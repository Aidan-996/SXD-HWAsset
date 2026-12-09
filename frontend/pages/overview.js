/* ------------------------- 首页数据看板 ------------------------- */
function pctCls(v) {
  const n = Number(v) || 0;
  if (n >= 85) return 'hot';
  if (n >= 60) return 'warm';
  return 'ok';
}

/* 单条性能条：标签 + 进度 + 数值 */
function perfRow(label, val) {
  const n = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
  return `<div class="pf"><span class="pf-l">${label}</span>
    <div class="pf-track"><i class="pf-fill ${pctCls(n)}" style="width:${n}%"></i></div>
    <b class="pf-v ${pctCls(n)}">${n}%</b></div>`;
}

/* 温度小徽章：超过阈值自动走黄 / 红 */
function tempChip(label, v, limit) {
  const n = Math.round((Number(v) || 0) * 10) / 10;
  if (!n) return `<span class="temp-chip none">${label} —</span>`;
  const lv = typeof tempLevel === 'function' ? tempLevel(n, limit) : 0;
  const cls = lv >= 2 ? 'danger' : lv === 1 ? 'warn' : 'ok';
  return `<span class="temp-chip ${cls}" title="${label} ${n}℃（告警阈值 ${limit}℃）">${label} ${n}°</span>`;
}

function renderOverview() {
  setTitle('首页');
  const all = state.devices || [];
  const onlineList = all.filter((d) => d.online && !d.manual);
  const online = onlineList.length;
  const manualN = all.filter((d) => d.manual).length;
  const offline = Math.max(0, all.length - online);
  const avg = (arr, f) => (arr.length ? Math.round(arr.reduce((s, d) => s + (Number(f(d)) || 0), 0) / arr.length) : 0);
  const avgCpu = avg(onlineList, (d) => d.metrics && d.metrics.cpu);
  const avgMem = avg(onlineList, (d) => d.metrics && d.metrics.memUsedPct);
  const avgDisk = avg(onlineList, (d) => d.metrics && d.metrics.diskUsedPct);
  const rate = all.length ? Math.round((online / all.length) * 100) : 0;
  const ts = typeof thermalStats === 'function' ? thermalStats() : { total: 0, over: 0, warm: 0, hot: null };
  const tCfg = typeof thermalCfgOf === 'function' ? thermalCfgOf() : { cpu: 80, gpu: 85, mem: 80, disk: 55, board: 70 };

  /* 温度分布：按每台设备的最高温分档 */
  const buckets = [
    { name: '正常 <60℃', min: 0, max: 60, color: '#16a34a', n: 0 },
    { name: '偏高 60-75℃', min: 60, max: 75, color: '#f59e0b', n: 0 },
    { name: '过热 75-85℃', min: 75, max: 85, color: '#ea580c', n: 0 },
    { name: '危险 ≥85℃', min: 85, max: 999, color: '#dc2626', n: 0 },
  ];
  const withT = onlineList.filter((d) => d.thermal && Number(d.thermal.hottest) > 0);
  withT.forEach((d) => {
    const v = Number(d.thermal.hottest);
    const b = buckets.find((x) => v >= x.min && v < x.max);
    if (b) b.n++;
  });

  /* 位置分布 */
  const locMap = new Map();
  all.forEach((d) => {
    const l = String((d.asset && d.asset.location) || '').trim() || '未设置位置';
    locMap.set(l, (locMap.get(l) || 0) + 1);
  });
  const locDist = [...locMap.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n).slice(0, 7);

  /* 部门分布 */
  const deptMap = new Map();
  all.forEach((d) => {
    const l = String((d.asset && d.asset.department) || '').trim() || '未分部门';
    deptMap.set(l, (deptMap.get(l) || 0) + 1);
  });
  const deptDist = [...deptMap.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n).slice(0, 6);

  /* 风险排序：温度超限优先，其次 CPU + 内存占用 */
  const risk = (d) => (d.thermal && d.thermal.level ? d.thermal.level * 100 : 0) +
    (Number(d.metrics && d.metrics.cpu) || 0) + (Number(d.metrics && d.metrics.memUsedPct) || 0);
  const ranked = onlineList.slice().sort((a, b) => risk(b) - risk(a));
  const topRows = ranked.slice(0, 10);

  const now = new Date();
  const h = now.getHours();
  const greet = h < 6 ? '凌晨好' : h < 9 ? '早上好' : h < 12 ? '上午好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好';
  const week = '日一二三四五六'.charAt(now.getDay());
  const dateText = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 星期${week}`;
  const me = state.user || {};

  $('#view').innerHTML = `
    <div class="hello hello-dash">
      <div>
        <h2>${greet}，${esc(me.name || me.username || '朋友')} 👋</h2>
        <span class="date">${dateText} · 全公司电脑运行看板</span>
      </div>
      <div class="hello-actions">
        ${canPerm('device.create') ? `<button class="qbtn primary" onclick="openManualModal()">${ico('plus', 15)} 新增资产</button>` : ''}
        ${canPerm('device.import') ? `<a class="qbtn" href="#/stockin">${ico('scan', 15)} 扫码登记</a>` : ''}
        ${canPerm('form.create') ? `<a class="qbtn" href="#/forms">${ico('sign', 15)} 领用借出</a>` : ''}
        ${canPerm('alert.view') ? `<a class="qbtn" href="#/thermal">${ico('warn', 15)} 温度监控</a>` : ''}
      </div>
    </div>

    <div class="kpis kpis-6">
      <div class="kpi blue">
        <div class="kpi-top"><span class="kpi-ico">${ico('box', 18)}</span><span class="kpi-name">资产总数</span></div>
        <div class="kpi-value" data-k="total">${all.length}<small>台</small></div>
        <div class="kpi-foot">采集端 ${all.length - manualN} 台 · 台账 ${manualN} 台</div>
      </div>
      <div class="kpi green">
        <div class="kpi-top"><span class="kpi-ico">${ico('monitor', 18)}</span><span class="kpi-name">在线设备</span></div>
        <div class="kpi-value" data-k="online">${online}<small>台</small></div>
        <div class="kpi-foot">离线 <b data-k="offline">${offline}</b> 台 · 在线率 <b data-k="rate">${rate}%</b></div>
      </div>
      <div class="kpi indigo">
        <div class="kpi-top"><span class="kpi-ico">${ico('cpu', 18)}</span><span class="kpi-name">平均 CPU</span></div>
        <div class="kpi-value" data-k="avg">${avgCpu}<small>%</small></div>
        <div class="kpi-foot">${avgCpu >= 80 ? '整体负载偏高' : avgCpu >= 50 ? '负载中等' : '整体负载平稳'}</div>
      </div>
      <div class="kpi violet">
        <div class="kpi-top"><span class="kpi-ico">${ico('chip', 18)}</span><span class="kpi-name">平均内存</span></div>
        <div class="kpi-value" data-k="avgmem">${avgMem}<small>%</small></div>
        <div class="kpi-foot">磁盘平均占用 ${avgDisk}%</div>
      </div>
      <div class="kpi ${ts.over ? 'red' : 'amber'}">
        <div class="kpi-top"><span class="kpi-ico">${ico('warn', 18)}</span><span class="kpi-name">温度超限</span></div>
        <div class="kpi-value">${ts.over}<small>台</small></div>
        <div class="kpi-foot">${ts.total ? '在监测 ' + ts.total + ' 台 · 偏高 ' + ts.warm + ' 台' : '暂无温度数据'}</div>
      </div>
      <div class="kpi slate">
        <div class="kpi-top"><span class="kpi-ico">${ico('clock2', 18)}</span><span class="kpi-name">借用中</span></div>
        <div class="kpi-value" id="kpiBorrow">…</div>
        <div class="kpi-foot" id="kpiBorrowFoot">含待归还的借用设备</div>
      </div>
    </div>

    <div class="card dash-perf">
      <div class="card-head">
        <h3>${ico('cpu', 16)} 性能与温度总览</h3>
        <span class="sub">按风险排序 · 实时采集数据</span>
        <a class="btn btn-sm" href="#/devices">查看全部 ${all.length} 台</a>
      </div>
      <div class="dash-perf-head">
        <span>设备 / 使用人</span><span>CPU / 内存 / 磁盘 占用</span><span>温度</span>
      </div>
      <div class="dash-perf-body">
        ${topRows.length ? topRows.map((d) => {
          const th = d.thermal || {};
          const lvl = Number(th.level) || 0;
          return `<div class="dash-row" onclick="location.hash='#/devices/${encodeURIComponent(d.id)}'">
            <div class="dr-host">
              <span class="live-dot ${d.online ? 'on' : 'off'}"></span>
              <div>
                <b>${esc(d.hostname)}</b>
                <em>${esc((d.asset && d.asset.owner) || '未指定')} · ${esc((d.asset && d.asset.location) || '未设置位置')}</em>
              </div>
            </div>
            <div class="dr-perf">
              ${perfRow('CPU', d.metrics && d.metrics.cpu)}
              ${perfRow('内存', d.metrics && d.metrics.memUsedPct)}
              ${perfRow('磁盘', d.metrics && d.metrics.diskUsedPct)}
            </div>
            <div class="dr-temp">
              ${lvl >= 2 ? '<span class="badge danger" style="margin-bottom:4px">超限</span>' : ''}
              ${tempChip('CPU', th.cpu, tCfg.cpu)}
              ${tempChip('显卡', th.gpu, tCfg.gpu)}
              ${tempChip('硬盘', th.disk, tCfg.disk)}
            </div>
          </div>`;
        }).join('') : `<div class="empty" style="margin:40px auto"><h4>还没有在线设备</h4><p>在需要纳管的电脑上运行采集端安装包后，这里会显示实时性能与温度</p></div>`}
      </div>
    </div>

    <div class="dash-3">
      <div class="card">
        <div class="card-head"><h3>${ico('monitor', 16)} 在线状态</h3></div>
        <div class="dash-donut">
          ${donutSvg([{ name: '在线', value: online }, { name: '离线', value: Math.max(0, all.length - online) }], 132)}
          <div class="dash-legend">
            <div><i style="background:#2563eb"></i>在线 <b>${online}</b> 台</div>
            <div><i style="background:#cbd5e1"></i>离线 <b>${Math.max(0, all.length - online)}</b> 台</div>
            <div class="muted" style="font-size:12px;margin-top:6px">采集端 5 分钟心跳，超 6 分钟判离线</div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${ico('warn', 16)} 温度分布</h3><span class="sub">${withT.length} 台有传感器数据</span></div>
        <div class="temp-buckets">
          ${withT.length ? `
            <div class="stack-bar">
              ${buckets.filter((b) => b.n).map((b) => `<i style="width:${(b.n / withT.length) * 100}%;background:${b.color}" title="${b.name} ${b.n} 台"></i>`).join('')}
            </div>
            ${buckets.map((b) => `<div class="legend-row"><span><i style="background:${b.color}"></i>${b.name}</span><b>${b.n} 台</b></div>`).join('')}
          ` : '<div class="muted" style="padding:16px 0">暂未采集到温度数据（需采集端完成一次上报）</div>'}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${ico('tag', 16)} 位置分布</h3><a class="btn btn-sm" href="#/locations">管理位置</a></div>
        <div class="dist-bars">
          ${locDist.length ? locDist.map((x) => `
            <div class="dist-row">
              <span class="dist-name" title="${esc(x.name)}">${esc(x.name)}</span>
              <div class="dist-track"><i style="width:${Math.round(x.n * 100 / Math.max(1, all.length))}%"></i></div>
              <b>${x.n}</b>
            </div>`).join('') : '<div class="muted">暂无设备</div>'}
        </div>
      </div>
    </div>

    <div class="dash-2">
      <div class="card">
        <div class="card-head"><h3>${ico('users', 16)} 部门分布</h3><span class="sub">按设备数量</span></div>
        <div class="dist-bars">
          ${deptDist.length ? deptDist.map((x) => `
            <div class="dist-row">
              <span class="dist-name" title="${esc(x.name)}">${esc(x.name)}</span>
              <div class="dist-track"><i class="alt" style="width:${Math.round(x.n * 100 / Math.max(1, all.length))}%"></i></div>
              <b>${x.n}</b>
            </div>`).join('') : '<div class="muted">暂无设备</div>'}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>${ico('clock2', 16)} 到期提醒</h3><span class="sub">借用设备归还日期</span></div>
        <div class="card-body"><div id="dueList"><div class="muted">加载中…</div></div></div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head"><h3>${ico('clock', 16)} 最近操作</h3>${canPerm('log.view') ? '<a class="btn btn-sm" href="#/logs">全部日志</a>' : ''}</div>
      <div class="card-body"><div id="recentOps"><div class="muted">加载中…</div></div></div>
    </div>
  `;

  // 借用中数量 + 到期提醒
  api('/api/forms?status=signed&type=borrow').then((r) => {
    const forms = (r.forms || []).filter((f) => f.type === 'borrow');
    const totalBorrow = forms.reduce((s, f) => s + (f.items || []).length, 0);
    const kb = $('#kpiBorrow'); if (kb) kb.textContent = totalBorrow;

    const nowT = Date.now();
    const rows = [];
    for (const f of forms) {
      for (const it of f.items || []) {
        const dev = store_devices_lookup(it.id);
        const stillOut = dev && dev.asset && dev.asset.owner === f.applicant;
        if (!stillOut) continue;
        const daysLeft = f.expectReturn ? Math.ceil((f.expectReturn - nowT) / 86400000) : null;
        rows.push({ f, it, daysLeft });
      }
    }
    rows.sort((a, b) => (a.daysLeft == null ? 9e9 : a.daysLeft) - (b.daysLeft == null ? 9e9 : b.daysLeft));
    const kf = $('#kpiBorrowFoot');
    const overdue = rows.filter((x) => x.daysLeft != null && x.daysLeft < 0).length;
    if (kf) kf.textContent = overdue ? `${overdue} 台已逾期，请及时归还` : '均在归还期限内';
    const box = $('#dueList');
    if (!box) return;
    box.innerHTML = rows.length ? rows.slice(0, 6).map((x) => {
      const dl = x.daysLeft;
      const badge = dl == null ? '<span class="badge">长期借用</span>'
        : dl < 0 ? `<span class="badge danger">已逾期 ${-dl} 天</span>`
        : dl === 0 ? '<span class="badge warn">今天到期</span>'
        : `<span class="badge blue">剩 ${dl} 天</span>`;
      return `<div class="feed-row" onclick="location.hash='#/forms/${encodeURIComponent(x.f.id)}'">
        <div class="feed-avatar">${ico('monitor', 16)}</div>
        <div class="feed-main">
          <div class="feed-name">${esc(x.it.hostname || x.it.model || '设备')}</div>
          <div class="feed-sub">${esc(x.f.applicant)} · ${esc(x.f.department || '—')} · 借出 ${x.f.signedAt ? dt(x.f.signedAt).slice(0, 10) : '—'}</div>
        </div>
        ${badge}
      </div>`;
    }).join('') : '<div class="muted" style="padding:14px 0;text-align:center">☑ 暂无即将到期的借用</div>';
  }).catch(() => {
    const kb = $('#kpiBorrow'); if (kb) kb.textContent = '0';
    const box = $('#dueList'); if (box) box.innerHTML = '<div class="muted">暂无借用记录</div>';
  });

  // 最近操作：有日志权限的看审计日志，其他人看设备动态
  const ops = $('#recentOps');
  if (canPerm('log.view')) {
    api('/api/logs?size=8').then((r) => {
      ops.innerHTML = (r.rows || []).length ? r.rows.map((row) => `
        <div class="feed-row" style="cursor:default">
          <div class="feed-avatar">${ico('users', 16)}</div>
          <div class="feed-main">
            <div class="feed-name">${esc(row.name || row.username)} · ${esc(row.actionName)}</div>
            <div class="feed-sub">${esc(row.targetName || row.detail || '')}</div>
          </div>
          <div class="feed-time">${timeAgo(row.at)}</div>
        </div>`).join('') : '<div class="muted">暂无操作记录</div>';
    }).catch(() => { ops.innerHTML = '<div class="muted">暂无操作记录</div>'; });
  } else {
    const stats = state.stats || computeStatsFallback();
    ops.innerHTML = stats.recent && stats.recent.length
      ? stats.recent.map(feedRow).join('')
      : '<div class="muted">还没有设备接入</div>';
  }
}

/* 按 id 在本地设备缓存中查找（找不到返回 null） */
function store_devices_lookup(id) {
  return (state.devices || []).find((d) => d.id === id) || null;
}

function computeStatsFallback() {
  const all = state.devices;
  const online = all.filter((d) => d.online);
  const osMap = new Map();
  all.forEach((d) => {
    const k = (d.os || '未知').replace(/Microsoft /, '').split(' ').slice(0, 2).join(' ');
    osMap.set(k, (osMap.get(k) || 0) + 1);
  });
  return {
    total: all.length, online: online.length, offline: all.length - online.length,
    onlineRate: all.length ? Math.round((online.length / all.length) * 100) : 0,
    avgCpu: online.length ? Math.round(online.reduce((s, d) => s + d.metrics.cpu, 0) / online.length) : 0,
    avgMem: online.length ? Math.round(online.reduce((s, d) => s + d.metrics.memUsedPct, 0) / online.length) : 0,
    osDist: [...osMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
    memDist: [{ name: '≤8GB', value: 0 }, { name: '16GB', value: 0 }, { name: '32GB', value: 0 }, { name: '≥64GB', value: 0 }],
    recent: all.slice().sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 6),
    highLoad: [],
  };
}

function patchOverview(stats) {
  if (!stats || state.route.name !== 'overview') return;
  const set = (k, v) => { const el = $(`[data-k="${k}"]`); if (el) el.innerHTML = v; };
  set('total', stats.total + '<small>台</small>');
  set('online', stats.online + '<small>台</small>');
  set('offline', stats.offline + '<small>台</small>');
  set('rate', stats.onlineRate + '%');
  set('avg', stats.avgCpu + '%<small>CPU</small>');
  set('avgmem', stats.avgMem + '%');

  const bars = $('[data-bars]');
  if (bars) bars.innerHTML = barsHtml(stats.memDist, stats.total);
  const feed = $('[data-feed]');
  if (feed && stats.recent) feed.innerHTML = stats.recent.map(feedRow).join('') || '<div class="muted">还没有设备接入</div>';
  const load = $('[data-load]');
  if (load) load.innerHTML = (stats.highLoad && stats.highLoad.length)
    ? stats.highLoad.map(loadRow).join('') : '<div class="muted">所有在线设备负载正常</div>';
}

const PALETTE = ['#2563eb', '#60a5fa', '#0ea5e9', '#818cf8', '#a5b4fc', '#cbd5e1', '#7dd3fc'];

function donutSvg(data, size = 148) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const stroke = 17;
  const r = (size - stroke) / 2 - 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const cx = size / 2;
  const rings = data.map((d, i) => {
    const len = (d.value / total) * c;
    const seg = `<circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="${PALETTE[i % PALETTE.length]}"
      stroke-width="${stroke}" stroke-dasharray="${len - 1.5} ${c - len + 1.5}"
      stroke-dashoffset="${-offset}" stroke-linecap="butt"></circle>`;
    offset += len;
    return seg;
  }).join('');
  return `<div class="donut" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}" style="transform:rotate(-90deg)">
      <circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="#eef2f8" stroke-width="${stroke}"></circle>
      ${rings}
    </svg>
    <div class="donut-center"><b>${total}</b><span>台设备</span></div>
  </div>`;
}

function barsHtml(dist, total) {
  const max = Math.max(1, ...dist.map((d) => d.value));
  return dist.map((d) => `
    <div class="bar-row">
      <div class="bar-top"><span>${esc(d.name)}</span><b>${d.value} 台</b></div>
      <div class="bar-track"><div class="bar-fill" style="width:${(d.value / max) * 100}%"></div></div>
    </div>`).join('') + `<div class="muted" style="font-size:12px;margin-top:2px">合计 ${total} 台</div>`;
}

function feedRow(d) {
  return `<div class="feed-row" onclick="location.hash='#/devices/${encodeURIComponent(d.id)}'">
    <div class="feed-avatar">${ico('monitor', 16)}</div>
    <div class="feed-main">
      <div class="feed-name">${esc(d.hostname)}</div>
      <div class="feed-sub">${esc(d.owner || '未指定使用人')} · ${esc(d.ip || '无 IP')}</div>
    </div>
    <div class="feed-time">${timeAgo(d.lastSeen)}</div>
  </div>`;
}

function loadRow(d) {
  const cpu = Math.round(d.metrics.cpu);
  const mem = Math.round(d.metrics.memUsedPct);
  return `<div class="feed-row" onclick="location.hash='#/devices/${encodeURIComponent(d.id)}'">
    <div class="feed-avatar">${ico('cpu', 16)}</div>
    <div class="feed-main">
      <div class="feed-name">${esc(d.hostname)}</div>
      <div class="feed-sub">${esc(d.owner || d.loginUser || '未指定使用人')}</div>
    </div>
    <div class="feed-time">
      <span class="badge ${cpu > 60 ? 'danger' : ''}">CPU ${cpu}%</span>
      <span class="badge ${mem > 85 ? 'danger' : ''}" style="margin-left:4px">内存 ${mem}%</span>
    </div>
  </div>`;
}
