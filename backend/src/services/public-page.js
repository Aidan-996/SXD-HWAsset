'use strict';
/** 扫码公开页（服务端直出 HTML）：局域网地址推导 + 二维码令牌 + 页面渲染 */
const os = require('os');
const crypto = require('crypto');
const { esc, fmtTime } = require('../lib/fmt');

module.exports = function createPublicPage(deps) {
  const { config, store } = deps;

/* ------------------- 二维码 / 扫码页 / 流转记录 ------------------- */
// 取本机局域网 IPv4，用于把 localhost 形式的访问地址换成手机能连的地址
function lanAddress() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) return ni.address;
    }
  }
  return '';
}

// 二维码里要用「手机能访问到」的地址，回环地址会被替换成局域网 IP
function publicBase(req) {
  const proto = req.headers['x-forwarded-proto'] || 'http';
  let host = req.headers['x-forwarded-host'] || req.headers.host || '';
  if (!host) host = lanAddress() + ':' + config.port;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) {
    const ip = lanAddress();
    if (ip) {
      const port = host.indexOf(':') > 0 ? host.split(':')[1] : config.port;
      host = ip + ':' + port;
    }
  }
  return proto + '://' + host;
}

function ensurePublicToken(dev) {
  if (!dev.publicToken) dev.publicToken = crypto.randomBytes(8).toString('hex');
  return dev.publicToken;
}

