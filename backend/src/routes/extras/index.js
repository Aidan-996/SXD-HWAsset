'use strict';
/** 扩展业务路由：扫码 / 用户 / 日志 / 单据 / 盘点 / 耗材 / 预算 */
module.exports = function mountExtras(ctx) {
  const inventory = require('../../services/inventory')({ store: ctx.store, aux: ctx.aux });
  const base = Object.assign({}, ctx, inventory);
  require('./scan')(base);
  require('./users')(base);
  require('./logs')(base);
  require('./forms')(base);
  require('./stocktakes')(base);
  require('./consumables')(base);
  require('./budgets')(base);
};
