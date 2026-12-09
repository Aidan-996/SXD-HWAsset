/* ==================================================================
 *  六、用户管理（需 user.manage 权限）
 * ================================================================== */

/* 权限点数据：登录后拉取一次并缓存 */
async function ensurePerms() {
  if (state.permsDef && state.rolePerms) return;
  try {
    const r = await api('/api/perms');
    state.permsDef = r.perms || [];
    state.rolePerms = {};
    state.roleList = r.roles || [];
    (r.roles || []).forEach((x) => { state.rolePerms[x.key] = x.perms || []; });
  } catch (_) {
    state.permsDef = [];
    state.rolePerms = {};
  }
}

function roleDefPerms(role) {
  if (role === 'admin') return (state.permsDef || []).map((p) => p.key);
  return (state.rolePerms && state.rolePerms[role]) || [];
}

/** 权限勾选面板：角色默认项锁定，其余可单独授权 */
function permPickerHtml(role, grants) {
  const def = roleDefPerms(role);
  const g = Array.isArray(grants) ? grants : [];
  const groups = [];
  const map = {};
  (state.permsDef || []).forEach((p) => {
    if (!map[p.group]) { map[p.group] = { name: p.group, items: [] }; groups.push(map[p.group]); }
    map[p.group].items.push(p);
  });
  if (role === 'admin') {
    return '<div class="perm-admin-tip">系统管理员默认拥有全部权限，无需单独授权。</div>';
  }
  return groups.map((grp) => `
    <div class="perm-group">
      <div class="perm-group-head">${esc(grp.name)}</div>
      ${grp.items.map((p) => {
        const isDef = def.indexOf(p.key) >= 0;
        const on = isDef || g.indexOf(p.key) >= 0;
        return `<label class="perm-item ${isDef ? 'fixed' : ''}">
          <input type="checkbox" data-perm-key="${p.key}" ${on ? 'checked' : ''} ${isDef ? 'disabled' : ''}>
          <span class="perm-text"><b>${esc(p.name)}${isDef ? '<i class="perm-tag">角色默认</i>' : ''}</b><em>${esc(p.desc)}</em></span>
        </label>`;
      }).join('')}
    </div>`).join('');
}

/** 读取额外授权的权限点（角色默认项不算） */
function readPermPicker(root) {
  return Array.prototype.slice.call(root.querySelectorAll('input[data-perm-key]'))
    .filter((el) => el.checked && !el.disabled)
    .map((el) => el.dataset.permKey);
}

