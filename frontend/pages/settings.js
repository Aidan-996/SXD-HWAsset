/* ------------------------- 设置 ------------------------- */
/* 没有「系统设置」权限的账号：从侧栏底部用户卡片进入个人账号弹层（改密码 / 签名档） */
function openMyAccountModal() {
  const u = state.user || {};
  openSheet({
    title: '我的账号',
    sub: '个人资料与登录安全',
    maxWidth: '460px',
    body: `
      <div style="padding-top:2px">
        ${infoRow('姓名', esc(u.name || '—'))}
        ${infoRow('账号', `<span class="mono">${esc(u.username || '—')}</span>`)}
        ${infoRow('角色', esc(u.roleName || '—'))}
        ${infoRow('部门', esc(u.department || '—'))}
        ${infoRow('我的权限', `<b>${(u.perms || []).length}</b> 项`)}
      </div>
      <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
        <button class="btn btn-primary" id="myPwd2">修改密码</button>
        <button class="btn" id="mySign2">设置签名档</button>
      </div>`,
    onMount(wrap) {
      const p = wrap.querySelector('#myPwd2');
      if (p) p.addEventListener('click', () => { closeSheet(); openChangePwdModal(); });
      const s = wrap.querySelector('#mySign2');
      if (s) s.addEventListener('click', () => { closeSheet(); openMySignatureModal(); });
    },
  });
}

/* ---- 分类 / 状态 / 部门自定义选项 ---- */
function optGroupHtml(kind, label, builtin, custom) {
  return `<div class="opt-group">
    <div class="opt-label">${esc(label)}</div>
    <div class="opt-tags">
      ${builtin.map((v) => `<span class="opt-tag fixed">${esc(v)}</span>`).join('')}
      ${(custom || []).map((v) => `<span class="opt-tag">${esc(v)}<i data-opt-del="${kind}" data-opt-val="${esc(v)}" title="删除">✕</i></span>`).join('')}
      ${(!(custom || []).length) ? '<span class="muted" style="font-size:12px">暂无自定义项</span>' : ''}
    </div>
    <div class="opt-add">
      <input data-opt-input="${kind}" placeholder="新增${esc(label)}，最多 20 字" maxlength="20">
      <button class="btn btn-sm" data-opt-add="${kind}">添加</button>
    </div>
  </div>`;
}
/* 部门卡片里的可删除项 = 管理员自定义 + 设备资料里聚合出来的部门 */
function optDepartments(O) {
  const custom = (O.custom || {}).departments || [];
  return Array.from(new Set((O.departments || []).concat(custom)));
}
/* 位置卡片：管理员自定义 + 设备资料里聚合出来的位置 */
function optLocations(O) {
  const custom = (O.custom || {}).locations || [];
  return Array.from(new Set((O.locations || []).concat(custom)));
}
async function optManage(kind, action, value) {
  const inp = document.querySelector(`[data-opt-input="${kind}"]`);
  const v = value !== undefined ? value : (inp && inp.value.trim());
  if (!v) { toast('请先输入内容'); return; }
  try {
    const r = await api('/api/options', { method: 'POST', body: JSON.stringify({ kind, value: v, action }) });
    state.settings.options = r.options;
    toast(action === 'remove' ? '已删除「' + v + '」' : '已添加「' + v + '」');
    renderSettings();
  } catch (e) { toast(e.message); }
}

