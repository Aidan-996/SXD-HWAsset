/* ==================================================================
 *  远程协助（远程桌面）
 *  - 设备列表：发起协助
 *  - 全屏查看器：实时画面 + 鼠标 / 键盘 / 文字回传
 *  仅拥有 remote.view / remote.control 权限的账号可见
 * ================================================================== */
let RD = {
  devices: [],
  q: '',
  onlyOnline: false,
  sid: null,
  timer: null,
  statusTimer: null,
  queue: [],
  sending: false,
  control: false,
  fpsCount: 0,
  fpsAt: 0,
  lastMove: 0,
  session: null,
};

function rdBadge(on) {
  return `<span class="badge ${on ? 'on' : 'off'}">${on ? '在线' : '离线'}</span>`;
}

async function renderRemoteView() {
  setTitle('远程协助', '像坐在对方电脑前一样操作：实时桌面 + 鼠标键盘控制，仅授权账号可用');
  const canControl = canPerm('remote.control');
  const canFiles = canPerm('remote.files');
  $('#view').innerHTML = `
    <div class="rd-note">
      ${ico('remote', 18)}
      <div>
        <strong>远程协助</strong>
        <p>选择一台在线电脑发起协助，画面实时传输、不落盘、不录制；被控端无需安装第三方软件。${canControl ? '' : ' 你当前只有查看权限，无法发起或控制。'}</p>
      </div>
    </div>
    <div class="toolbar">
      <div class="search">${ico('search', 16)}<input id="rdQ" placeholder="搜索电脑名 / 使用人 / 部门 / IP" value="${esc(RD.q)}"></div>
      <label class="mini-check"><input type="checkbox" id="rdOnline" ${RD.onlyOnline ? 'checked' : ''}> 只看在线</label>
      <div class="spacer"></div>
      <button class="btn btn-sm" id="rdRefresh">${ico('refresh', 14)} 刷新</button>
    </div>
    <div class="card table-card">
      <div class="table-scroll">
        <table>
          <thead><tr><th>电脑</th><th>使用人 / 部门</th><th>IP 地址</th><th>状态</th><th>采集端</th><th style="width:170px"></th></tr></thead>
          <tbody id="rdRows"><tr><td colspan="6"><div class="empty"><h4>加载中…</h4></div></td></tr></tbody>
        </table>
      </div>
    </div>`;

  const load = async () => {
    let list = [];
    try {
      const r = await api('/api/devices');
      list = r.devices || [];
    } catch (_) { list = state.devices || []; }
    RD.devices = list.filter((d) => !d.manual);
    paint();
  };

  const paint = () => {
    const q = RD.q.trim().toLowerCase();
    const rows = RD.devices.filter((d) => {
      if (RD.onlyOnline && !d.online) return false;
      if (!q) return true;
      const hay = [d.hostname, d.ip, d.asset && d.asset.owner, d.asset && d.asset.department, d.asset && d.asset.assetNo, d.loginName]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    const tb = $('#rdRows');
    if (!tb) return;
    if (!rows.length) {
      tb.innerHTML = `<tr><td colspan="6"><div class="empty"><h4>没有匹配的电脑</h4><p>只会列出已安装采集端的电脑；离线电脑无法发起协助</p></div></td></tr>`;
      return;
    }
    tb.innerHTML = rows.map((d) => {
      const a = d.asset || {};
      const ver = d.agentVersion ? ('v' + d.agentVersion) : '—';
      return `<tr data-rid="${esc(d.id)}">
        <td><div class="cell-main">${esc(d.hostname || '未命名')}</div><div class="cell-sub">${esc([d.deviceVendor, d.deviceModel].filter(Boolean).join(' '))}</div></td>
        <td style="white-space:nowrap"><div class="cell-main">${esc(a.owner || d.loginName || '未指定')}</div><div class="cell-sub">${esc(a.department || '—')}</div></td>
        <td class="mono" style="font-size:12px">${esc(d.ip || '—')}</td>
        <td>${rdBadge(!!d.online)}</td>
        <td class="mono" style="font-size:12px">${esc(ver)}</td>
        <td style="text-align:right;white-space:nowrap">
          ${d.online ? `${canFiles ? `<button class="btn btn-sm" data-rd="files">${ico('box', 13)} 文件</button> ` : ''}<button class="btn btn-sm btn-primary" data-rd="start" ${canControl ? '' : 'disabled title="没有远程控制权限"'}>${ico('remote', 13)} 远程协助</button>` : '<span class="cell-sub">离线</span>'}
        </td>
      </tr>`;
    }).join('');
    $$('#rdRows tr[data-rid]').forEach((tr) => {
      const fbtn = tr.querySelector('[data-rd="files"]');
      if (fbtn) fbtn.addEventListener('click', () => {
        const d = RD.devices.find((x) => x.id === tr.dataset.rid);
        if (d) fmOpen(d);
      });
      const btn = tr.querySelector('[data-rd="start"]');
      if (!btn || btn.disabled) return;
      btn.addEventListener('click', () => {
        const d = RD.devices.find((x) => x.id === tr.dataset.rid);
        if (d) rdStart(d);
      });
    });
  };

  $('#rdQ').addEventListener('input', (e) => { RD.q = e.target.value; paint(); });
  $('#rdOnline').addEventListener('change', (e) => { RD.onlyOnline = e.target.checked; paint(); });
  $('#rdRefresh').addEventListener('click', load);
  await load();
}

/* ---------------------------- 发起 / 加入 ---------------------------- */
async function rdStart(dev) {
  try {
    toast('正在请求「' + dev.hostname + '」…');
    const r = await api('/api/remote/start', {
      method: 'POST',
      body: JSON.stringify({ deviceId: dev.id, control: true }),
    });
    rdOpen(r, dev.hostname);
  } catch (e) {
    toast(e.message || '发起失败');
  }
}

function rdOpen(sess, hostname) {
  console.log('[RD] rdOpen start, sid=' + (sess && sess.sid));
  rdClose(true);
  RD.sid = sess.sid;
  RD.session = sess;
  RD.control = !!sess.control && canPerm('remote.control');
  RD.queue = [];
  RD.keysDown = {};
  RD.fpsCount = 0;
  RD.fpsAt = Date.now();

  const el = document.createElement('div');
  el.className = 'rd-overlay';
  el.id = 'rdOverlay';
  el.innerHTML = `
    <div class="rd-head">
      <div class="rd-title">
        <span class="rd-dot" id="rdDot"></span>
        <b>${esc(hostname || sess.hostname || '远程电脑')}</b>
        <small id="rdSid">${esc(sess.sid)}</small>
      </div>
      <div class="rd-status" id="rdStat">正在等待对方电脑响应…</div>
      <span class="rd-dur" id="rdDur"></span>
      <div class="rd-actions">
        <button class="btn btn-sm ${RD.control ? 'btn-primary' : ''}" id="rdCtrl" ${canPerm('remote.control') ? '' : 'disabled'}>
          ${RD.control ? '控制：开' : '控制：关'}
        </button>
        <select class="fsel rd-qsel" id="rdQSel" ${canPerm('settings.edit') ? '' : 'disabled title="需要设置权限"'} title="画质（对新发起的会话生效）">
          <option value="30,15">流畅</option><option value="50,12" selected>均衡</option><option value="75,8">高清</option>
        </select>
        <button class="btn btn-sm" id="rdFull">全屏</button>
        <button class="btn btn-sm" id="rdShot">截屏保存</button>
        <button class="btn btn-sm btn-danger" id="rdEnd">结束协助</button>
      </div>
    </div>
    <div class="rd-stage" id="rdStage">
      <img id="rdImg" alt="远程桌面" draggable="false">
      <div class="rd-wait" id="rdWait"><div class="spin"></div><p>正在等待对方电脑响应…</p><small>对方需开机并保持采集端运行，通常 5 秒内出画面</small></div>
      </div>
    <div class="rd-textbar" id="rdTextBar">
      <input id="rdTextInput" placeholder="${RD.control ? '输入文字，回车发送到对方电脑…' : '开启控制后可发送文字'}" ${RD.control ? '' : 'disabled'}>
      <button id="rdTextSend" ${RD.control ? '' : 'disabled'}>发送</button>
    </div>
    <div class="rd-foot">
      <span id="rdFootHint">鼠标/键盘操作会实时发送到对方电脑${RD.control ? '' : '（当前仅查看）'}</span>
      <span class="rd-tip">按 <kbd>Esc</kbd> 退出控制 · <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Del</kbd> 等系统组合键不支持</span>
      <span class="rd-fps" id="rdFps"></span>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('rd-lock');

  RD.lastFrameAt = Date.now();
  const rdQSel = $('#rdQSel');
  if (rdQSel) rdQSel.addEventListener('change', async () => {
    const v = (rdQSel.value || '50,12').split(',');
    try {
      await api('/api/settings/remote', { method: 'POST', body: JSON.stringify({ quality: Number(v[0]), fps: Number(v[1]) }) });
      toast('画质已调整：对新发起的会话生效');
    } catch (e) { toast('调整失败：需要设置权限'); }
  });

  $('#rdImg').addEventListener('load', () => {
    RD.fpsCount++;
    RD.lastFrameAt = Date.now();
    const wait = $('#rdWait');
    if (wait) wait.remove();
    const stat = $('#rdStat');
    if (stat) stat.textContent = '实时画面';
    const dot = $('#rdDot');
    if (dot) dot.style.background = '#3ddc84';
  });
  RD.dur0 = Date.now();
  setInterval(() => {
    const dur = $('#rdDur');
    if (!dur) return;
    if (RD.stopLoop) { dur.textContent = '已结束'; return; }
    const sec = Math.floor((Date.now() - RD.dur0) / 1000);
    dur.textContent = '协助中 ' + Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
    const stat = $('#rdStat');
    if (stat && RD.sid) {
      const stale = Date.now() - (RD.lastFrameAt || 0) > 20000;
      const waiting = document.getElementById('rdWait');
      stat.textContent = stale ? '画面中断，等待对方恢复…' : '实时画面';
    }
  }, 1000);
  $('#rdShot').addEventListener('click', async () => {
    if (!RD.blobUrl) { toast('还没有画面可截取'); return; }
    try {
      const b = await (await fetch(RD.blobUrl)).blob();
      const host = ((RD.session && (RD.session.hostname || RD.session.deviceId)) || 'remote').replace(/[\\/:*?"<>|]/g, '_');
      const t = new Date();
      const pad2 = (n) => String(n).padStart(2, '0');
      const name = '远程截屏_' + host + '_' + t.getFullYear() + pad2(t.getMonth() + 1) + pad2(t.getDate())
        + '-' + pad2(t.getHours()) + pad2(t.getMinutes()) + pad2(t.getSeconds()) + '.jpg';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('已保存当前远程画面');
    } catch (_) { toast('截屏失败'); }
  });

  $('#rdEnd').addEventListener('click', () => rdClose());
  $('#rdFull').addEventListener('click', () => {
    const stage = $('#rdStage');
    if (!document.fullscreenElement) stage.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.();
  });
  const rdApplyControlUI = () => {
    const btn = $('#rdCtrl'); if (!btn) return;
    btn.textContent = RD.control ? '控制：开' : '控制：关';
    btn.classList.toggle('btn-primary', RD.control);
    $('#rdFootHint') && ($('#rdFootHint').textContent = RD.control ? '鼠标/键盘操作会实时发送到对方电脑' : '当前仅查看');
    const tbar = $('#rdTextBar'), tin = $('#rdTextInput'), tsnd = $('#rdTextSend');
    if (tbar) { tbar.style.opacity = RD.control ? '1' : '0.45'; }
    if (tin) tin.disabled = !RD.control;
    if (tsnd) tsnd.disabled = !RD.control;
    if (RD.control) { const st = $('#rdStage'); if (st) st.focus(); }
    else rdReleaseKeys();
  };
  const rdSetControl = async (want) => {
    if (!canPerm('remote.control') || !RD.sid) return;
    const btn = $('#rdCtrl'); if (btn) btn.disabled = true;
    try {
      const r = await api('/api/remote/' + encodeURIComponent(RD.sid) + '/control', {
        method: 'POST', body: JSON.stringify({ control: !!want }),
      });
      RD.control = !!r.control;
      rdApplyControlUI();
      toast(RD.control ? '已开启控制（可操作对方鼠标键盘）' : '已关闭控制（仅查看）');
    } catch (e) {
      toast('切换控制失败：' + (e.message || '会话已结束')); rdReleaseKeys();
    } finally { if (btn) btn.disabled = false; }
  };
  $('#rdCtrl').addEventListener('click', () => { rdSetControl(!RD.control); });
  const rdTextSend = () => {
    const i = $('#rdTextInput');
    const t = (i && i.value) || '';
    if (!t) return;
    rdPush({ t: 'txt', s: t });
    i.value = '';
    $('#rdStage').focus();
  };
  $('#rdTextSend').addEventListener('click', rdTextSend);
  $('#rdTextInput').addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); rdTextSend(); }
  });
  /* Ctrl+V：把本机剪贴板文字直接输入到对方 */
  RD._paste = (e) => {
    if (!RD.control) return;
    if (!(e.ctrlKey && (e.key === 'v' || e.key === 'V'))) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    e.preventDefault();
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then((t) => { if (t) rdPush({ t: 'txt', s: t }); }).catch(() => { toast('无法读取剪贴板（浏览器权限）'); });
    } else { toast('浏览器不支持读取剪贴板'); }
  };
  window.addEventListener('keydown', RD._paste);

  const img = $('#rdImg');
  const stage = $('#rdStage');
  stage.tabIndex = 0;
  stage.addEventListener('mousemove', (e) => {
    if (!RD.control) return;
    const now = Date.now();
    if (now - RD.lastMove < 50) return;
    RD.lastMove = now;
    const p = rdMap(e);
    if (p) rdPush({ t: 'm', x: p.x, y: p.y });
  });
  stage.addEventListener('mousedown', (e) => {
    if (!RD.control) return;
    e.preventDefault();
    stage.focus();
    const p = rdMap(e);
    if (!p) return;
    rdPush({ t: 'c', x: p.x, y: p.y, b: e.button === 2 ? 'r' : e.button === 1 ? 'm' : 'l', down: 1 });
  });
  stage.addEventListener('mouseup', (e) => {
    if (!RD.control) return;
    const p = rdMap(e);
    if (!p) return;
    rdPush({ t: 'c', x: p.x, y: p.y, b: e.button === 2 ? 'r' : e.button === 1 ? 'm' : 'l', down: 0 });
  });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => {
    if (!RD.control) return;
    e.preventDefault();
    rdPush({ t: 'w', d: e.deltaY > 0 ? -120 : 120 });
  }, { passive: false });

  const keyHandler = (down) => (e) => {
    if (!RD.control) return;
    if (e.key === 'Escape') { if (down && RD.control) rdSetControl(false); return; }
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.keyCode === 116 || e.keyCode === 123) return; // F5 / F12 留给浏览器
    e.preventDefault();
    /* 记录"按下中"的键：失焦时 keyup 收不到，必须主动补发抬起，
       否则 Alt 卡在远端，之后所有双击都会变成"属性" */
    if (down) RD.keysDown[e.keyCode] = true; else delete RD.keysDown[e.keyCode];
    rdPush({ t: 'k', vk: e.keyCode, down: down ? 1 : 0 });
  };
  RD._kd = keyHandler(true);
  RD._ku = keyHandler(false);
  window.addEventListener('keydown', RD._kd);
  window.addEventListener('keyup', RD._ku);
  /* 失焦 / 切后台 / 关控制：补发所有按住中的键与鼠标键的抬起 */
  RD._blur = () => { if (RD.control) rdReleaseKeys(); };
  RD._vis = () => { if (document.hidden && RD.control) rdReleaseKeys(); };
  window.addEventListener('blur', RD._blur);
  document.addEventListener('visibilitychange', RD._vis);

  /* 画面刷新：长轮询 —— 服务端有新帧才立刻返回，不再每 160ms 盲目重拉同一张旧图。
     收到帧后立刻发起下一次长轮询（解码与新帧获取并行，不在关键路径上等解码），
     实际帧间隔就贴着采集端的采集间隔走，操作延迟最低。 */
  RD.seq = 0;
  RD.stopLoop = false;
  RD.blobUrl = null;
  const rdFrameLoop = async () => {
    while (RD.sid && !RD.stopLoop) {
      const sid = RD.sid;
      let res = null;
      try {
        res = await fetch('/api/remote/' + encodeURIComponent(sid) + '/frame?after=' + RD.seq + '&wait=1&t=' + Date.now(), {
          cache: 'no-store', credentials: 'same-origin',
        });
      } catch (_) {
        if (!RD.sid) break;
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      if (!RD.sid || sid !== RD.sid) break;
      if (res.status === 204) continue;               /* 暂无新画面：继续挂起等待 */
      if (!res.ok) { await new Promise((r) => setTimeout(r, 400)); continue; }
      const seq = Number(res.headers.get('X-Frame-Seq')) || (RD.seq + 1);
      let blob;
      try { blob = await res.blob(); } catch (_) { continue; }
      const burl = URL.createObjectURL(blob);
      const prev = RD.blobUrl;
      img.onload = () => { if (prev) { try { URL.revokeObjectURL(prev); } catch (_) {} } };
      img.onerror = () => {};
      img.src = burl;
      RD.blobUrl = burl;
      if (seq <= RD.seq) await new Promise((r) => setTimeout(r, 120)); /* 老服务端兜底，避免空转 */
      RD.seq = seq;
    }
  };
  rdFrameLoop();
  /* 状态：检测会话是否结束 / 卡顿 */
  RD.statusTimer = setInterval(rdPoll, 1500);
  rdPoll();
  stage.focus();
}

function rdMap(ev) {
  const img = $('#rdImg');
  if (!img) return null;
  const r = img.getBoundingClientRect();
  const nw = img.naturalWidth, nh = img.naturalHeight;
  if (!nw || !nh || !r.width) return null;
  const scale = Math.min(r.width / nw, r.height / nh);
  const dw = nw * scale, dh = nh * scale;
  const ox = r.left + (r.width - dw) / 2;
  const oy = r.top + (r.height - dh) / 2;
  const x = (ev.clientX - ox) / dw;
  const y = (ev.clientY - oy) / dh;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
}

/* 释放所有"按下中"的键和鼠标键（不带坐标，不会移动远端光标）。
   网页失焦 / 切后台时浏览器收不到 keyup，若不补发，
   Alt 等修饰键会永远卡在远端——卡住 Alt 后双击任何图标都会弹出"属性"。 */
function rdReleaseKeys() {
  if (!RD.sid) return;
  const evs = [];
  Object.keys(RD.keysDown || {}).forEach((vk) => evs.push({ t: 'k', vk: Number(vk), down: 0 }));
  RD.keysDown = {};
  evs.push({ t: 'c', b: 'l', down: 0 }, { t: 'c', b: 'r', down: 0 }, { t: 'c', b: 'm', down: 0 });
  RD.queue.push(...evs);
  rdFlush();
}

async function rdPoll() {
  if (!RD.sid) return;
  try {
    const r = await api('/api/remote/' + encodeURIComponent(RD.sid));
    const stat = $('#rdStat');
    const dot = $('#rdDot');
    if (stat) {
      const map = { pending: '等待对方响应…', active: '已连接', paused: '连接中断，等待恢复…', ended: '已结束' };
      const fps = RD.fpsAt ? Math.round(RD.fpsCount * 1000 / Math.max(1000, Date.now() - RD.fpsAt)) : 0;
      stat.textContent = (map[r.status] || r.status) + (r.status === 'active' ? ` · ${r.w}×${r.h}` : '');
      if (dot) dot.className = 'rd-dot ' + r.status;
      const f = $('#rdFps');
      if (f) f.textContent = r.status === 'active' ? (fps + ' fps') : '';
      if (r.status === 'ended') { toast('远程协助已结束'); rdClose(true); return; }
    }
  } catch (e) {
    const stat = $('#rdStat');
    if (stat) stat.textContent = '连接已断开';
  }
  if (RD.fpsAt && Date.now() - RD.fpsAt > 5000) { RD.fpsCount = 0; RD.fpsAt = Date.now(); }
}

function rdPush(ev) {
  if (!RD.sid) return;
  RD.queue.push(ev);
  if (RD.queue.length > 300) RD.queue.splice(0, RD.queue.length - 300);
  rdFlush();
}

async function rdFlush() {
  if (RD.sending || !RD.queue.length || !RD.sid) return;
  RD.sending = true;
  const batch = RD.queue.splice(0, RD.queue.length);
  try {
    await api('/api/remote/' + encodeURIComponent(RD.sid) + '/input', {
      method: 'POST',
      body: JSON.stringify({ events: batch }),
    });
  } catch (_) { /* 会话结束时忽略 */ }
  RD.sending = false;
  if (RD.queue.length) setTimeout(rdFlush, 40);
}

async function rdClose(silent) {
  const sid = RD.sid;
  rdReleaseKeys();
  RD.sid = null;
  RD.stopLoop = true;
  if (RD.blobUrl) { try { URL.revokeObjectURL(RD.blobUrl); } catch (_) {} RD.blobUrl = null; }
  if (RD._blur) { window.removeEventListener('blur', RD._blur); RD._blur = null; }
  if (RD._vis) { document.removeEventListener('visibilitychange', RD._vis); RD._vis = null; }
  if (RD.timer) { clearInterval(RD.timer); RD.timer = null; }
  if (RD.statusTimer) { clearInterval(RD.statusTimer); RD.statusTimer = null; }
  if (RD._kd) { window.removeEventListener('keydown', RD._kd); RD._kd = null; }
  if (RD._ku) { window.removeEventListener('keyup', RD._ku); RD._ku = null; }
  if (RD._paste) { window.removeEventListener('keydown', RD._paste); RD._paste = null; }
  const el = $('#rdOverlay');
  if (el) el.remove();
  document.body.classList.remove('rd-lock');
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  if (sid) {
    try {
      await api('/api/remote/' + encodeURIComponent(sid) + '/end', { method: 'POST', body: '{}' });
    } catch (_) {}
  }
  if (!silent && sid) toast('已结束远程协助');
}

/* ==================================================================
 *  远程文件管理：浏览被管电脑的磁盘 / 目录，下载文件
 *  仅拥有 remote.files 权限的账号可用
 * ================================================================== */
let FM = { devId: null, host: '', path: '', abort: false, clip: null, seq: 0 };

function fmSize(n) {
  n = Number(n) || 0;
  if (n >= 1099511627776) return (n / 1099511627776).toFixed(1) + ' TB';
  if (n >= 1073741824) return (n / 1073741824).toFixed(1) + ' GB';
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
  return n + ' B';
}

function fmJoin(base, name) {
  if (!base) return name;
  return base.endsWith('\\') ? base + name : base + '\\' + name;
}

function fmParent(p) {
  if (!p) return null;
  const t = p.replace(/\\+$/, '');
  const i = t.lastIndexOf('\\');
  if (i < 0) return '';
  return i <= 2 ? t.slice(0, i + 1) : t.slice(0, i);
}

function fmOpen(dev) {
  fmClose(true);
  FM = { devId: dev.id, host: dev.hostname || '', path: '', abort: false, clip: null, seq: 0 };
  const el = document.createElement('div');
  el.className = 'rd-overlay';
  el.id = 'fmOverlay';
  el.innerHTML = `
    <div class="rd-head">
      <div class="rd-title">
        ${ico('folder', 16)}
        <b>远程文件 · ${esc(FM.host)}</b>
        <small>${esc(dev.ip || '')}</small>
      </div>
      <div class="rd-status" id="fmStat">正在连接…</div>
      <div class="rd-actions">
        <button class="btn btn-sm" id="fmUp" disabled>${ico('back', 13)} 上一级</button>
        <button class="btn btn-sm" id="fmPaste" style="display:none">${ico('file2', 13)} 粘贴到此处</button>
        <button class="btn btn-sm" id="fmRe">${ico('refresh', 13)} 刷新</button>
        <button class="btn btn-sm btn-danger" id="fmCloseBtn">关闭</button>
      </div>
    </div>
    <div class="fm-crumb" id="fmCrumb"></div>
    <div class="fm-clip" id="fmClip"></div>
    <div class="fm-body" id="fmBody">
      <div class="fm-loading"><div class="spin"></div><p>正在读取…</p><small>对方电脑需在线，通常 2-5 秒</small></div>
    </div>
    <div class="rd-foot">
      <span>文件夹点击进入 · 文件可下载到本机 · 复制后在目标文件夹点「粘贴到此处」 · 删除不可恢复</span>
      <span class="rd-tip">所有下载 / 复制 / 删除操作都写入操作日志</span>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add('rd-lock');
  $('#fmCloseBtn').addEventListener('click', () => fmClose());
  $('#fmUp').addEventListener('click', () => { const p = fmParent(FM.path); if (p !== null) fmLoad(p); });
  $('#fmRe').addEventListener('click', () => fmLoad(FM.path));
  $('#fmPaste').addEventListener('click', () => fmPaste());
  fmLoad('');
}

function fmClose(silent) {
  FM.abort = true;
  const el = $('#fmOverlay');
  if (el) el.remove();
  document.body.classList.remove('rd-lock');
}

async function fmLoad(p) {
  FM.path = p;
  const mySeq = ++FM.seq;
  const body = $('#fmBody');
  const stat = $('#fmStat');
  const crumb = $('#fmCrumb');
  const up = $('#fmUp');
  if (!body) return;
  body.innerHTML = '<div class="fm-loading"><div class="spin"></div><p>正在读取…</p></div>';
  if (stat) stat.textContent = '正在读取 ' + (p || '磁盘列表') + ' …';
  if (crumb) crumb.textContent = FM.host + (p ? ' › ' + p : ' › 此电脑');
  if (up) up.disabled = !p;
  try {
    const r = await api('/api/remote-files/' + encodeURIComponent(FM.devId) + '?path=' + encodeURIComponent(p));
    if (FM.abort || mySeq !== FM.seq || !$('#fmBody')) return;
    const items = r.items || [];
    items.sort((a, b) => (b.d - a.d) || String(a.n).localeCompare(String(b.n), 'zh-CN'));
    if (stat) stat.textContent = items.length + ' 项';
    if (!items.length) {
      body.innerHTML = '<div class="empty" style="margin:70px auto"><h4>空文件夹</h4><p>这里没有文件</p></div>';
      return;
    }
    body.innerHTML = items.map((it, idx) => {
      if (it.drv) {
        const pct = it.s ? Math.round((it.s - it.free) * 100 / it.s) : 0;
        return `<div class="fm-row fm-drive" data-i="${idx}">
          <div class="fm-ic">${ico('box', 18)}</div>
          <div class="fm-main">
            <div class="fm-name">${esc(it.n)}${it.lbl ? ' ' + esc('(' + it.lbl + ')') : ''}</div>
            <div class="fm-sub">总容量 ${fmSize(it.s)} · 剩余 ${fmSize(it.free)} · 已用 ${pct}%</div>
          </div>
          <div class="fm-bar"><i style="width:${Math.min(100, pct)}%"></i></div>
        </div>`;
      }
      return `<div class="fm-row ${it.d ? 'is-dir' : 'is-file'}" data-i="${idx}">
        <div class="fm-ic">${it.d ? ico('folder', 16) : ico('file2', 16)}</div>
        <div class="fm-main">
          <div class="fm-name">${esc(it.n)}</div>
          <div class="fm-sub">${it.d ? '文件夹' : (fmSize(it.s) + (it.m ? ' · ' + esc(it.m) : ''))}</div>
        </div>
        <div class="fm-acts">
          ${it.d ? '' : `<button class="btn btn-sm" data-dl="${idx}">${ico('download', 13)} 下载</button>`}
          <button class="btn btn-sm" data-cp="${idx}" title="复制后在目标文件夹点「粘贴到此处」">${ico('file2', 13)} 复制</button>
          <button class="btn btn-sm btn-danger" data-rm="${idx}" title="从对方电脑永久删除">删除</button>
        </div>
      </div>`;
    }).join('');

    $$('#fmBody .fm-row').forEach((row) => {
      const it = items[Number(row.dataset.i)];
      if (!it) return;
      row.addEventListener('click', (e) => {
        if (e.target.closest('.fm-acts')) return;
        // 驱动器返回的是 "C:\"，个别环境下可能只有 "C:"，统一补上根路径再进入
        if (it.drv) fmLoad(/^[A-Za-z]:$/.test(it.n) ? it.n + '\\' : it.n);
        else if (it.d) fmLoad(fmJoin(FM.path, it.n));
      });
    });
    $$('#fmBody [data-dl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const it = items[Number(btn.dataset.dl)];
        if (it) fmDownload(fmJoin(FM.path, it.n), it.n, btn);
      });
    });
    $$('#fmBody [data-cp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const it = items[Number(btn.dataset.cp)];
        if (!it) return;
        FM.clip = { path: fmJoin(FM.path, it.n), name: it.n, isDir: !!it.d };
        fmClipBar();
        toast('已复制「' + it.n + '」，进入目标文件夹后点「粘贴到此处」');
      });
    });
    $$('#fmBody [data-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const it = items[Number(btn.dataset.rm)];
        if (it) fmDelete(it);
      });
    });
    fmClipBar();
  } catch (e) {
    if (FM.abort || mySeq !== FM.seq || !$('#fmBody')) return;
    body.innerHTML = `<div class="empty" style="margin:70px auto"><h4>读取失败</h4><p>${esc(e.message || '未知错误')}</p></div>`;
    if (stat) stat.textContent = '读取失败';
  }
}