async function renderUsersView() {
  if (!canPerm('user.manage')) { renderNoPerm('用户与权限'); return; }
  await ensurePerms();
  setTitle('用户与权限', '添加账号、分配角色，并按需单独授权');
  let data;
  try { data = await api('/api/users'); } catch (e) { renderNoPerm('用户与权限'); return; }
  const users = data.users || [];
  const roles = (state.roleList && state.roleList.length ? state.roleList : (state.settings && state.settings.roles) || []);
  const nameOf = (k) => ((state.permsDef || []).find((p) => p.key === k) || {}).name || k;

  $('#view').innerHTML = `
    <div class="toolbar">
      <div class="toolbar-count">共 ${users.length} 个账号 · 在线 ${users.filter((u) => u.onlineCount > 0).length} 人</div>
      <div class="spacer"></div>
      <button class="btn btn-sm btn-primary" id="newUser">${ico('plus', 14)} 添加账号</button>
    </div>
    <div class="card table-card">
      <div class="table-scroll">
        <table class="user-table">
          <thead><tr><th>姓名</th><th>账号</th><th>角色</th><th>权限</th><th>部门</th><th>状态</th><th>最近登录</th><th style="width:230px"></th></tr></thead>
          <tbody>
            ${users.map((u) => {
              const extra = (u.grants || []).filter((k) => (roleDefPerms(u.role)).indexOf(k) < 0);
              return `<tr data-uid="${esc(u.id)}">
              <td><b>${esc(u.name)}</b>${u.id === (state.user && state.user.id) ? '<span class="badge blue" style="margin-left:6px">我</span>' : ''}</td>
              <td class="mono" style="font-size:12.5px">${esc(u.username)}</td>
              <td><span class="badge ${u.role === 'admin' ? 'blue' : u.role === 'operator' ? 'on' : ''}">${esc(u.roleName)}</span></td>
              <td style="font-size:12px">
                ${u.role === 'admin' ? '<span class="badge blue">全部权限</span>'
                  : `<span class="badge">${(u.perms || []).length} 项</span>${extra.length ? `<span class="perm-extra" title="${esc(extra.map(nameOf).join('、'))}">+${extra.length} 额外</span>` : ''}`}
              </td>
              <td>${esc(u.department || '—')}</td>
              <td>${u.enabled === false ? '<span class="badge off">已停用</span>' : u.onlineCount > 0 ? '<span class="badge on">在线</span>' : '<span class="badge">离线</span>'}</td>
              <td style="color:var(--muted);font-size:12.5px">${u.lastLoginAt ? dt(u.lastLoginAt) : '从未'}</td>
              <td style="text-align:right;white-space:nowrap">
                <button class="btn btn-sm" data-userperm="${esc(u.id)}">权限</button>
                <button class="btn btn-sm" data-edit="${esc(u.id)}">编辑</button>
                <button class="btn btn-sm" data-pwd="${esc(u.id)}">重置密码</button>
                ${u.id !== (state.user && state.user.id) ? `<button class="btn btn-sm" data-del="${esc(u.id)}" style="color:var(--danger)">删除</button>` : ''}
              </td>
            </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="card-head"><h3>角色默认权限</h3><span class="sub">在角色基础上可对单个账号额外授权</span></div>
      <div class="card-body">
        ${roles.map((r) => {
          const keys = r.key === 'admin' ? (state.permsDef || []).map((p) => p.key) : (r.perms || []);
          return `<div class="role-row"><b>${esc(r.name)}</b><span>${esc(r.desc)}</span>
            <div class="role-perms">${keys.length ? keys.map((k) => `<i>${esc(nameOf(k))}</i>`).join('') : '<i class="none">仅查看</i>'}</div>
          </div>`;
        }).join('')}
        <p class="ro-tip">${ico('info', 14)} 想让某人也能看屏幕回放、操作日志或删除电脑，点该账号的「权限」单独勾选即可，无需改角色。</p>
      </div>
    </div>`;

  $('#newUser').addEventListener('click', () => openUserModal(null, roles));
  $$('[data-userperm]').forEach((b) => b.addEventListener('click', () => {
    const u = users.find((x) => x.id === b.dataset.userperm);
    openPermModal(u);
  }));
  $$('[data-edit]').forEach((b) => b.addEventListener('click', () => {
    const u = users.find((x) => x.id === b.dataset.edit);
    openUserModal(u, roles);
  }));
  $$('[data-pwd]').forEach((b) => b.addEventListener('click', () => {
    const u = users.find((x) => x.id === b.dataset.pwd);
    openResetPwd(u);
  }));
  $$('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const u = users.find((x) => x.id === b.dataset.del);
    if (!confirm(`确定删除账号「${u.name}（${u.username}）」吗？删除后该账号立即失效。`)) return;
    try { await api('/api/users/' + u.id, { method: 'DELETE' }); toast('已删除'); renderUsersView(); } catch (e) { toast(e.message); }
  }));
}

/** 单独调整某账号的权限 */
function openPermModal(u) {
  const isAdminUser = u.role === 'admin';
  openSheet({
    title: '权限设置',
    sub: u.name + '（' + u.username + '）· ' + (u.roleName || ''),
    maxWidth: '620px',
    body: `${isAdminUser ? '<div class="perm-admin-tip">系统管理员默认拥有全部权限。</div>' : ''}
      <div class="perm-picker" id="p-box">${permPickerHtml(u.role, u.grants || [])}</div>
      <p class="ro-tip" style="margin-top:12px">${ico('info', 14)} 勾选即授权，取消勾选即收回；「角色默认」为角色自带的权限，如需收回请调整该账号的角色。</p>
      <div class="form-err" id="p-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="p-save">保存权限</button>',
    onMount(root) {
      $('#p-save', root).addEventListener('click', async () => {
        try {
          const grants = isAdminUser ? [] : readPermPicker($('#p-box', root));
          await api('/api/users/' + u.id, { method: 'PATCH', body: JSON.stringify({ grants }) });
          closeSheet();
          toast('权限已更新');
          if (u.id === (state.user && state.user.id)) {
            const s = await api('/api/session');
            if (s && s.user) { state.user = s.user; applyRoleUI(); }
          }
          renderUsersView();
        } catch (e) { $('#p-err', root).textContent = e.message; }
      });
    },
  });
}

