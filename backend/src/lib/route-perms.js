'use strict';
/* 前端路由 → 权限点的唯一映射：前端不再自己硬编码权限键，统一从 /api/session 下发。
   新增页面时只改这里（以及 auxdata.js 的 PERMS），前端无需同步改字符串。 */
const ROUTE_PERMS = {
  stockin: 'device.import',
  stocktakes: 'stocktake.manage',
  stocktake: 'stocktake.manage',
  consumables: 'printer.view',
  forms: 'form.create', form: 'form.create', formlist: 'form.create',
  logs: 'log.view',
  users: 'user.manage',
  screens: 'monitor.view', screen: 'monitor.view',
  remote: 'remote.view',
  activity: 'monitor.activity',
  alerts: 'alert.view', thermal: 'alert.view',
  settings: 'settings.edit',
  locations: 'settings.edit',
  maintain: 'repair.view',
  cards: 'device.qr',
  budgets: 'budget.edit',
};


module.exports = ROUTE_PERMS;