// 扫码公开页：只读、免登录，展示完整资产与硬件信息、运行状态、使用记录
function renderPublicPage(dev) {
  const hw = dev.hardware || {};
  const cpu = hw.cpu || {};
  const mem = hw.memory || {};
  const sys = hw.system || {};
  const mb = hw.motherboard || {};
  const bios = hw.bios || {};
  const asset = dev.asset || {};
  const m = dev.metrics || {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  const disks = arr(hw.disks);
  const vols = arr(hw.volumes);
  const gpus = arr(hw.gpu);
  const nics = arr(hw.network);
  const mons = arr(hw.monitors);
  const slots = arr(mem.slots);
  const online = store.isOnline(dev);
  const typeText = dev.manual ? (asset.type || '手动登记') : (sys.pcTypeText || '');

  const gb = (v) => {
    const n = Number(v) || 0;
    if (!n) return '';
    return n >= 1073741824 ? Math.round(n / 1073741824) + ' GB' : Math.round(n / 1048576) + ' MB';
  };
  const rate = (v) => {
    const n = Number(v) || 0;
    return n >= 1024 ? (n / 1024).toFixed(1) + ' MB/s' : n.toFixed(1) + ' KB/s';
  };
  const upText = (s) => {
    const n = Number(s) || 0;
    if (!n) return '';
    const d = Math.floor(n / 86400);
    const h = Math.floor((n % 86400) / 3600);
    const mi = Math.floor((n % 3600) / 60);
    return (d ? d + ' 天 ' : '') + (h ? h + ' 小时 ' : '') + mi + ' 分钟';
  };
  const CHASSIS = {
    3: '台式机', 4: '低矮台式机', 5: '披萨盒式', 6: '迷你主机', 7: '立式机箱',
    8: '便携式', 9: '笔记本', 10: '笔记本', 14: '笔记本', 30: '平板', 31: '可拆卸', 32: '一体机',
    13: '一体机', 23: '机架式服务器', 28: '刀片服务器', 29: '塔式服务器', 17: '大型主机',
  };

  const kv = (k, v) => '<div class="row"><span class="k">' + esc(k) + '</span><span class="v">' + esc(String(v)) + '</span></div>';
  const rows = (pairs) => pairs
    .filter((p) => p[1] !== undefined && p[1] !== null && String(p[1]).trim() !== '' && String(p[1]).trim() !== '—')
    .map((p) => kv(p[0], p[1])).join('');
  const card = (title, body) => (body ? '<div class="card"><h2>' + esc(title) + '</h2>' + body + '</div>' : '');
  const item = (title, body) => '<div class="item"><div class="it">' + esc(title) + '</div>' + body + '</div>';
  const bar = (label, val, extra) => {
    const p = Math.max(0, Math.min(100, Number(val) || 0));
    const cls = p >= 85 ? 'hi' : p >= 60 ? 'md' : '';
    return '<div class="mrow"><span class="mk">' + esc(label) + '</span>'
      + '<span class="mb"><i class="' + cls + '" style="width:' + p.toFixed(1) + '%"></i></span>'
      + '<span class="mv">' + Math.round(p) + '%</span></div>'
      + (extra ? '<div class="mex">' + esc(extra) + '</div>' : '');
  };

  const out = [];

  /* 资产信息 */
  out.push(card('资产信息', rows([
    ['资产编号', asset.assetNo],
    ['使用部门', asset.department],
    ['存放位置', asset.location],
    ['设备类型', typeText],
    ['品牌型号', [sys.manufacturer, sys.model].filter(Boolean).join(' ')],
    ['资产状态', asset.status || '在用'],
    ['整机序列号', sys.serial],
    ['联系电话', asset.phone],
    ['备注', asset.notes],
  ])));

  /* 运行状态（仅自动采集设备） */
  if (!dev.manual && m && m.ts) {
    let body = '';
    if (typeof m.cpu === 'number') body += bar('CPU', m.cpu);
    if (typeof m.memUsedPct === 'number') body += bar('内存', m.memUsedPct, gb(m.memUsed) + ' / ' + gb(m.memTotal));
    if (typeof m.diskUsedPct === 'number') body += bar('磁盘占用', m.diskUsedPct, '取占用最高的分区');
    if (m.gpuOk) body += bar('显卡', m.gpu, m.gpuMem ? '显存占用 ' + gb(m.gpuMem) : '');
    body += rows([
      ['网络收发', ('↓ ' + rate(m.netRx) + '  ↑ ' + rate(m.netTx))],
      ['运行时长', upText(m.uptime)],
      ['进程数', m.processes ? m.processes + ' 个' : ''],
      ['最后上报', dev.lastSeen ? fmtTime(dev.lastSeen) : ''],
    ]);
    out.push(card('当前运行状态', body));
  }

  /* 处理器 */
  if (!dev.manual) {
    out.push(card('处理器 CPU', rows([
      ['型号', cpu.model],
      ['核心 / 线程', cpu.cores ? cpu.cores + ' 核 / ' + cpu.threads + ' 线程' : ''],
      ['主频', cpu.mhz ? cpu.mhz + ' MHz' : ''],
      ['插槽', cpu.socket],
    ])));
  }

  /* 内存 */
  let memBody = rows([
    ['总容量', gb(mem.total)],
    ['内存类型', mem.type],
    ['频率', mem.speed ? mem.speed + ' MHz' : ''],
    ['插槽数', slots.length ? slots.length + ' 条' : ''],
  ]);
  if (slots.length) {
    memBody += '<div class="sub">内存条明细</div>' + slots.map((s, i) => item(
      s.slot || '插槽 ' + (i + 1),
      rows([
        ['容量', gb(s.size)],
        ['类型', s.type],
        ['频率', s.speed ? s.speed + ' MHz' : ''],
        ['厂商', s.manufacturer],
        ['型号', s.partNumber],
      ])
    )).join('');
  }
  out.push(card('内存 RAM', memBody));

  /* 存储 */
  let stBody = '';
  if (disks.length) {
    stBody += '<div class="sub">物理硬盘 · ' + disks.length + ' 块</div>' + disks.map((d, i) => item(
      d.model || '磁盘 ' + (i + 1),
      rows([
        ['容量', gb(d.size)],
        ['介质类型', d.media],
        ['接口', d.interface],
        ['序列号', d.serial],
      ])
    )).join('');
  }
  if (vols.length) {
    stBody += '<div class="sub">分区使用情况</div>' + vols.map((v) => {
      const total = Number(v.total) || 0;
      const free = Number(v.free) || 0;
      const used = Math.max(0, total - free);
      const p = total ? (used / total) * 100 : 0;
      const cls = p >= 85 ? 'hi' : p >= 60 ? 'md' : '';
      return '<div class="vol"><div class="vol-top"><b>' + esc(v.drive || '') + '</b>'
        + '<span>' + esc([v.label, v.fs].filter(Boolean).join(' · ')) + '</span>'
        + '<em>' + esc(gb(used) + ' / ' + gb(total)) + '（余 ' + gb(free) + '）</em></div>'
        + '<span class="mb"><i class="' + cls + '" style="width:' + p.toFixed(1) + '%"></i></span></div>';
    }).join('');
  }
  out.push(card('存储设备', stBody));

  /* 显卡 */
  if (gpus.length) {
    out.push(card('显卡 GPU', gpus.map((g, i) => item(
      g.name || '显卡 ' + (i + 1),
      rows([
        ['显存', gb(g.vram)],
        ['驱动版本', g.driver],
        ['当前分辨率', g.resolution],
      ])
    )).join('')));
  }

  /* 主板与 BIOS */
  out.push(card('主板与 BIOS', rows([
    ['主板厂商', mb.manufacturer],
    ['主板型号', mb.product],
    ['主板版本', mb.version],
    ['主板序列号', mb.serial],
    ['BIOS 厂商', bios.vendor],
    ['BIOS 版本', bios.version],
    ['BIOS 日期', bios.date],
  ])));

  /* 网络 */
  if (nics.length) {
    out.push(card('网络适配器 · ' + nics.length + ' 个', nics.map((n, i) => item(
      n.name || '网卡 ' + (i + 1),
      rows([
        ['IP 地址', n.ip],
        ['MAC 地址', n.mac],
        ['默认网关', n.gateway],
        ['获取方式', n.dhcp === true ? 'DHCP 自动获取' : n.dhcp === false ? '手动指定' : ''],
      ])
    )).join('')));
  }

  /* 显示器 */
  if (mons.length) {
    out.push(card('显示器 · ' + mons.length + ' 台', mons.map((mo, i) => item(
      [mo.manufacturer, mo.name].filter(Boolean).join(' ') || '显示器 ' + (i + 1),
      rows([
        ['型号', mo.name],
        ['厂商', mo.manufacturer],
        ['生产年份', mo.year],
        ['序列号', mo.serial],
      ])
    )).join('')));
  }

  /* 系统信息 */
  out.push(card('系统与主机信息', rows([
    ['计算机名', dev.hostname],
    ['操作系统', dev.os],
    ['系统版本', dev.osVersion],
    ['系统架构', dev.arch],
    ['域 / 工作组', dev.domain],
    ['当前登录用户', dev.user],
    ['机型判定', sys.pcTypeText],
    ['机箱类型', sys.chassisType !== undefined && sys.chassisType !== '' ? (CHASSIS[sys.chassisType] || '类型码 ' + sys.chassisType) : ''],
    ['电池', sys.hasBattery === true ? '有（便携设备）' : sys.hasBattery === false ? '无（台式/服务器）' : ''],
    ['整机 UUID', sys.uuid],
    ['设备 ID', dev.id],
    ['采集端版本', dev.agentVersion],
  ])));

  /* 使用与流转记录 */
  const list = (dev.usageHistory || []).slice().reverse().slice(0, 40);
  const timeline = list.length ? list.map((u) => {
    const label = u.action === 'transfer' ? '转交' : u.action === 'assign' ? '分配' : u.action === 'return' ? '归还' : '记录';
    const flow = u.from
      ? esc(u.from) + ' <span class="ar">→</span> <b>' + esc(u.to || '') + '</b>'
      : '<b>' + esc(u.to || '') + '</b>';
    const extra = [u.department, u.location].filter(Boolean).join(' · ');
    return '<li><div class="t">' + esc(fmtTime(u.at)) + '</div>'
      + '<div class="b"><span class="act ' + esc(u.action || '') + '">' + label + '</span>' + flow
      + (extra ? '<i>' + esc(extra) + '</i>' : '')
      + (u.note ? '<em>' + esc(u.note) + '</em>' : '')
      + (u.by ? '<u>操作人：' + esc(u.by) + '</u>' : '')
      + '</div></li>';
  }).join('') : '<li class="none">暂无使用记录</li>';

  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
    + '<title>' + esc(dev.hostname || '设备信息') + ' · IT资产</title>'
    + '<style>'
    + '*{box-sizing:border-box}'
    + 'body{margin:0;background:#eef2f8;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#0f172a;padding:0 0 28px;-webkit-text-size-adjust:100%}'
    + '.wrap{max-width:640px;margin:0 auto}'
    + '.hero{background:linear-gradient(150deg,#1d4ed8,#2563eb 55%,#3b82f6);color:#fff;padding:22px 18px 26px;border-radius:0 0 22px 22px}'
    + '.brand{font-size:11.5px;opacity:.85;letter-spacing:.3px;line-height:1.5}'
    + '.hero h1{margin:10px 0 8px;font-size:22px;line-height:1.25;word-break:break-all}'
    + '.tags{display:flex;gap:6px;flex-wrap:wrap}'
    + '.tag{font-size:11px;padding:3px 8px;border-radius:6px;background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.22)}'
    + '.tag.on{background:rgba(34,197,94,.28);border-color:rgba(134,239,172,.5)}'
    + '.tag.off{background:rgba(15,23,42,.18)}'
    + '.card{background:#fff;margin:12px;border-radius:16px;padding:16px 16px 6px;box-shadow:0 6px 24px -16px rgba(15,23,42,.28)}'
    + '.owner{margin:-14px 12px 0;background:#fff;border-radius:16px;padding:16px;box-shadow:0 8px 28px -14px rgba(37,99,235,.5);border:1px solid #dbeafe}'
    + '.owner .lb{font-size:11.5px;color:#64748b;letter-spacing:.4px}'
    + '.owner .nm{font-size:26px;font-weight:700;margin:6px 0 4px;color:#0f172a}'
    + '.owner .sub{font-size:12.5px;color:#64748b}'
    + 'h2{font-size:13px;margin:0 0 10px;color:#334155;letter-spacing:.3px;display:flex;align-items:center;gap:6px}'
    + 'h2:before{content:"";width:3px;height:13px;border-radius:2px;background:#2563eb;display:inline-block}'
    + '.row{display:flex;gap:12px;padding:9px 0;border-bottom:1px dashed #eef2f8;font-size:13px}'
    + '.row:last-child{border-bottom:0}'
    + '.row .k{color:#7c8798;flex:0 0 82px}'
    + '.row .v{color:#1e293b;flex:1;word-break:break-all;line-height:1.55}'
    + '.sub{font-size:11.5px;color:#94a3b8;margin:0 0 8px;letter-spacing:.3px;padding-top:12px;border-top:1px solid #f1f5f9}'
    + '.sub:first-child{padding-top:2px;border-top:0}'
    + '.item{background:#f8fafc;border-radius:10px;padding:2px 10px 2px;margin-bottom:9px}'
    + '.it{font-size:12.5px;font-weight:600;color:#334155;padding:8px 0 2px;word-break:break-all;line-height:1.45}'
    + '.item .row{border-bottom:1px dashed #e8eef7;font-size:12.5px;padding:7px 0}'
    + '.item .row .k{flex:0 0 66px;font-size:12px}'
    + '.mrow{display:flex;align-items:center;gap:10px;padding:9px 0 2px}'
    + '.mk{flex:0 0 66px;font-size:12.5px;color:#7c8798}'
    + '.mb{flex:1;height:6px;background:#eef2f8;border-radius:99px;overflow:hidden;display:block}'
    + '.mb i{display:block;height:100%;background:#2563eb;border-radius:99px}'
    + '.mb i.md{background:#f59e0b}'
    + '.mb i.hi{background:#ef4444}'
    + '.mv{flex:0 0 38px;text-align:right;font-size:12.5px;color:#334155;font-variant-numeric:tabular-nums}'
    + '.mex{font-size:11px;color:#94a3b8;padding:0 0 8px 76px;margin-top:-2px}'
    + '.vol{padding:9px 0;border-bottom:1px dashed #eef2f8}'
    + '.vol:last-child{border-bottom:0}'
    + '.vol-top{display:flex;align-items:baseline;gap:8px;font-size:12.5px;margin-bottom:6px}'
    + '.vol-top b{color:#1e293b;flex:0 0 auto}'
    + '.vol-top span{color:#94a3b8;font-size:11.5px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
    + '.vol-top em{font-style:normal;color:#64748b;font-size:11px;font-variant-numeric:tabular-nums;flex:0 0 auto}'
    + 'ul.tl{list-style:none;margin:0;padding:0 0 8px}'
    + 'ul.tl li{display:flex;gap:10px;padding:9px 0;border-bottom:1px dashed #eef2f8}'
    + 'ul.tl li:last-child{border-bottom:0}'
    + 'ul.tl .t{flex:0 0 92px;font-size:11.5px;color:#94a3b8;padding-top:2px;font-variant-numeric:tabular-nums}'
    + 'ul.tl .b{flex:1;font-size:13px;line-height:1.6}'
    + 'ul.tl .act{display:inline-block;font-size:10.5px;padding:1px 6px;border-radius:4px;margin-right:7px;background:#eef2ff;color:#2563eb;vertical-align:1px}'
    + 'ul.tl .act.assign{background:#ecfdf5;color:#059669}'
    + 'ul.tl .act.return{background:#fef3c7;color:#b45309}'
    + 'ul.tl .ar{color:#94a3b8;margin:0 3px}'
    + 'ul.tl i{display:block;font-style:normal;font-size:11.5px;color:#94a3b8;margin-top:2px}'
    + 'ul.tl em{display:block;font-style:normal;font-size:12px;color:#64748b;margin-top:3px;background:#f8fafc;border-radius:6px;padding:5px 8px}'
    + 'ul.tl u{display:block;text-decoration:none;font-size:11px;color:#b6c0cd;margin-top:3px}'
    + 'ul.tl li.none{justify-content:center;color:#9aa6b6;font-size:12.5px;padding:18px 0}'
    + '.foot{text-align:center;font-size:11px;color:#94a3b8;padding:14px 16px 0;line-height:1.8}'
    + '</style></head><body><div class="wrap">'
    + '<div class="hero"><div class="brand">' + esc(config.title) + '</div>'
    + '<h1>' + esc(dev.hostname || '未命名设备') + '</h1>'
    + '<div class="tags"><span class="tag">' + esc(typeText || '设备') + '</span>'
    + '<span class="tag ' + (online ? 'on' : 'off') + '">' + (dev.manual ? '台账登记' : (online ? '在线' : '离线')) + '</span>'
    + '<span class="tag">' + esc(asset.status || '在用') + '</span>'
    + (asset.assetNo ? '<span class="tag">' + esc(asset.assetNo) + '</span>' : '') + '</div></div>'
    + '<div class="owner"><div class="lb">当前使用人</div>'
    + '<div class="nm">' + esc(asset.owner || '未分配') + '</div>'
    + '<div class="sub">' + esc([asset.department, asset.location].filter(Boolean).join(' · ') || '部门 / 位置未填写') + '</div></div>'
    + out.join('')
    + '<div class="card"><h2>使用与流转记录</h2><ul class="tl">' + timeline + '</ul></div>'
    + '<div class="foot">数据来自 ' + esc(config.title) + '<br>硬件信息更新于 ' + esc(fmtTime(dev.hardwareUpdatedAt || dev.lastSeen || dev.createdAt)) + '</div>'
    + '</div></body></html>';
}


function renderNotice(title, msg) {
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + esc(title) + '</title><style>body{margin:0;background:#f6f8fb;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;'
    + 'display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px}'
    + '.box{background:#fff;border-radius:16px;padding:32px 24px;max-width:360px;text-align:center;box-shadow:0 8px 30px -12px rgba(15,23,42,.18)}'
    + 'h1{font-size:17px;margin:0 0 10px;color:#0f172a}p{margin:0;font-size:13.5px;color:#64748b;line-height:1.7}</style></head>'
    + '<body><div class="box"><h1>' + esc(title) + '</h1><p>' + esc(msg) + '</p></div></body></html>';
}

  return { lanAddress, publicBase, ensurePublicToken, renderNotice, renderPublicPage };
};
