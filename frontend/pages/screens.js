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
      <button class="btn btn-sm" id="monVideo">${ico('download', 14)} 导出MP4</button>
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
  $('#monVideo').addEventListener('click', async () => {
    if (!MON.day) { toast('还没有可选的日期'); return; }
    toast('正在生成全天 MP4 录像，约需 30 秒~2 分钟，请勿关闭页面…');
    try {
      const r = await fetch('/api/screens/' + encodeURIComponent(MON.id) + '/video?date=' + MON.day);
      if (!r.ok) {
        let m = 'MP4 生成失败';
        try { m = (await r.json()).error || m; } catch (_) {}
        toast(m); return;
      }
      const b = await r.blob();
      const host = (dev.hostname || MON.id || 'screen').replace(/[\\/:*?"<>|]/g, '_');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = '录屏_' + host + '_' + MON.day.slice(0, 4) + '-' + MON.day.slice(4, 6) + '-' + MON.day.slice(6, 8) + '.mp4';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 8000);
      toast('MP4 已生成，开始下载');
    } catch (e) { toast('MP4 生成失败：网络错误'); }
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
