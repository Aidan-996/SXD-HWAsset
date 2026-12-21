/* ==================================================================
 *  NTP 时钟服务 —— 内网统一授时状态（服务器状态/在线客户端/访问历史）
 *  权限：settings.edit（仅管理员可见）
 * ================================================================== */
let ntpTimer = null;

function renderNtpView() {
  if (!canPerm('settings.edit')) { renderNoPerm('NTP 时钟服务'); return; }
  setTitle('NTP 时钟服务', '内网设备统一授时：服务器状态 · 在线客户端 · 访问历史');
  $('#view').innerHTML = `
    <div class="toolbar">
      <div class="toolbar-count" id="ntpCount">加载中…</div>
      <div class="spacer"></div>
      <button class="btn btn-sm" id="ntpNow">${ico('refresh', 14)} 立即刷新</button>
    </div>
    <div class="card" style="padding:14px;margin-bottom:14px">
      <b>服务器状态 <span style="font-weight:400;color:var(--muted);font-size:12px">192.168.2.7 · UDP 123 · 上游 ntp.aliyun.com</span></b>
      <div id="ntpTrack" style="margin-top:10px;color:var(--muted);font-size:13px;display:flex;flex-wrap:wrap;gap:10px 26px">加载中…</div>
    </div>
    <div class="card" style="margin-bottom:14px">
      <div style="padding:12px 14px 0"><b>当前在线客户端</b><span style="color:var(--muted);font-size:12px;margin-left:8px">向本机发送过校时请求的内网设备（10 分钟内有请求视为活跃）</span></div>
      <div class="table-scroll" id="ntpLiveBox" style="margin-top:8px">加载中…</div>
    </div>
    <div class="card" style="margin-bottom:14px">
      <div style="padding:12px 14px 0"><b>访问历史</b><span style="color:var(--muted);font-size:12px;margin-left:8px">每分钟快照一次，记录接入过本机 NTP 的设备</span></div>
      <div class="table-scroll" id="ntpHistBox" style="margin-top:8px">加载中…</div>
    </div>
    <div class="card" style="padding:14px">
      <b>接入指引</b>
      <div style="margin-top:8px;font-size:13px;line-height:2;color:var(--muted)">
        <b style="color:var(--text)">Windows</b>（管理员 PowerShell）：<code>w32tm /config /syncfromflags:manual /manualpeerlist:"192.168.2.7,0x8" /update</code>，然后 <code>w32tm /resync /force</code><br>
        <b style="color:var(--text)">Linux</b>：在 /etc/chrony.conf 增加 <code>server 192.168.2.7 iburst</code> 后重启 chronyd<br>
        批量部署可在「软件分发」推送配置脚本，或采集端下发远程命令执行
      </div>
    </div>`;

  const load = async () => {
    if (state.route.name !== 'ntp') { clearInterval(ntpTimer); ntpTimer = null; return; }
    let d;
    try { d = await api('/api/rmm/ntp'); } catch (e) { const b = $('#ntpTrack'); if (b) b.textContent = '加载失败：' + e.message; return; }
    const liveBox = $('#ntpLiveBox'); if (!liveBox) return;
    const t = d.tracking || {};
    $('#ntpTrack').innerHTML = [
      ['Stratum 层级', t['Stratum'] || '—'],
      ['系统时钟偏差', t['System time'] || '—'],
      ['上次校准 (UTC)', t['Ref time'] || '—'],
      ['参考源', t['Reference ID'] || '—'],
      ['数据更新', d.updatedAt ? new Date(d.updatedAt).toLocaleTimeString('zh-CN') : '—'],
    ].map((x) => `<span><b style="color:var(--text)">${esc(x[0])}</b>&nbsp;${esc(String(x[1]))}</span>`).join('');
    const cl = d.clients || [];
    $('#ntpCount').textContent = '在线客户端 ' + cl.length + ' 台';
    liveBox.innerHTML = !cl.length
      ? '<div class="empty" style="padding:16px"><h4>暂无客户端</h4><p>还没有内网设备向本机校时；可按下方接入指引配置</p></div>'
      : `<div class="table-scroll"><table class="user-table">
          <thead><tr><th>IP 地址</th><th>校时请求(包)</th><th>最后请求</th><th>状态</th></tr></thead>
          <tbody>${cl.map((c) => {
            const sec = parseInt(c.last, 10);
            const on = Number.isFinite(sec) ? sec <= 600 : false;
            return `<tr><td><b>${esc(c.ip)}</b></td><td>${c.ntp}</td><td>${Number.isFinite(sec) ? sec + ' 秒前' : esc(c.last)}</td>
              <td>${on ? '<span class="badge on">活跃</span>' : '<span class="badge off">空闲</span>'}</td></tr>`;
          }).join('')}</tbody></table></div>`;
    const hi = d.history || [];
    $('#ntpHistBox').innerHTML = !hi.length
      ? '<div class="empty" style="padding:16px"><h4>暂无历史</h4><p>快照任务每分钟记录一次</p></div>'
      : `<div class="table-scroll"><table class="user-table">
          <thead><tr><th>IP 地址</th><th>首次可见</th><th>最后可见</th><th>快照次数</th></tr></thead>
          <tbody>${hi.map((h) => `<tr><td><b>${esc(h.ip)}</b></td><td>${esc(h.first)}</td><td>${esc(h.last)}</td><td>${h.snaps}</td></tr>`).join('')}</tbody></table></div>`;
  };
  load();
  if (!ntpTimer) ntpTimer = setInterval(load, 30000);
  $('#ntpNow').addEventListener('click', load);
}
