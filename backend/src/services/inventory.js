'use strict';
/** 扫码/条码识别与资产编号生成的共用逻辑 */
module.exports = function createInventory(deps) {
  const { store, aux } = deps;

function goodSerial(dev) {
  const s = (dev && dev.hardware && dev.hardware.system && dev.hardware.system.serial) || '';
  return s && !/^default string$/i.test(s) && !/^to be filled/i.test(s) ? s : '';
}

function nextAssetNo() {
  const year = new Date().getFullYear();
  aux.data.seq.assetNo[year] = (aux.data.seq.assetNo[year] || 0);
  aux.data.seq.assetNo[year] += 1;
  aux.save();
  return 'IT-' + year + '-' + String(aux.data.seq.assetNo[year]).padStart(4, '0');
}

function findDeviceByCode(raw) {
  const code = String(raw || '').trim();
  if (!code) return null;
  const m = /\/s\/([A-Za-z0-9_-]+)/.exec(code);
  if (m && store.get(m[1])) return store.get(m[1]);
  if (store.get(code)) return store.get(code);
  const low = code.toLowerCase();
  const lowMac = low.replace(/[^0-9a-f]/g, '');
  for (const dev of Object.values(store.devices)) {
    if (String((dev.asset && dev.asset.assetNo) || '').toLowerCase() === low) return dev;
    if (goodSerial(dev).toLowerCase() === low) return dev;
    if (String(dev.hostname || '').toLowerCase() === low) return dev;
    const dmac = String(dev.mac || '').toLowerCase().replace(/[^0-9a-f]/g, '');
    if (dmac && lowMac && dmac === lowMac) return dev;
  }
  return null;
}

const SCAN_BRANDS = [
  ['Dell', /dell|latitude|optiplex|precision|vostro|inspiron/i],
  ['HP', /hewlett|prodesk|elitedesk|elitebook|probook|compaq/i],
  ['Lenovo', /lenovo|thinkpad|thinkcentre|ideapad|thinkstation/i],
  ['ASUS', /asus|zenbook|vivobook|expertbook/i],
  ['Acer', /acer|aspire|travelmate|predator/i],
  ['Huawei', /huawei|matebook/i],
  ['Apple', /apple|macbook|imac|mac\s?mini/i],
  ['MSI', /msi|micro-?star/i],
  ['Samsung', /samsung/i],
  ['Toshiba', /toshiba|dynabook/i],
  ['Fujitsu', /fujitsu/i],
  ['Gigabyte', /gigabyte/i],
  ['Microsoft', /surface/i],
];

/** 解析条码/二维码内容：厂商序列号、GS1、键值对 */
function parseScanCode(text) {
  const raw = String(text || '').trim();
  const out = { raw, serial: '', model: '', brand: '', gtin: '', kind: 'unknown' };

  if (/^https?:\/\//i.test(raw)) {
    out.kind = 'url';
    return out;
  }

  // GS1-128：应用标识符 (21)=序列号，(01)=GTIN，(10)=批次，(S)=序列号
  const gs1 = /\(21\)([A-Z0-9\-_.]{4,32})/i.exec(raw) || /\(S\)([A-Z0-9\-_.]{4,32})/i.exec(raw);
  if (gs1) { out.serial = gs1[1]; out.kind = 'gs1'; }
  const gtin = /\(01\)(\d{12,14})/.exec(raw);
  if (gtin) out.gtin = gtin[1];

  // 键值对：S/N: XXX、SN=XXX、SERIAL NO: XXX、序列号：XXX、GS1 的 (S)XXX
  if (!out.serial) {
    const kv = /(?:s\s*\/?\s*n|sn|serial(?:\s*(?:no|number|#))?|序列号|产品序列号)\s*\)?\s*[:：=]?\s*([A-Z0-9][A-Z0-9\-_.]{4,31})/i.exec(raw);
    if (kv) { out.serial = kv[1]; out.kind = out.kind === 'unknown' ? 'kv' : out.kind; }
  }
  // 型号 / 料号 / P/N
  const mdl = /(?:p\s*\/\s*n|part\s*(?:no|number)|model(?:\s*(?:no|number))?|型号)\s*\)?\s*[:：=]?\s*([A-Z0-9][A-Z0-9\-_.\/ ]{2,39})/i.exec(raw);
  if (mdl) out.model = mdl[1].trim().replace(/\s{2,}/g, ' ').replace(/[\s\-_,;]+$/, '');
  const brandHit = SCAN_BRANDS.find((b) => b[1].test(raw));
  if (brandHit) out.brand = brandHit[0];
  if (!out.brand && out.model) {
    const byModel = SCAN_BRANDS.find((b) => b[1].test(out.model));
    if (byModel) out.brand = byModel[0];
  }

  // 联想 GS1 前缀 1S + 料号
  if (!out.model) {
    const len = /^1S([A-Z0-9]{6,20})$/i.exec(raw);
    if (len) { out.model = len[1]; out.brand = out.brand || 'Lenovo'; }
  }

  // 纯数字字母串：当作序列号（Dell 服务标签 7 位、HP 10 位等）
  if (!out.serial && /^[A-Z0-9][A-Z0-9\-_.]{5,31}$/i.test(raw)) {
    out.serial = raw;
    out.kind = out.kind === 'unknown' ? 'plain' : out.kind;
  }
  if (out.kind === 'unknown' && !out.serial && !out.model) out.kind = 'text';
  return out;
}

function typeFromVendor(name) {
  const t = String(name || '').toLowerCase();
  if (/thinkpad|latitude|elitebook|probook|matebook|macbook|notebook|laptop/i.test(t)) return '笔记本';
  if (/server|poweredge|proliant/i.test(t)) return '服务器';
  if (/thinkcentre|optiplex|prodesk|elitedesk|imac|一体/i.test(t)) return '台式机';
  return '';
}

function devicePrefill(dev) {
  const hw = dev.hardware || {};
  const sys = hw.system || {};
  const mem = hw.memory || {};
  const disks = hw.disks || [];
  return {
    deviceId: dev.id,
    hostname: dev.hostname || '',
    brand: sys.manufacturer || '',
    model: sys.model || '',
    serial: goodSerial(dev),
    type: (sys.pcTypeText || (dev.asset && dev.asset.type) || ''),
    cpu: (hw.cpu && hw.cpu.model) || '',
    memGB: mem.total ? Math.round(mem.total / 1073741824) : 0,
    diskGB: disks.length ? Math.round((Number(disks[0].size) || 0) / 1073741824) : 0,
    diskType: (disks[0] && disks[0].media) || '',
    assetNo: (dev.asset && dev.asset.assetNo) || '',
    department: (dev.asset && dev.asset.department) || '',
    location: (dev.asset && dev.asset.location) || '',
    owner: (dev.asset && dev.asset.owner) || '',
    status: (dev.asset && dev.asset.status) || '在用',
  };
}

function itemSnapshot(dev) {
  const hw = dev.hardware || {};
  const sys = hw.system || {};
  return {
    id: dev.id,
    hostname: dev.hostname || '',
    assetNo: (dev.asset && dev.asset.assetNo) || '',
    brand: sys.manufacturer || '',
    model: sys.model || '',
    serial: goodSerial(dev),
    type: (sys.pcTypeText || (dev.asset && dev.asset.type) || ''),
    owner: (dev.asset && dev.asset.owner) || '',
    department: (dev.asset && dev.asset.department) || '',
    location: (dev.asset && dev.asset.location) || '',
    mac: dev.mac || '',
  };
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

  return {
    goodSerial, nextAssetNo, findDeviceByCode, parseScanCode, typeFromVendor,
    devicePrefill, itemSnapshot, csvCell,
  };
};
