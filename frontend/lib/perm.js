'use strict';
/* 权限判断：只消费服务端下发的权限点，不在此处定义权限键 */
function rolesOf() {
  return {
    admin: 3,
    operator: 2,
    viewer: 1,
  };
}
function myLevel() {
  return state.user ? (rolesOf()[state.user.role] || 1) : 1;
}
function isAdmin() { return !!(state.user && state.user.role === 'admin'); }
/** 是否拥有某个权限点，如 canPerm('device.delete') */
function canPerm(key) {
  if (!state.user) return false;
  if (state.user.role === 'admin') return true;
  return Array.isArray(state.user.perms) && state.user.perms.indexOf(key) >= 0;
}
/** 任意写权限（用于列表页是否需要展示操作列等通用场景） */
function canWrite() {
  return ['device.create', 'device.edit', 'device.delete', 'device.transfer', 'device.qr',
    'device.import', 'form.create', 'form.sign', 'form.return', 'form.void',
    'printer.manage'].some(canPerm);
}
// 只读账号：给表单控件加 disabled（保持版式，不可编辑）
function roAttr(perm) { return canPerm(perm || 'device.edit') ? '' : 'disabled'; }