function renderSettings() {
  const sub = (state.route && state.route.sub) || null;
  const subTitles = {
    account:  ['账号与安全',  '当前登录身份 / 系统信息 / 手机端与安全建议'],
    general:  ['基础资料',    '系统名称、分类 / 状态 / 部门 / 使用位置'],
    agent:    ['采集端部署',  '安装采集端 / 采集密钥'],
    alerts:   ['告警与通知',  '硬件温度告警 / 邮件推送'],
    storage:  ['存储与备份',  '存储位置 / 数据备份与恢复'],
  };
  const [t, subT] = subTitles[sub] || ['设置', '账号、系统参数与采集端部署'];
  setTitle(t, subT);
  const showSection = (key) => {
    const map = {
      account:  ['account', 'sysinfo', 'mobile', 'security'],
      general:  ['general'],
      agent:    ['agent', 'token'],
      alerts:   ['alerts', 'smtp'],
      storage:  ['storage', 'backup', 'audit'],
    };
    return (map[sub] || map.account).includes(key);
  };
  const s = state.settings || {};
  const u = state.user || {};
  const O = s.options || { custom: {} };
  const origin = location.origin;
  const agentBase = (s.agentServer || origin).replace(/\/+$/, '');
  const cmd = `install.bat ${agentBase} ${s.agentToken || 'TOKEN'}`;

  $('#view').innerHTML = `
    <div class="grid-2 settings-grid" data-sub="${esc(sub || 'account')}">
      <div>
        ${showSection('account') ? `
        <div class="card setting-block">
          <div class="card-head"><h3>我的账号</h3><span class="sub">当前登录身份</span></div>
          <div class="card-body" style="padding-top:6px;padding-bottom:8px">
            ${infoRow('姓名', esc(u.name || '—'))}
            ${infoRow('账号', `<span class="mono">${esc(u.username || '—')}</span>`)}
            ${infoRow('角色', esc(u.roleName || '—'))}
            ${infoRow('部门', esc(u.department || '—'))}
            ${infoRow('我的签名档', u.hasSignature
              ? `<img src="${esc(u.signatureUrl)}?t=${Date.now()}" style="height:30px;vertical-align:middle"> <span style="font-size:12px;color:var(--muted-2)">已保存</span>`
              : '<span style="color:var(--muted-2)">未设置，签署单据时需手写</span>')}
            <div class="setting-row">
              <div class="k">账号操作<small>修改密码 / 签名档</small></div>
              <div class="v" style="display:flex;gap:6px;flex-wrap:wrap">
                <button class="btn btn-sm" id="changePwdBtn">修改密码</button>
                <button class="btn btn-sm" id="mySignBtn">设置签名档</button>
              </div>
            </div>
          </div>
        </div>` : ''}

        ${showSection('general') && canPerm('settings.edit') ? `
        <div class="card setting-block">
          <div class="card-head"><h3>系统信息与资料卡</h3><span class="sub">需「系统设置」权限</span></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field full"><label>系统名称</label><input id="set-title" value="${esc(s.title || '')}" maxlength="60"></div>
              <div class="field"><label>单位名称（打印抬头）</label><input id="set-org" value="${esc(s.org || '')}" maxlength="60"></div>
              <div class="field"><label>报修 / 资产电话</label><input id="set-phone" value="${esc(s.phone || '')}" maxlength="40" placeholder="如 0512-88888888"></div>
              <div class="field full"><label>资料卡底部说明</label><input id="set-cardNote" value="${esc(s.cardNote || '')}" maxlength="120" placeholder="如 本设备为公司资产，损坏请联系 IT 部"></div>
            </div>
            <div style="margin-top:12px"><button class="btn btn-primary btn-sm" id="saveSettings">保存设置</button></div>
          </div>
        </div>

        <div class="card setting-block">
          <div class="card-head"><h3>分类 / 状态 / 部门 / 使用位置</h3><span class="sub">自定义下拉选项，保存后立即全端生效</span></div>
          <div class="card-body">
            ${optGroupHtml('type', '资产分类', ['台式机', '笔记本', '一体机', '服务器', '手动录入'], (O.custom || {}).types || [])}
            ${optGroupHtml('status', '使用状态', ['在用', '借用中', '闲置', '备用', '维修中', '已报废'], (O.custom || {}).statuses || [])}
            ${optGroupHtml('dept', '部门', [], optDepartments(O))}
            ${optGroupHtml('location', '使用位置', [], optLocations(O))}
            <p class="muted" style="font-size:12px;margin-top:4px">灰色标签为系统内置项；删除部门 / 位置不会改动已标注该值的设备资料（被使用中的值需先改设备）。位置选项会同时出现在采集端登记窗口与资产管理页的下拉菜单中。</p>
          </div>
        </div>` : ''}

        ${showSection('agent') && canPerm('settings.edit') ? `
        <div class="card setting-block">
          <div class="card-head"><h3>部署采集端</h3><span class="sub">在每台需要纳管的电脑上执行一次</span></div>
          <div class="card-body">
            <ol class="steps">
              <li>把项目中的 <b>agent</b> 文件夹拷贝到目标电脑</li>
              <li><b>右键 install.bat → 以管理员身份运行</b>（服务器地址与密钥已内置，无需填写）</li>
              <li>只按提示输入这台电脑的<b>使用部门</b>与<b>使用人姓名</b>（会先列出系统已有部门供对照）</li>
              <li>约 10 秒后回到本页，设备自动出现在列表中，部门与使用人已填好</li>
            </ol>
            <p style="font-size:12px;color:var(--muted-2);margin:12px 0 0">
              安装脚本内置服务器地址：<b>${esc(agentBase)}</b>。部门与使用人只在设备资料为空时写入，不会覆盖管理员后来手工修改的内容。
              若需连到其它服务器，可在管理员 CMD 中带参数运行：
            </p>
            <div class="code-box" style="margin-top:10px"><button class="btn btn-sm copy" data-copy="${esc(cmd)}" style="background:#1e293b;border-color:#334155;color:#cbd5e1">复制</button>${esc(cmd)}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>采集密钥</h3><span class="sub">采集端凭此上报，请勿外泄</span></div>
          <div class="card-body">
            <div class="token-box">
              <span id="tokenText">${esc(s.agentToken || '')}</span>
              <button class="btn btn-sm" data-copy="${esc(s.agentToken || '')}">复制</button>
            </div>
            <p style="font-size:12px;color:var(--muted-2);margin:12px 0 0">
              如需更换密钥，修改 config.json 中的 agentToken 后重启服务端，并重新安装各终端采集端。
            </p>
          </div>
        </div>` : ''}
      </div>

      <div>
        ${showSection('sysinfo') ? `
        <div class="card setting-block">
          <div class="card-head"><h3>系统信息</h3></div>
          <div class="card-body" style="padding-top:6px;padding-bottom:6px">
            ${infoRow('服务地址', `<span class="mono" style="font-size:12px">${esc(origin)}</span>`)}
            ${infoRow('监听端口', String(s.port || 8899))}
            ${infoRow('版本', 'v' + (s.version || '3.0.0'))}
            ${infoRow('在线判定', '5 分钟心跳，超 6 分钟未上报自动离线')}
            ${infoRow('登录方式', '多用户账号（可多端同时在线）')}
            ${infoRow('我的权限', `${esc(u.roleName || '—')} · ${(u.perms || []).length} 项${(u.grants || []).length ? '（含 ' + u.grants.length + ' 项额外授权）' : ''}`)}
          </div>
        </div>` : ''}

        ${showSection('storage') && canPerm('settings.edit') && s.storage ? `
        <div class="card setting-block">
          <div class="card-head"><h3>${ico('box', 15)} 存储位置</h3><span class="sub">可放到不同磁盘，留空用默认</span></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field full"><label>数据目录（设备 / 用户 / 单据 / 打印机）</label>
                <input id="st-data" value="${esc((s.storage.config || {}).dataDir || '')}" placeholder="${esc(s.storage.effective.data)}">
                <small style="font-size:11px;color:var(--muted-2)">当前：${esc(s.storage.effective.data)}</small>
              </div>
              <div class="field full"><label>日志目录（服务运行日志 / 报错日志）</label>
                <input id="st-logs" value="${esc((s.storage.config || {}).logsDir || '')}" placeholder="${esc(s.storage.effective.logs)}">
                <small style="font-size:11px;color:var(--muted-2)">当前：${esc(s.storage.effective.logs)}</small>
              </div>
              <div class="field full"><label>屏幕截图目录</label>
                <input id="st-screens" value="${esc((s.storage.config || {}).screensDir || '')}" placeholder="${esc(s.storage.effective.screens)}">
                <small style="font-size:11px;color:var(--muted-2)">当前：${esc(s.storage.effective.screens)}（占用最大，建议单独放大容量磁盘）</small>
              </div>
              <div class="field full"><label>行为记录目录</label>
                <input id="st-act" value="${esc((s.storage.config || {}).activityDir || '')}" placeholder="${esc(s.storage.effective.activity)}">
                <small style="font-size:11px;color:var(--muted-2)">当前：${esc(s.storage.effective.activity)}</small>
              </div>
            </div>
            <label style="display:flex;gap:6px;align-items:center;margin-top:10px;font-size:13px;color:#3f4d64">
              <input type="checkbox" id="st-migrate" checked> 把现有数据复制到新位置（原目录保留不删除，可放心切换）
            </label>
            <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;align-items:center">
              <button class="btn btn-primary btn-sm" id="stSave">${ico('check', 14)} 保存并重启生效</button>
              <button class="btn btn-sm" id="stClear">恢复默认路径</button>
            </div>
            <p style="font-size:12px;color:var(--muted-2);margin:10px 0 0">
              支持绝对路径（如 <span class="mono">D:\\HwAsset\\screens</span>）或相对程序目录的路径。
              保存后服务会在 1 分钟内自动重启生效；采集端无需任何改动。
            </p>
          </div>
        </div>

        <div class="card setting-block">
          <div class="card-head"><h3>${ico('download', 15)} 数据备份与恢复</h3><span class="sub">每天自动备份，可一键恢复</span></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field"><label>每日自动备份</label>
                <select id="bk-enabled">
                  <option value="1" ${s.backup.enabled ? 'selected' : ''}>开启</option>
                  <option value="0" ${!s.backup.enabled ? 'selected' : ''}>关闭</option>
                </select>
              </div>
              <div class="field"><label>备份时间</label><input id="bk-time" type="time" value="${esc(s.backup.time || '02:00')}"></div>
              <div class="field"><label>保留份数</label><input id="bk-keep" type="number" min="1" max="365" value="${esc(String(s.backup.keep || 14))}"></div>
              <div class="field"><label>备份目录</label><input id="bk-dir" value="${esc(s.backup.dir || '')}" placeholder="留空＝程序目录\\backup"></div>
            </div>
            <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
              <button class="btn btn-primary btn-sm" id="bkSave">${ico('check', 14)} 保存备份设置</button>
              <button class="btn btn-sm" id="bkRun">${ico('download', 14)} 立即备份一次</button>
            </div>
            <div id="bkList" style="margin-top:14px;font-size:13px;color:var(--muted-2)">正在读取备份列表…</div>
          </div>
        </div>` : ''}

        ${showSection('audit') && (canPerm('user.manage') || canPerm('log.view')) ? `
        <div class="card setting-block">
          <div class="card-head"><h3>账号与审计</h3><span class="sub">按权限显示</span></div>
          <div class="card-body" style="display:flex;gap:8px;flex-wrap:wrap">
            ${canPerm('user.manage') ? `<button class="btn btn-sm btn-primary" id="addAccountBtn">${ico('plus', 14)} 添加账号</button>
            <a class="btn btn-sm" href="#/users">${ico('users', 14)} 用户与权限</a>` : ''}
            ${canPerm('log.view') ? `<a class="btn btn-sm" href="#/logs">${ico('log', 14)} 操作日志</a>` : ''}
            ${canPerm('alert.view') ? `<a class="btn btn-sm" href="#/alerts">${ico('warn', 14)} 硬件告警</a>` : ''}
          </div>
        </div>` : ''}

        ${showSection('alerts') && s.thermal ? `
        <div class="card setting-block">
          <div class="card-head"><h3>${ico('cpu', 15)} 硬件温度告警</h3><span class="sub">CPU / 显卡 / 内存 / 硬盘 / 主板</span></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field"><label>启用温度告警</label>
                <select id="th-enabled">
                  <option value="1" ${s.thermal.enabled ? 'selected' : ''}>开启</option>
                  <option value="0" ${!s.thermal.enabled ? 'selected' : ''}>关闭</option>
                </select>
              </div>
              <div class="field"><label>超温时发邮件</label>
                <select id="th-mail">
                  <option value="1" ${s.thermal.mail !== false ? 'selected' : ''}>开启</option>
                  <option value="0" ${s.thermal.mail === false ? 'selected' : ''}>关闭</option>
                </select>
              </div>
              <div class="field"><label>CPU 阈值（℃）</label><input id="th-cpu" type="number" min="45" max="115" value="${esc(String(s.thermal.cpu))}"></div>
              <div class="field"><label>显卡阈值（℃）</label><input id="th-gpu" type="number" min="45" max="115" value="${esc(String(s.thermal.gpu))}"></div>
              <div class="field"><label>内存阈值（℃）</label><input id="th-mem" type="number" min="45" max="110" value="${esc(String(s.thermal.mem))}"></div>
              <div class="field"><label>硬盘阈值（℃）</label><input id="th-disk" type="number" min="35" max="95" value="${esc(String(s.thermal.disk))}"></div>
              <div class="field"><label>主板阈值（℃）</label><input id="th-board" type="number" min="40" max="100" value="${esc(String(s.thermal.board))}"></div>
              <div class="field"><label>重复提醒间隔（分钟）</label><input id="th-cool" type="number" min="5" max="720" value="${esc(String(s.thermal.cooldownMin))}"></div>
            </div>
            <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
              <button class="btn btn-primary btn-sm" id="thSave">${ico('check', 14)} 保存温度阈值</button>
              <a class="btn btn-sm" href="#/thermal">${ico('warn', 14)} 查看全部设备温度</a>
            </div>
            <p style="font-size:12px;color:var(--muted-2);margin:10px 0 0">
              超过阈值立即生成告警并推送邮件；同一部件在提醒间隔内只提醒一次，温度回落后自动解除、可再次触发。
              内存温度需要主板支持 DIMM 温感（服务器 / 高端主板），普通办公机通常读不到；硬盘温度来自 SMART。
            </p>
          </div>
        </div>` : ''}

        ${showSection('smtp') && s.smtp ? `
        <div class="card setting-block">
          <div class="card-head"><h3>${ico('mail', 15)} 邮件告警推送</h3><span class="sub">硬件变更 / 设备离线时发邮件提醒</span></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field"><label>启用邮件推送</label>
                <select id="smtp-enabled">
                  <option value="1" ${s.smtp.enabled ? 'selected' : ''}>开启</option>
                  <option value="0" ${!s.smtp.enabled ? 'selected' : ''}>关闭</option>
                </select>
              </div>
              <div class="field"><label>加密方式</label>
                <select id="smtp-secure">
                  <option value="ssl" ${s.smtp.secure ? 'selected' : ''}>SSL（端口 465，QQ/163 企业邮常用）</option>
                  <option value="starttls" ${!s.smtp.secure ? 'selected' : ''}>STARTTLS（端口 587）</option>
                </select>
              </div>
              <div class="field"><label>SMTP 服务器</label><input id="smtp-host" value="${esc(s.smtp.host || '')}" placeholder="如 smtp.exmail.qq.com"></div>
              <div class="field"><label>端口</label><input id="smtp-port" type="number" value="${esc(String(s.smtp.port || 465))}"></div>
              <div class="field"><label>账号</label><input id="smtp-user" value="${esc(s.smtp.user || '')}" placeholder="发件邮箱地址"></div>
              <div class="field"><label>密码 / 授权码</label><input id="smtp-pass" type="password" value="" placeholder="${s.smtp.hasPass ? '已保存，留空不修改' : '邮箱授权码'}"></div>
              <div class="field"><label>发件人显示名</label><input id="smtp-fromName" value="${esc(s.smtp.fromName || '')}" placeholder="如 IT资产管理"></div>
              <div class="field"><label>收件人（逗号分隔，最多 10 个）</label><input id="smtp-to" value="${esc((s.smtp.to || []).join(','))}" placeholder="it@sxd.com, boss@sxd.com"></div>
            </div>
            <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
              <button class="btn btn-primary btn-sm" id="smtpSave">${ico('check', 14)} 保存邮件设置</button>
              <button class="btn btn-sm" id="smtpTest">${ico('mail', 14)} 发送测试邮件</button>
            </div>
            <p style="font-size:12px;color:var(--muted-2);margin:10px 0 0">
              QQ 邮箱 / 163 邮箱需在邮箱设置里开启 SMTP 并生成「授权码」，用授权码代替登录密码。
            </p>
          </div>
        </div>` : ''}

        ${showSection('mobile') ? `
        <div class="card setting-block">
          <div class="card-head"><h3>手机端</h3></div>
          <div class="card-body">
            <p style="margin:0 0 10px;font-size:13px;color:#3f4d64">
              手机与服务器连同一个 WiFi / 局域网，用浏览器打开
              <b class="mono" style="font-size:12px">${esc(origin)}</b> 即可实时查看，无需安装 App。
            </p>
            <p style="margin:0;font-size:12px;color:var(--muted-2)">
              扫码入库在手机上用「拍照识别」即可，不必安装扫码 App。
              建议在手机浏览器中选择「添加到主屏幕」，使用体验接近原生应用。
            </p>
          </div>
        </div>` : ''}

        ${showSection('security') ? `
        <div class="card">
          <div class="card-head"><h3>安全建议</h3></div>
          <div class="card-body">
            <ul style="margin:0;padding-left:18px;font-size:13px;color:#3f4d64;line-height:1.9">
              <li>上线后立即修改 admin 的初始密码，并为每位同事单独开账号</li>
              <li>不要把 8899 端口直接暴露到公网</li>
              <li>定期备份 data 目录（devices.json / aux.json / signs）</li>
            </ul>
          </div>
        </div>` : ''}
      </div>
    </div>
  `;

  $$('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    const text = b.getAttribute('data-copy');
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制到剪贴板');
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
      toast('已复制到剪贴板');
    }
  }));

  const saveBtn = $('#saveSettings');
  if (saveBtn) saveBtn.addEventListener('click', async () => {
    const payload = {
      title: $('#set-title').value.trim(),
      org: $('#set-org').value.trim(),
      phone: $('#set-phone').value.trim(),
      cardNote: $('#set-cardNote').value.trim(),
    };
    if (!payload.title) { toast('系统名称不能为空'); return; }
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify(payload) });
      $('#brandTitle').textContent = payload.title;
      document.title = payload.title;
      Object.assign(state.settings, payload);
      syncTitle();
      toast('设置已保存');
    } catch (e) { toast(e.message); }
  });

  /* ---------------- 存储位置 ---------------- */
  const stSave = $('#stSave');
  if (stSave) {
    stSave.addEventListener('click', async () => {
      const payload = {
        dataDir: $('#st-data').value.trim(),
        logsDir: $('#st-logs').value.trim(),
        screensDir: $('#st-screens').value.trim(),
        activityDir: $('#st-act').value.trim(),
        migrate: $('#st-migrate').checked,
      };
      const old = stSave.innerHTML;
      stSave.disabled = true;
      stSave.textContent = payload.migrate ? '正在迁移数据，请稍候…' : '正在保存…';
      try {
        await api('/api/settings/storage', { method: 'POST', body: JSON.stringify(payload) });
        toast('已保存，服务正在重启…');
        setTimeout(() => {
          api('/api/restart', { method: 'POST', body: '{}' }).catch(() => {});
          setTimeout(() => location.reload(), 12000);
        }, 400);
      } catch (e) {
        toast(e.message);
        stSave.disabled = false;
        stSave.innerHTML = old;
      }
    });
    const stClear = $('#stClear');
    if (stClear) stClear.addEventListener('click', () => {
      ['#st-data', '#st-logs', '#st-screens', '#st-act'].forEach((id) => { const el = $(id); if (el) el.value = ''; });
      toast('已清空，点「保存并重启生效」后回到默认路径');
    });
  }

  /* ---------------- 数据备份与恢复 ---------------- */
  const bkList = $('#bkList');
  const fmtSize = (n) => {
    const v = Number(n) || 0;
    if (v >= 1073741824) return (v / 1073741824).toFixed(2) + ' GB';
    if (v >= 1048576) return (v / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(v / 1024)) + ' KB';
  };
  async function loadBackups() {
    if (!bkList) return;
    try {
      const r = await api('/api/settings/backup');
      const items = r.items || [];
      bkList.innerHTML =
        `<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px">
           <span style="min-width:0;overflow:hidden;text-overflow:ellipsis">备份目录：<span class="mono" style="font-size:11px">${esc(r.dir)}</span></span>
           <span>共 ${items.length} 份 · ${fmtSize(r.total)}</span>
         </div>` +
        (items.length ? items.map((it) => `<div style="display:flex;align-items:center;gap:8px;padding:7px 0;border-top:1px solid var(--line)">
            <div style="flex:1;min-width:0">
              <b class="mono" style="font-size:12px">${esc(it.name)}</b>
              <div style="font-size:11px;color:var(--muted-2)">${new Date(it.at).toLocaleString('zh-CN')} · ${fmtSize(it.bytes)} · ${it.trigger === 'auto' ? '自动' : it.trigger === 'before-restore' ? '恢复前自动' : '手动'}</div>
            </div>
            <button class="btn btn-sm" data-bk-restore="${esc(it.name)}">恢复</button>
            <button class="btn btn-sm" data-bk-del="${esc(it.name)}">删除</button>
          </div>`).join('') : '<div style="padding:10px 0">还没有备份，点上方「立即备份一次」或等每天定时备份</div>');
      bkList.querySelectorAll('[data-bk-restore]').forEach((b) => b.addEventListener('click', async () => {
        const name = b.getAttribute('data-bk-restore');
        if (!confirm('用备份 ' + name + ' 覆盖当前数据？\n\n恢复前系统会先把当前数据自动备份一份。')) return;
        try {
          await api('/api/settings/backup/restore', { method: 'POST', body: JSON.stringify({ name }) });
          toast('已恢复，服务重启中…');
          setTimeout(() => location.reload(), 12000);
        } catch (e) { toast(e.message); }
      }));
      bkList.querySelectorAll('[data-bk-del]').forEach((b) => b.addEventListener('click', async () => {
        const name = b.getAttribute('data-bk-del');
        if (!confirm('删除备份 ' + name + ' ？删除后不可恢复。')) return;
        try {
          await api('/api/settings/backup/delete', { method: 'POST', body: JSON.stringify({ name }) });
          toast('已删除');
          loadBackups();
        } catch (e) { toast(e.message); }
      }));
    } catch (e) {
      bkList.textContent = '读取备份列表失败：' + e.message;
    }
  }
  loadBackups();

  const bkSave = $('#bkSave');
  if (bkSave) bkSave.addEventListener('click', async () => {
    try {
      await api('/api/settings/backup', {
        method: 'POST',
        body: JSON.stringify({
          enabled: $('#bk-enabled').value === '1',
          time: $('#bk-time').value || '02:00',
          keep: Number($('#bk-keep').value) || 14,
          dir: $('#bk-dir').value.trim(),
        }),
      });
      toast('备份设置已保存');
      loadBackups();
    } catch (e) { toast(e.message); }
  });
  const bkRun = $('#bkRun');
  if (bkRun) bkRun.addEventListener('click', async () => {
    bkRun.disabled = true;
    try {
      const r = await api('/api/settings/backup/run', { method: 'POST', body: '{}' });
      toast('已备份：' + (r.created ? r.created.name : '完成'));
      loadBackups();
    } catch (e) { toast(e.message); }
    bkRun.disabled = false;
  });

  const pwdBtn = $('#changePwdBtn');
  if (pwdBtn) pwdBtn.addEventListener('click', openChangePwdModal);  const signBtn = $('#mySignBtn');
  if (signBtn) signBtn.addEventListener('click', openMySignatureModal);
  const addAcc = $('#addAccountBtn');
  if (addAcc) addAcc.addEventListener('click', async () => {
    await ensurePerms();
    const roles = (state.roleList && state.roleList.length ? state.roleList : (state.settings && state.settings.roles) || []);
    openUserModal(null, roles);
  });

  /* SMTP 邮件设置 */
  const thSave = $('#thSave');
  if (thSave) thSave.addEventListener('click', async () => {
    const num = (id, def) => {
      const v = Number($(id).value);
      return Number.isFinite(v) && v > 0 ? v : def;
    };
    const payload = { thermal: {
      enabled: $('#th-enabled').value === '1',
      mail: $('#th-mail').value === '1',
      cpu: num('#th-cpu', 85),
      gpu: num('#th-gpu', 85),
      mem: num('#th-mem', 80),
      disk: num('#th-disk', 60),
      board: num('#th-board', 75),
      cooldownMin: num('#th-cool', 30),
    } };
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify(payload) });
      await loadSettings();
      toast('温度告警阈值已保存');
      renderSettings();
    } catch (e) { toast(e.message); }
  });

  const smtpSave = $('#smtpSave');
  if (smtpSave) smtpSave.addEventListener('click', async () => {
    const payload = { smtp: {
      enabled: $('#smtp-enabled').value === '1',
      secure: $('#smtp-secure').value === 'ssl',
      host: $('#smtp-host').value.trim(),
      port: Number($('#smtp-port').value) || ($('#smtp-secure').value === 'ssl' ? 465 : 587),
      user: $('#smtp-user').value.trim(),
      pass: $('#smtp-pass').value,
      from: $('#smtp-user').value.trim(),
      fromName: $('#smtp-fromName').value.trim(),
      to: $('#smtp-to').value,
    } };
    if (payload.smtp.enabled && (!payload.smtp.host || !payload.smtp.user)) {
      toast('请填写 SMTP 服务器与账号'); return;
    }
    if (payload.smtp.enabled && payload.smtp.secure && payload.smtp.port === 25) {
      payload.smtp.port = 465; // SSL 常用端口纠错：QQ/163 都是 465
    }
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify(payload) });
      await loadSettings();
      toast('邮件设置已保存');
      renderSettings();
    } catch (e) { toast(e.message); }
  });
  const smtpTest = $('#smtpTest');
  if (smtpTest) smtpTest.addEventListener('click', async () => {
    const payload = { smtp: {
      enabled: true,
      secure: $('#smtp-secure').value === 'ssl',
      host: $('#smtp-host').value.trim(),
      port: Number($('#smtp-port').value) || ($('#smtp-secure').value === 'ssl' ? 465 : 587),
      user: $('#smtp-user').value.trim(),
      pass: $('#smtp-pass').value,
      from: $('#smtp-user').value.trim(),
      fromName: $('#smtp-fromName').value.trim(),
      to: $('#smtp-to').value,
    } };
    if (!payload.smtp.host || !payload.smtp.user || !payload.smtp.to) {
      toast('请先填写服务器、账号与收件人'); return;
    }
    if (payload.smtp.secure && payload.smtp.port === 25) payload.smtp.port = 465;
    toast('正在发送测试邮件…', 6000);
    try {
      await api('/api/mail/test', { method: 'POST', body: JSON.stringify(payload) });
      toast('✅ 测试邮件已发送，请查收');
    } catch (e) { toast('❌ ' + e.message, 6000); }
  });

  // 分类 / 状态 / 部门管理
  document.querySelectorAll('[data-opt-add]').forEach((btn) => {
    btn.addEventListener('click', () => optManage(btn.getAttribute('data-opt-add'), 'add'));
  });
  document.querySelectorAll('[data-opt-input]').forEach((inp) => {
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') optManage(inp.getAttribute('data-opt-input'), 'add'); });
  });
  document.querySelectorAll('[data-opt-del]').forEach((el) => {
    el.addEventListener('click', () => optManage(el.getAttribute('data-opt-del'), 'remove', el.getAttribute('data-opt-val')));
  });
}
