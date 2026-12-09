'use strict';
module.exports = function mount(ctx) {
  const {
    app, fs, crypto, config, store, aux, ROLES, ACTIONS, PERMS, ROLE_PERMS, permsOf, hasPerm,
    requireAuth, requireWrite, requireRole, requirePerm, audit, summarize, txt, toGB, fmtTime,
    publicUser, broadcast, pushUsage, goodSerial, nextAssetNo, findDeviceByCode,
    parseScanCode, typeFromVendor, devicePrefill, itemSnapshot, csvCell,
  } = ctx;

/* ---------------------------- 扫码识别 ---------------------------- */

/** 扫一扫：先查台账是否已有这台机器，再解析条码 */
app.get('/api/scan/resolve', requireAuth, (req, res) => {
  const raw = String(req.query.code || '').trim();
  if (!raw) return res.status(400).json({ ok: false, error: '缺少扫码内容' });
  const dev = findDeviceByCode(raw);
  if (dev) {
    return res.json({
      ok: true,
      matched: true,
      device: summarize(dev),
      prefill: devicePrefill(dev),
      parsed: parseScanCode(raw),
      message: '该设备已在台账中：' + dev.hostname,
    });
  }
  const parsed = parseScanCode(raw);
  // 解析出序列号后，再按序列号找一次（条码里带 SN 但格式更复杂的情况）
  let bySerial = null;
  if (parsed.serial) {
    const found = Object.values(store.devices).find((d) => goodSerial(d).toLowerCase() === parsed.serial.toLowerCase());
    if (found) bySerial = found;
  }
  if (bySerial) {
    return res.json({
      ok: true, matched: true, device: summarize(bySerial), prefill: devicePrefill(bySerial),
      parsed, message: '按序列号匹配到台账中的设备：' + bySerial.hostname,
    });
  }
  const guess = {
    hostname: '',
    brand: parsed.brand || '',
    model: parsed.model || '',
    serial: parsed.serial || '',
    type: typeFromVendor(parsed.model + ' ' + parsed.brand),
    assetNo: '',
    status: '闲置',
  };
  res.json({
    ok: true, matched: false, parsed, prefill: guess,
    message: parsed.serial ? '已识别序列号 ' + parsed.serial : '未能自动识别，请手动填写',
  });
});

/** 扫码入库：建档（brand/model/serial 来自扫码或采集端已上报的硬件） */
app.post('/api/stockin', requirePerm('device.import'), (req, res) => {
  const b = req.body || {};
  const hostname = txt(b.hostname, 60) || ('未命名设备-' + String(Date.now()).slice(-6));
  const assetNo = txt(b.assetNo, 40) || nextAssetNo();
  const id = 'manual-' + crypto.randomBytes(6).toString('hex');
  const now = Date.now();

  const brand = txt(b.brand, 60);
  const model = txt(b.model, 80);
  const serial = txt(b.serial, 60);
  const device = {
    id,
    hostname,
    manual: true,
    createdAt: now,
    lastSeen: 0,
    hardware: {
      system: {
        manufacturer: brand,
        model: model || [brand, model].filter(Boolean).join(' '),
        serial,
        uuid: '',
        pcType: '',
        pcTypeText: txt(b.type, 20),
      },
      cpu: { model: txt(b.cpu, 120), cores: 0, threads: 0, mhz: 0, socket: '' },
      memory: { total: toGB(Number(b.memGB) || 0), slots: [], type: txt(b.memType, 20), speed: 0 },
      disks: Number(b.diskGB) > 0
        ? [{ model: '', size: toGB(Number(b.diskGB)), serial: '', interface: '', media: txt(b.diskType, 20) }]
        : [],
      volumes: [], gpu: [], motherboard: {}, bios: {}, network: [], monitors: [],
    },
    metrics: {},
    asset: {
      owner: txt(b.owner, 40),
      department: txt(b.department, 40),
      assetNo,
      status: txt(b.status, 20) || '闲置',
      location: txt(b.location, 80),
      phone: txt(b.phone, 30),
      type: txt(b.type, 20),
      notes: txt(b.notes, 500),
    },
    reportCount: 0,
    source: 'scan',
    scannedCode: txt(b.scanCode, 200),
  };
  store.devices[id] = device;
  store.save();
  const summary = summarize(device);
  broadcast({ type: 'update', device: summary });
  audit(req, 'stockin', { type: 'device', id, name: hostname },
    '扫码入库：' + [brand, model].filter(Boolean).join(' ') + (serial ? ' / SN ' + serial : '') + ' / 资产编号 ' + assetNo);
  res.json({ ok: true, device: summary, assetNo });
});
};