function openUserModal(u, roles) {
  const isNew = !u;
  openSheet({
    title: isNew ? '添加账号' : '编辑账号',
    sub: isNew ? '为同事分配一个账号，可多端同时登录' : (u.username || ''),
    maxWidth: '640px',
    body: `
      <div class="form-grid">
        <div class="field"><label>账号 <em>*</em></label><input id="u-username" maxlength="24" value="${esc(u ? u.username : '')}" ${isNew ? '' : 'disabled'} placeholder="如 lisi"></div>
        <div class="field"><label>姓名 <em>*</em></label><input id="u-name" maxlength="30" value="${esc(u ? u.name : '')}" placeholder="如 李四"></div>
        ${isNew ? '<div class="field"><label>初始密码 <em>*</em></label><input id="u-pwd" type="text" value="123456" maxlength="30"></div>' : ''}
        <div class="field"><label>角色</label>
          <select id="u-role">${roles.map((r) => `<option value="${r.key}" ${(u ? u.role === r.key : r.key === 'operator') ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
        </div>
        <div class="field"><label>部门</label><input id="u-dept" maxlength="40" value="${esc(u ? u.department || '' : '')}"></div>
        ${isNew ? '' : `<div class="field"><label>账号状态</label>
          <select id="u-enabled"><option value="1" ${u.enabled !== false ? 'selected' : ''}>启用</option><option value="0" ${u.enabled === false ? 'selected' : ''}>停用</option></select></div>`}
      </div>
      <div class="perm-section">
        <div class="perm-section-head">额外权限授权 <span>角色默认以外的权限，按需勾选</span></div>
        <div class="perm-picker" id="u-perms">${permPickerHtml(u ? u.role : 'operator', u ? u.grants || [] : [])}</div>
      </div>
      <div class="form-err" id="u-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="u-save">保存</button>',
    onMount(root) {
      const roleSel = $('#u-role', root);
      roleSel.addEventListener('change', () => {
        const keep = readPermPicker($('#u-perms', root));
        $('#u-perms', root).innerHTML = permPickerHtml(roleSel.value, keep);
      });
      $('#u-save', root).addEventListener('click', async () => {
        const errEl = $('#u-err', root);
        const name = $('#u-name', root).value.trim();
        if (!name) { errEl.textContent = '请填写姓名'; return; }
        const role = roleSel.value;
        const grants = role === 'admin' ? [] : readPermPicker($('#u-perms', root));
        try {
          if (isNew) {
            const username = $('#u-username', root).value.trim();
            const pwd = $('#u-pwd', root).value;
            if (!username) { errEl.textContent = '请填写账号'; return; }
            await api('/api/users', { method: 'POST', body: JSON.stringify({ username, name, password: pwd, role, department: $('#u-dept', root).value.trim(), grants }) });
            toast('账号已创建');
          } else {
            await api('/api/users/' + u.id, { method: 'PATCH', body: JSON.stringify({ name, role, department: $('#u-dept', root).value.trim(), enabled: $('#u-enabled', root).value === '1', grants }) });
            toast('已保存');
          }
          closeSheet();
          renderUsersView();
        } catch (e) { errEl.textContent = e.message; }
      });
    },
  });
}

function openResetPwd(u) {
  openSheet({
    title: '重置密码',
    sub: u.name + '（' + u.username + '）',
    maxWidth: '420px',
    body: `<div class="field"><label>新密码 <em>*</em></label><input id="rp-pwd" type="text" value="123456" maxlength="30"></div>
      <p style="font-size:12px;color:var(--muted-2);margin:10px 0 0">重置后该用户所有已登录设备会被强制退出。</p>
      <div class="form-err" id="rp-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="rp-save">确认重置</button>',
    onMount(root) {
      $('#rp-save', root).addEventListener('click', async () => {
        try {
          await api('/api/users/' + u.id, { method: 'PATCH', body: JSON.stringify({ password: $('#rp-pwd', root).value }) });
          closeSheet(); toast('密码已重置'); renderUsersView();
        } catch (e) { $('#rp-err', root).textContent = e.message; }
      });
    },
  });
}

function openChangePwdModal() {
  openSheet({
    title: '修改我的密码',
    sub: '修改后需要重新登录',
    maxWidth: '420px',
    body: `<div class="field"><label>原密码</label><input id="cp-old" type="password" maxlength="40"></div>
      <div class="field" style="margin-top:12px"><label>新密码（至少 6 位）</label><input id="cp-new" type="password" maxlength="40"></div>
      <div class="field" style="margin-top:12px"><label>确认新密码</label><input id="cp-new2" type="password" maxlength="40"></div>
      <div class="form-err" id="cp-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="cp-save">确认修改</button>',
    onMount(root) {
      $('#cp-save', root).addEventListener('click', async () => {
        const a = $('#cp-old', root).value;
        const b = $('#cp-new', root).value;
        const c = $('#cp-new2', root).value;
        if (b !== c) { $('#cp-err', root).textContent = '两次输入的新密码不一致'; return; }
        try {
          await api('/api/me/password', { method: 'POST', body: JSON.stringify({ oldPassword: a, newPassword: b }) });
          closeSheet(); toast('密码已修改，请重新登录');
          setTimeout(() => location.reload(), 1200);
        } catch (e) { $('#cp-err', root).textContent = e.message; }
      });
    },
  });
}

function openMySignatureModal() {
  openSheet({
    title: '我的签名档',
    sub: '保存后签署单据时可一键使用',
    maxWidth: '560px',
    body: `
      ${state.user && state.user.hasSignature ? `<div class="own-sig-wrap"><span>当前签名</span><img class="own-sig" src="${esc(state.user.signatureUrl)}?t=${Date.now()}"></div>` : ''}
      <canvas id="ms-canvas" class="sign-canvas"></canvas>
      <div class="sign-tools"><span>在框内签名</span><button class="btn btn-sm" id="ms-clear">清除</button></div>
      <div class="form-err" id="ms-err"></div>`,
    foot: '<button class="btn" data-sheet-close>取消</button><button class="btn btn-primary" id="ms-save">保存签名档</button>',
    onMount(root) {
      const pad = makeSignPad($('#ms-canvas', root));
      $('#ms-clear', root).addEventListener('click', pad.clear);
      $('#ms-save', root).addEventListener('click', async () => {
        if (pad.isEmpty()) { $('#ms-err', root).textContent = '请先签名'; return; }
        try {
          const r = await api('/api/me/signature', { method: 'POST', body: JSON.stringify({ dataUrl: pad.toDataURL() }) });
          state.user.hasSignature = true;
          state.user.signatureUrl = r.signatureUrl;
          closeSheet();
          toast('签名档已保存');
          renderSettings();
        } catch (e) { $('#ms-err', root).textContent = e.message; }
      });
    },
  });
}