async function fmDownload(full, name, btn) {
  const old = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = '下载中…';
  try {
    const resp = await fetch('/api/remote-files/' + encodeURIComponent(FM.devId) + '/download?path=' + encodeURIComponent(full), { credentials: 'same-origin' });
    if (!resp.ok) {
      let msg = 'HTTP ' + resp.status;
      try { const j = await resp.json(); if (j && j.error) msg = j.error; } catch (_) {}
      throw new Error(msg);
    }
    const blob = await resp.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast('已开始保存：' + name);
  } catch (e) {
    toast(e.message || '下载失败');
  }
  btn.disabled = false;
  btn.innerHTML = old;
}

/* 剪贴板提示条：显示待粘贴的文件，并控制「粘贴到此处」按钮 */
function fmClipBar() {
  const bar = $('#fmClip');
  const paste = $('#fmPaste');
  if (!bar || !paste) return;
  const can = FM.clip && FM.path;
  paste.style.display = can ? '' : 'none';
  if (!FM.clip) { bar.style.display = 'none'; bar.innerHTML = ''; return; }
  bar.style.display = '';
  bar.innerHTML = `${ico('file2', 13)} 已复制 <b>${esc(FM.clip.name)}</b>
    <span>${esc(FM.clip.path)}</span>
    <button class="btn btn-sm" id="fmClipCancel">取消复制</button>`;
  const cc = $('#fmClipCancel');
  if (cc) cc.addEventListener('click', () => { FM.clip = null; fmClipBar(); });
}

