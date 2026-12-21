'use strict';
/* 角色 / 权限点 / 操作类型定义（唯一来源） */
const ROLES = {
  admin: { key: 'admin', name: '系统管理员', level: 3, desc: '全部权限，含监控回放、用户与权限管理' },
  operator: { key: 'operator', name: '资产管理员', level: 2, desc: '日常资产运维：改资产、扫码入库、领用单据、盘点；增删电脑需单独授权' },
  viewer: { key: 'viewer', name: '只读用户', level: 1, desc: '仅可查看设备与单据，不能做任何修改' },
};

/* ==================================================================
 * 细粒度权限点
 *  - 每个账号的有效权限 = 角色默认权限 ∪ 该账号的额外授权(grants)
 *  - admin 恒为全部权限，不可修改
 * ================================================================== */
const PERMS = [
  { key: 'device.view', group: '设备资产', name: '查看设备', desc: '浏览设备列表与硬件详情（所有角色默认拥有）' },
  { key: 'stocktake.manage', group: '设备资产', name: '扫码盘点', desc: '创建盘点任务、扫码盘点、完成盘点' },
  { key: 'stocktake.delete', group: '设备资产', name: '删除盘点任务', desc: '删除已结束或建错的盘点任务' },
  { key: 'device.create', group: '设备资产', name: '新增电脑', desc: '手工登记新电脑 / 新增资产台账' },
  { key: 'device.edit', group: '设备资产', name: '编辑资产信息', desc: '修改使用人、部门、位置、状态、采购价等' },
  { key: 'device.delete', group: '设备资产', name: '删除电脑', desc: '从台账中删除设备，操作不可撤销' },
  { key: 'device.transfer', group: '设备资产', name: '设备转交', desc: '把设备使用人从 A 转交给 B，并生成流转记录' },
  { key: 'device.qr', group: '设备资产', name: '二维码与标签', desc: '生成/打印二维码资料卡，重置设备二维码' },
  { key: 'device.import', group: '设备资产', name: '扫码入库', desc: '扫描条码/序列号自动建档入库' },
  { key: 'device.export', group: '设备资产', name: '导出设备清单', desc: '导出 Excel/CSV 资产清单' },

  { key: 'form.create', group: '领用借用', name: '新建领用/借用单', desc: '发起领用单、借用单' },
  { key: 'form.sign', group: '领用借用', name: '单据签署', desc: '录入手写签名或登记纸质签字，使单据生效' },
  { key: 'form.return', group: '领用借用', name: '设备归还', desc: '办理借用设备归还入库' },
  { key: 'form.void', group: '领用借用', name: '作废单据', desc: '作废已提交的单据' },
  { key: 'form.delete', group: '领用借用', name: '删除单据', desc: '从系统中删除单据记录' },

  { key: 'printer.view', group: '打印机设备', name: '查看打印机设备', desc: '查看打印计数、月度报表与耗材进销存（默认仅系统管理员）' },
  { key: 'printer.manage', group: '打印机设备', name: '打印机与耗材管理', desc: '新增/编辑打印机、读取计数、耗材入库/领用/出库' },

  { key: 'remote.view', group: '远程协助', name: '查看远程协助', desc: '打开远程协助页，实时查看对方桌面（默认仅系统管理员）' },
  { key: 'remote.control', group: '远程协助', name: '远程控制电脑', desc: '发起远程协助并操作对方鼠标键盘、发送文字（默认仅系统管理员）' },
  { key: 'remote.files', group: '远程协助', name: '查看远程文件', desc: '浏览被管电脑的磁盘文件并下载到本机（默认仅系统管理员）' },

  { key: 'repair.view', group: '维修保养', name: '查看维修保养记录', desc: '查看每台电脑的维修 / 保养历史与费用统计（默认仅系统管理员）' },
  { key: 'repair.create', group: '维修保养', name: '登记维修保养', desc: '在电脑端或手机端登记维修 / 保养记录，时间自动取当前时间' },
  { key: 'repair.manage', group: '维修保养', name: '删除维修保养记录', desc: '删除登记错误的记录（默认仅系统管理员）' },

  { key: 'monitor.view', group: '监控与审计', name: '屏幕监控与回放', desc: '查看客户端实时桌面画面与历史回放（默认仅管理员）' },
  { key: 'monitor.activity', group: '监控与审计', name: '员工行为审计', desc: '查看各电脑前台应用使用时长与行为看板（默认仅管理员）' },
  { key: 'monitor.config', group: '监控与审计', name: '监控设置', desc: '开启/关闭监控、调整截图间隔与保留天数' },
  { key: 'log.view', group: '监控与审计', name: '操作日志', desc: '查看全部操作审计日志并导出' },
  { key: 'alert.view', group: '监控与审计', name: '硬件变更告警', desc: '查看内存/硬盘/显卡/主板变更告警（防资产流失）' },
  { key: 'user.manage', group: '监控与审计', name: '用户与权限管理', desc: '添加账号、分配角色、授予或收回权限' },
  { key: 'settings.edit', group: '监控与审计', name: '系统设置', desc: '修改系统名称、单位信息、采集密钥等' },
  { key: 'data.export', group: '监控与审计', name: '导出数据', desc: '导出日志、盘点、耗材、预算等数据' },
  { key: 'budget.edit', group: '监控与审计', name: '编辑年度预算', desc: '维护资产与耗材的年度预算金额' },
];

