/* ==================================================================
 *  七、手机端「更多」
 * ================================================================== */
function renderMoreView() {
  setTitle('更多', '日志、用户与设置');
  const items = [
    { href: '#/devices', icon: 'monitor', name: '电脑资产管理', desc: '设备清单与硬件详情', perm: 'device.view' },
    { href: '#/maintain', icon: 'wrench', name: '维修保养', desc: '手机登记维修 / 保养，时间自动记录', perm: 'repair.view' },
    { href: '#/thermal', icon: 'warn', name: '温度监控', desc: '全机温度一览与超限告警', perm: 'alert.view' },
    { href: '#/consumables', icon: 'box', name: '打印机设备', desc: '打印计数 / 月报 / 耗材库存领用', perm: '' },
    { href: '#/stockin', icon: 'scan', name: '扫码入库', desc: '扫条码自动建档', perm: 'device.import' },
    { href: '#/stocktakes', icon: 'scan', name: '扫码盘点', desc: '创建盘点任务，扫码核对资产在位', perm: 'stocktake.manage' },
    { href: '#/budgets', icon: 'box', name: '年度预算', desc: '资产与耗材预算 / 支出对比', perm: 'budget.edit' },
    { href: '#/forms', icon: 'sign', name: '领用与借出', desc: '签名单据与流转', perm: 'form.create' },
    { href: '#/screens', icon: 'monitor', name: '屏幕监控', desc: '实时画面与历史回放', perm: 'monitor.view' },
    { href: '#/remote', icon: 'remote', name: '远程协助', desc: '远程桌面观看与鼠标键盘控制', perm: 'remote.view' },
    { href: '#/activity', icon: 'app', name: '员工行为', desc: '应用使用时长统计', perm: 'monitor.activity' },
    { href: '#/alerts', icon: 'warn', name: '硬件告警', desc: '内存/硬盘变更与温度超限提醒', perm: 'alert.view' },
    { href: '#/logs', icon: 'log', name: '操作日志', desc: '谁在什么时候做了什么', perm: 'log.view' },
    { href: '#/users', icon: 'users', name: '用户与权限', desc: '添加账号、分配权限', perm: 'user.manage' },
    { href: '#/locations', icon: 'tag', name: '使用位置', desc: '位置字典与设备分布', perm: 'settings.edit' },
    { href: '#/settings', icon: 'settings', name: '设置', desc: '账号、资料卡、采集端部署', perm: 'settings.edit' },
  ];
  $('#view').innerHTML = `<div class="card more-list">
    ${items.filter((i) => i.perm === '' || canPerm(i.perm)).map((i) => `
      <a class="more-row" href="${i.href}">
        <span class="more-ico">${ico(i.icon, 18)}</span>
        <span class="more-main"><b>${i.name}</b><em>${i.desc}</em></span>
        <span class="more-arrow">›</span>
      </a>`).join('')}
  </div>`;
}