/* 粘贴：把剪贴板里的远程文件复制到当前目录 */
async function fmPaste() {
  if (!FM.clip || !FM.path) return;
  const btn = $('#fmPaste');
  const old = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.textContent = '复制中…'; }
  try {
    await api('/api/remote-files/' + encodeURIComponent(FM.devId) + '/copy', {
      method: 'POST',
      body: JSON.stringify({ path: FM.clip.path, target: FM.path }),
    });
    toast('已复制到 ' + FM.path);
    FM.clip = null;
    fmLoad(FM.path);
  } catch (e) {
    toast(e.message || '复制失败');
    if (btn) { btn.disabled = false; btn.innerHTML = old; }
  }
}

/* 删除：二次确认后执行 */
async function fmDelete(it) {
  const full = fmJoin(FM.path, it.n);
  const tip = it.d
    ? `确定要删除对方电脑上的文件夹「${it.n}」及其中的全部内容吗？\n\n此操作不可恢复。`
    : `确定要删除对方电脑上的文件「${it.n}」吗？\n\n此操作不可恢复。`;
  if (!confirm(tip)) return;
  try {
    const r = await api('/api/remote-files/' + encodeURIComponent(FM.devId) + '/delete', {
      method: 'POST',
      body: JSON.stringify({ path: full }),
    });
    toast(r.message || '已删除');
    fmLoad(FM.path);
  } catch (e) {
    toast(e.message || '删除失败');
  }
}
