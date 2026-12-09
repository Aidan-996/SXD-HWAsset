'use strict';
/** 类型/状态/部门/位置候选：设备表单与设置页共用 */
module.exports = function createOptions(deps) {
  const { store, config } = deps;

const DEFAULT_TYPES = ['台式机', '笔记本', '一体机', '服务器', '手动录入'];
const DEFAULT_STATUSES = ['在用', '借用中', '闲置', '备用', '维修中', '已报废'];
function deviceDepartments() {
  const set = new Set();
  for (const d of Object.values(store.devices)) {
    const v = d.asset && d.asset.department;
    if (v) set.add(String(v));
  }
  return [...set].sort();
}
function deviceLocations() {
  const set = new Set();
  for (const d of Object.values(store.devices)) {
    const v = d.asset && d.asset.location;
    if (v) set.add(String(v).trim());
  }
  return [...set].filter(Boolean).sort();
}
function mergedOptions() {
  const clean = (a) => (Array.isArray(a) ? a.map((s) => String(s).trim()).filter(Boolean) : []);
  const cTypes = clean(config.optionTypes);
  const cStatuses = clean(config.optionStatuses);
  const cDepts = clean(config.optionDepts);
  const cLocs = clean(config.optionLocations);
  const depts = deviceDepartments();
  const locs = deviceLocations();
  return {
    types: DEFAULT_TYPES.concat(cTypes),
    statuses: DEFAULT_STATUSES.concat(cStatuses),
    departments: depts.concat(cDepts.filter((x) => !depts.includes(x))),
    locations: locs.concat(cLocs.filter((x) => !locs.includes(x))),
    custom: { types: cTypes, statuses: cStatuses, departments: cDepts, locations: cLocs },
  };
}


  return { mergedOptions, deviceDepartments, deviceLocations };
};