const PERM_KEYS = PERMS.map((p) => p.key);
const PERM_MAP = {};
for (const p of PERMS) PERM_MAP[p.key] = p;

/* 角色默认权限（admin 由 permsOf 直接返回全部） */
const ROLE_PERMS = {
  admin: PERM_KEYS.slice(),
  operator: [
    'device.view', 'device.edit', 'device.transfer', 'device.qr', 'device.import', 'device.export',
    'stocktake.manage', 'stocktake.delete',
    'form.create', 'form.sign', 'form.return', 'form.void',
    'repair.view', 'repair.create',
    'data.export',
  ],
  viewer: ['device.view'],
};

/** 某账号的有效权限清单 */
function permsOf(user) {
  if (!user) return [];
  if (user.role === 'admin') return PERM_KEYS.slice();
  const base = ROLE_PERMS[user.role] || [];
  const extra = Array.isArray(user.grants) ? user.grants.filter((k) => PERM_MAP[k]) : [];
  return Array.from(new Set(base.concat(extra)));
}

function hasPerm(user, key) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return permsOf(user).indexOf(key) >= 0;
}

const ACTIONS = {
  login: '登录',
  login_fail: '登录失败',
  logout: '退出登录',
  device_create: '新增设备',
  device_update: '修改设备',
  device_delete: '删除设备',
  device_transfer: '设备转交',
  qr_reset: '重置二维码',
  qr_print: '打印标签/资料卡',
  usb_insert: 'USB存储接入',
  blacklist_hit: '进程黑名单命中',
  device_cmd: '远程命令',
  dist_publish: '发布软件包',
  dist_assign: '下发软件包',
  dist_run: '软件分发执行',
  blacklist_update: '更新进程黑名单',
  stockin: '扫码入库',
  form_create: '创建领用/借用单',
  form_sign: '单据签署',
  form_void: '作废单据',
  form_delete: '删除单据',
  form_return: '设备归还',
  stocktake_create: '创建盘点',
  stocktake_scan: '盘点扫码',
  stocktake_finish: '完成盘点',
  stocktake_delete: '删除盘点',
  user_create: '新增用户',
  user_update: '修改用户',
  user_delete: '删除用户',
  perm_update: '调整权限',
  password_change: '修改密码',
  settings_update: '修改系统设置',
  export: '导出数据',
  consumable_create: '新增耗材',
  consumable_update: '修改耗材',
  consumable_delete: '删除耗材',
  consumable_take: '耗材领用',
  budget_update: '编辑年度预算',
  monitor_config: '修改监控配置',
  screen_view: '查看屏幕',
  activity_view: '查看行为记录',
  monitor_purge: '清理监控数据',
  remote_start: '发起远程协助',
  remote_control: '切换远程协助控制',
  remote_end: '结束远程协助',
  repair_create: '登记维修保养',
  repair_delete: '删除维修保养记录',
  screen_export: '打包下载回放',
  device_link: '闲置台账关联',
  asset_conflict: '资产身份冲突',
  device_idle: '回库转闲置',
  device_online: '设备上线',
  device_offline: '设备离线',
  alert_delete: '删除告警',
  mail_test: '测试邮件',
  mail_alert: '告警邮件推送',
};

const MAX_LOGS = 20000;

module.exports = { ROLES, PERMS, PERM_KEYS, PERM_MAP, ROLE_PERMS, permsOf, hasPerm, ACTIONS, MAX_LOGS };
