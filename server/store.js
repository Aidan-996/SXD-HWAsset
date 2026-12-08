'use strict';
/**
 * 极简持久化存储：设备档案存 JSON 文件，实时指标只保留内存环形缓冲。
 * 不依赖任何原生模块，拷到任何机器都能直接跑。
 */
const fs = require('fs');
const path = require('path');

const HISTORY_LEN = 180;          // 每台设备保留的实时采样点数
const ONLINE_TIMEOUT_MS = 360000; // 5 分钟心跳 + 1 分钟宽限，超过即判离线

class Store {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'devices.json');
    // 无原型对象：设备 ID 是外部输入且直接当键用，普通 {} 上写 "__proto__" 会变成改原型而不是加属性
    this.data = { devices: Object.create(null) };
    this.history = new Map();   // id -> [{t, cpu, mem, disks}]
    this._timer = null;
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (raw && typeof raw === 'object' && raw.devices) {
          const devs = Object.create(null);
          for (const k of Object.keys(raw.devices)) devs[k] = raw.devices[k];
          this.data = raw;
          this.data.devices = devs;
        }
      }
    } catch (e) {
      console.error('[store] 读取数据文件失败，使用空库:', e.message);
      try {
        fs.copyFileSync(this.file, this.file + '.broken-' + Date.now());
      } catch (_) {}
    }
  }

  /** 合并式落盘，2 秒内的多次变更只写一次 */
  save() {
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      const tmp = this.file + '.tmp';
      try {
        fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
        fs.renameSync(tmp, this.file);
      } catch (e) {
        console.error('[store] 写入失败:', e.message);
      }
    }, 2000);
  }

  saveNow() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  get devices() {
    return this.data.devices;
  }

  get(id) {
    const key = String(id || '');
    return Object.prototype.hasOwnProperty.call(this.data.devices, key) ? this.data.devices[key] : null;
  }

  /** 采集端上报：硬件清单覆盖更新，资产信息（使用人/部门等）保留人工填写优先 */
  upsert(report) {
    const now = Date.now();
    const id = String(report.id || '').trim();
    if (!/^[A-Za-z0-9_\-]{1,64}$/.test(id)) throw new Error('设备唯一标识 id 不合法');

    // 必须用 hasOwnProperty：直接 devices[id] 在 id 为 __proto__ / constructor 时会取到原型对象，
    // 后续赋值就变成了污染 Object.prototype（设备也不会出现在列表里，排查极其困难）。
    let dev = Object.prototype.hasOwnProperty.call(this.data.devices, id) ? this.data.devices[id] : null;
    const isNew = !dev;
    if (isNew) {
      dev = {
        id,
        createdAt: now,
        asset: {},
        hardware: {},
        metrics: {},
      };
      this.data.devices[id] = dev;
    }

    dev.hostname = report.hostname || dev.hostname || id;
    dev.ip = report.ip || dev.ip || '';
    dev.mac = report.mac || dev.mac || '';
    // 采集端偶尔取不到当前登录用户（锁屏 / 服务会话），不要因此把已有值清空
    dev.user = report.user || dev.user || '';
    dev.domain = report.domain || '';
    dev.os = report.os || dev.os || '';
    dev.osVersion = report.osVersion || dev.osVersion || '';
    dev.arch = report.arch || dev.arch || '';
    dev.agentVersion = report.agentVersion || dev.agentVersion || '';
    dev.lastSeen = now;
    dev.reportCount = (dev.reportCount || 0) + 1;

    if (report.hardware && Object.keys(report.hardware).length) {
      dev.hardware = report.hardware;
      dev.hardwareUpdatedAt = now;
    }
    if (report.metrics) {
      dev.metrics = report.metrics;
    }
    if (report.thermal && typeof report.thermal === 'object') {
      dev.thermal = report.thermal;
      dev.thermalAt = now;
    }

    this.pushHistory(id, report.metrics);
    this.save();
    return { device: dev, isNew };
  }

  pushHistory(id, m) {
    if (!m) return;
    let arr = this.history.get(id);
    if (!arr) { arr = []; this.history.set(id, arr); }
    arr.push({
      t: Date.now(),
      cpu: num(m.cpu),
      mem: num(m.memUsedPct),
      disk: num(m.diskUsedPct),
    });
    if (arr.length > HISTORY_LEN) arr.splice(0, arr.length - HISTORY_LEN);
  }

  getHistory(id) {
    return this.history.get(id) || [];
  }

  updateAsset(id, patch) {
    const dev = this.get(id);
    if (!dev) return null;
    dev.asset = Object.assign({}, dev.asset, patch);
    dev.assetUpdatedAt = Date.now();
    this.save();
    return dev;
  }

  remove(id) {
    if (!this.data.devices[id]) return false;
    delete this.data.devices[id];
    this.history.delete(id);
    this.save();
    return true;
  }

  isOnline(dev) {
    return !!dev && (Date.now() - (dev.lastSeen || 0)) < ONLINE_TIMEOUT_MS;
  }
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

module.exports = { Store, ONLINE_TIMEOUT_MS };
