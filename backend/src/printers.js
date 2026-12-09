'use strict';
/**
 * printers.js —— 打印机设备（柯美 bizhub C368 等）打印计数与月度统计
 *  ------------------------------------------------------------------
 *  · 打印机台账：名称 / IP / 型号 / 团体名 / 部门 / 位置
 *  · 实时读取：SNMP v2c 读取打印页数（黑白 / 彩色 / 总数 / 扫描数），可手动录入
 *  · 每日快照：自动定期采集留痕
 *  · 月度统计：每月 1 号自动归档上个月各打印机黑白 / 彩色打印量，可推送邮件
 *  存储：data/printers.json
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { snmpGet } = require('./snmp');
const repo = require('./db/repo');

/* 柯美 bizhub C368 系计数器 OID（含同系列 C308/C258/C458 实测通用） */
const KM_OIDS = {
  total:      '1.3.6.1.4.1.18334.1.1.1.5.7.2.1.1.0',    // 总计数
  copyBlack:  '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.1.1', // 复印-黑白
  printBlack: '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.1.2', // 打印-黑白
  copyColor:  '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.2.1', // 复印-彩色
  printColor: '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.2.2', // 打印-彩色
  scans:      '1.3.6.1.4.1.18334.1.1.1.5.7.2.1.5.0',     // 扫描数
  lifeCount:  '1.3.6.1.2.1.43.10.2.1.4.1.1',             // 标准打印机 MIB 总页数（兜底）
};
const OID_KEYS = Object.keys(KM_OIDS);

const MAX_SNAPS = 500; // 每台打印机保留的快照条数

module.exports = function mountPrinters(ctx) {
  const {
    app, config, store, aux,
    requireAuth, requirePerm, audit, broadcast, mailer,
  } = ctx;

  const csvCell = (v) => {
    const s = String(v === undefined || v === null ? '' : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };

  let db = repo.docGet('printers', { printers: [], counters: {}, monthly: {} });
  if (!Array.isArray(db.printers)) db.printers = [];
  if (!db.counters || typeof db.counters !== 'object') db.counters = {};
  if (!db.monthly || typeof db.monthly !== 'object') db.monthly = {};
  const save = () => { try { repo.docSet('printers', db); } catch (_) {} };

  const getPrinter = (id) => db.printers.find((p) => p.id === id) || null;
  const snapsOf = (id) => (db.counters[id] = db.counters[id] || []);

  /* ---------------------------- SNMP 读取 ---------------------------- */
  async function pollOne(p) {
    let vals = null;
    try {
      vals = await snmpGet(p.ip, p.community || 'public', OID_KEYS.map((k) => KM_OIDS[k]), Number(p.timeoutMs) || 1500, Number(p.port) || 161);
    } catch (_) {}
    if (!vals || !Object.keys(vals).length) return { ok: false, error: '无法连接打印机（请检查 IP / SNMP 团体名，打印机需开启 SNMP）' };

    const num = (k) => {
      const v = vals[KM_OIDS[k]];
      return Number.isFinite(v) && v > 0 ? v : 0;
    };
    let total = num('total') || num('lifeCount');
    let bw = num('copyBlack') + num('printBlack');
    let color = num('copyColor') + num('printColor');
    const scans = num('scans');
    // 黑白+彩色 与总数不一致时，以 KM 总计数为准，黑白补差
    if (total && bw + color && bw + color !== total && bw + color < total) bw = total - color;
    if (!total && bw + color) total = bw + color;
    const snap = {
      ts: Date.now(),
      date: new Date().toISOString().slice(0, 10),
      total, bw, color, scans,
      source: 'snmp',
    };
    const arr = snapsOf(p.id);
    arr.push(snap);
    if (arr.length > MAX_SNAPS) db.counters[p.id] = arr.slice(-MAX_SNAPS);
    save();
    return { ok: true, snapshot: snap, detail: vals };
  }

  /* ---------------------------- 月度统计 ---------------------------- */
  function monthRange(ym) {
    const [y, m] = ym.split('-').map(Number);
    const start = new Date(y, m - 1, 1).getTime();
    const end = new Date(y, m, 1).getTime();
    return { start, end };
  }
  const prevMonth = (ym) => {
    const [y, m] = ym.split('-').map(Number);
    return m === 1 ? (y - 1) + '-12' : y + '-' + String(m - 1).padStart(2, '0');
  };

  /** 某台打印机某月的用量：月内末次快照 - 基线快照（优先用上月末尾，否则用月内首次） */
  function monthUsage(pid, ym) {
    const arr = (db.counters[pid] || []).slice().sort((a, b) => a.ts - b.ts);
    const { start, end } = monthRange(ym);
    const inMonth = arr.filter((s) => s.ts >= start && s.ts < end);
    if (!inMonth.length) return null;
    const before = arr.filter((s) => s.ts < start);
    const partial = !before.length; // 月初没有基线，从月内第一次读数起算，数据不全
    const base = before.length ? before[before.length - 1] : inMonth[0];
    const last = inMonth[inMonth.length - 1];
    const dif = (a, x) => (x > a ? x - a : x); // 计数器被清零（换机器）则取当前值
    const bw = dif(base.bw, last.bw);
    const color = dif(base.color, last.color);
    return {
      bw, color,
      total: base.total ? dif(base.total, last.total) : bw + color,
      scans: dif(base.scans || 0, last.scans || 0),
      from: base.ts, to: last.ts,
      partial,
    };
  }

  function buildMonthRows(ym) {
    return db.printers.map((p) => {
      const u = monthUsage(p.id, ym);
      return {
        printerId: p.id,
        name: p.name, model: p.model || '柯美 bizhub C368', ip: p.ip,
        department: p.department || '', location: p.location || '',
        bw: u ? u.bw : null,
        color: u ? u.color : null,
        total: u ? u.total : null,
        scans: u ? u.scans : null,
        partial: !!(u && u.partial),
      };
    });
  }

  /** 每月 1 号自动归档上个月统计；错过（如 1 号没开机）开机后自动补归档 */
  function archiveMonthly(force) {
    const now = new Date();
    const ym = prevMonth(now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0'));
    if (db.monthly[ym] && !force) return null;
    const rows = buildMonthRows(ym);
    const sum = rows.reduce((a, r) => ({
      bw: a.bw + (r.bw || 0),
      color: a.color + (r.color || 0),
      total: a.total + (r.total || 0),
    }), { bw: 0, color: 0, total: 0 });
    const report = { closedAt: Date.now(), rows, sum };
    db.monthly[ym] = report;
    save();
    broadcast({ type: 'printer-monthly', ym });
    try {
      aux.addLog({ userId: 'system', username: 'system', name: '系统', role: 'admin',
        action: 'printer_monthly', targetType: 'printer', targetId: ym, targetName: ym + ' 打印月报',
        detail: '归档 ' + ym + ' 打印统计：黑白 ' + sum.bw + ' 页 / 彩色 ' + sum.color + ' 页 / 合计 ' + sum.total + ' 页', ip: '' });
    } catch (_) {}
    // 邮件推送
    const smtp = config.smtp || {};
    if (smtp.enabled && smtp.alertMail !== false && (smtp.to || []).length) {
      const tr = rows.map((r) => '<tr><td style="padding:6px 10px;border:1px solid #e2e8f0">' + r.name + '</td>'
        + '<td style="padding:6px 10px;border:1px solid #e2e8f0;text-align:right">' + (r.bw === null ? '无数据' : r.bw) + '</td>'
        + '<td style="padding:6px 10px;border:1px solid #e2e8f0;text-align:right">' + (r.color === null ? '无数据' : r.color) + '</td>'
        + '<td style="padding:6px 10px;border:1px solid #e2e8f0;text-align:right">' + (r.total === null ? '无数据' : r.total) + '</td></tr>').join('');
      mailer.sendMail(smtp, {
        subject: '【打印月报】' + ym + ' 打印量统计（黑白 ' + sum.bw + ' / 彩色 ' + sum.color + '）',
        html: '<div style="font-family:sans-serif;font-size:14px"><p>' + ym + ' 各打印机打印量已自动统计：</p>'
          + '<table style="border-collapse:collapse;font-size:13px"><tr>'
          + '<th style="padding:6px 10px;border:1px solid #e2e8f0;background:#f1f5f9">打印机</th>'
          + '<th style="padding:6px 10px;border:1px solid #e2e8f0;background:#f1f5f9">黑白(页)</th>'
          + '<th style="padding:6px 10px;border:1px solid #e2e8f0;background:#f1f5f9">彩色(页)</th>'
          + '<th style="padding:6px 10px;border:1px solid #e2e8f0;background:#f1f5f9">合计(页)</th></tr>' + tr
          + '<tr><td style="padding:6px 10px;border:1px solid #e2e8f0;font-weight:700">合计</td>'
          + '<td style="padding:6px 10px;border:1px solid #e2e8f0;text-align:right;font-weight:700">' + sum.bw + '</td>'
          + '<td style="padding:6px 10px;border:1px solid #e2e8f0;text-align:right;font-weight:700">' + sum.color + '</td>'
          + '<td style="padding:6px 10px;border:1px solid #e2e8f0;text-align:right;font-weight:700">' + sum.total + '</td></tr></table>'
          + '<p style="color:#64748b;font-size:12px">由 IT 电脑硬件资产管理系统自动统计发送。</p></div>',
      });
    }
    return report;
  }

  /* 定时任务：每 10 分钟检查一次（每日快照 + 月度归档） */
  async function autoPollAll() {
    for (const p of db.printers) {
      if (!p.ip || p.autoPoll === false) continue;
      try { await pollOne(p); } catch (_) {}
    }
  }
  let lastSnapDay = new Date().toISOString().slice(0, 10);
  setTimeout(() => {
    if (!db.printers.length) return;
    autoPollAll();
    archiveMonthly(false);
  }, 20000);
  setInterval(() => {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== lastSnapDay) { lastSnapDay = today; autoPollAll(); } // 每天首个检查点全量采集
    else if (db.printers.length && new Date().getHours() >= 8 && new Date().getHours() <= 21) {
      // 工作时段每 10 分钟顺带快照，保证月度边界有数据
      autoPollAll();
    }
    archiveMonthly(false);
  }, 10 * 60 * 1000);

  /* ---------------------------- API ---------------------------- */
  app.get('/api/printers', requirePerm('printer.view'), (req, res) => {
    const rows = db.printers.map((p) => {
      const arr = snapsOf(p.id);
      const latest = arr.length ? arr[arr.length - 1] : null;
      return Object.assign({}, p, {
        latest,
        reachable: !!(latest && Date.now() - latest.ts < 30 * 60 * 1000 && latest.source === 'snmp'),
      });
    });
    res.json({ ok: true, rows });
  });

  app.post('/api/printers', requirePerm('printer.manage'), (req, res) => {
    const b = req.body || {};
    if (!b.name) return res.status(400).json({ ok: false, error: '请填写打印机名称' });
    if (!b.ip) return res.status(400).json({ ok: false, error: '请填写打印机 IP 地址' });
    const row = {
      id: 'pr-' + crypto.randomBytes(6).toString('hex'),
      name: String(b.name).slice(0, 60),
      model: String(b.model || '柯美 bizhub C368').slice(0, 60),
      ip: String(b.ip).trim().slice(0, 60),
      community: String(b.community || 'public').slice(0, 40),
      port: Number(b.port) || 161,
      department: String(b.department || '').slice(0, 40),
      location: String(b.location || '').slice(0, 60),
      note: String(b.note || '').slice(0, 200),
      createdAt: Date.now(),
    };
    db.printers.push(row);
    save();
    audit(req, 'printer_create', { type: 'printer', id: row.id, name: row.name }, '新增打印机 ' + row.name + '（' + row.ip + '）');
    res.json({ ok: true, row });
  });

  app.patch('/api/printers/:id', requirePerm('printer.manage'), (req, res) => {
    const p = getPrinter(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: '打印机不存在' });
    const fields = ['name', 'model', 'ip', 'community', 'department', 'location', 'note'];
    for (const k of fields) if ((req.body || {})[k] !== undefined) p[k] = String(req.body[k]).slice(0, 200);
    save();
    audit(req, 'printer_update', { type: 'printer', id: p.id, name: p.name }, '修改打印机 ' + p.name);
    res.json({ ok: true, row: p });
  });

  app.delete('/api/printers/:id', requirePerm('printer.manage'), (req, res) => {
    const p = getPrinter(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: '打印机不存在' });
    db.printers = db.printers.filter((x) => x.id !== p.id);
    delete db.counters[p.id];
    save();
    audit(req, 'printer_delete', { type: 'printer', id: p.id, name: p.name }, '删除打印机 ' + p.name);
    res.json({ ok: true });
  });

  /* 立即读取一台 */
  app.post('/api/printers/:id/poll', requirePerm('printer.manage'), async (req, res) => {
    const p = getPrinter(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: '打印机不存在' });
    try {
      const r = await pollOne(p);
      audit(req, 'printer_poll', { type: 'printer', id: p.id, name: p.name }, '读取打印计数 ' + p.name);
      if (!r.ok) return res.status(502).json({ ok: false, error: r.error });
      res.json({ ok: true, snapshot: r.snapshot });
    } catch (e) {
      res.status(502).json({ ok: false, error: e.message });
    }
  });

  /* 全部读取 */
  app.post('/api/printers/poll-all', requirePerm('printer.manage'), async (req, res) => {
    const results = [];
    for (const p of db.printers) {
      try {
        const r = await pollOne(p);
        results.push({ id: p.id, name: p.name, ok: r.ok, error: r.error, snapshot: r.snapshot });
      } catch (e) {
        results.push({ id: p.id, name: p.name, ok: false, error: e.message });
      }
    }
    audit(req, 'printer_poll', { type: 'printer', id: 'all', name: '全部打印机' }, '批量读取打印计数');
    res.json({ ok: true, results });
  });

  /* 手动录入计数（打印机面板抄数，SNMP 不通时兜底） */
  app.post('/api/printers/:id/manual', requirePerm('printer.manage'), (req, res) => {
    const p = getPrinter(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: '打印机不存在' });
    const b = req.body || {};
    const total = Math.max(0, Number(b.total) || 0);
    const bw = Math.max(0, Number(b.bw) || 0);
    const color = Math.max(0, Number(b.color) || 0);
    if (!total && !bw && !color) return res.status(400).json({ ok: false, error: '请至少填写一个计数' });
    const arr = snapsOf(p.id);
    arr.push({ ts: Date.now(), date: new Date().toISOString().slice(0, 10), total, bw, color, scans: 0, source: 'manual', by: (req.user && req.user.name) || '' });
    if (arr.length > MAX_SNAPS) db.counters[p.id] = arr.slice(-MAX_SNAPS);
    save();
    audit(req, 'printer_manual', { type: 'printer', id: p.id, name: p.name }, '手动录入打印计数 ' + p.name + '（黑白 ' + bw + ' / 彩色 ' + color + '）');
    res.json({ ok: true });
  });

  /* 月度统计：?ym=YYYY-MM，缺省当前月（实时） */
  app.get('/api/printers/monthly', requirePerm('printer.view'), (req, res) => {
    const now = new Date();
    const curYm = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    const ym = String(req.query.ym || curYm);
    if (!/^\d{4}-\d{2}$/.test(ym)) return res.status(400).json({ ok: false, error: '月份格式错误' });
    if (db.monthly[ym]) return res.json({ ok: true, ym, rows: db.monthly[ym].rows, sum: db.monthly[ym].sum, archived: true });
    const rows = buildMonthRows(ym);
    const sum = rows.reduce((a, r) => ({ bw: a.bw + (r.bw || 0), color: a.color + (r.color || 0), total: a.total + (r.total || 0) }), { bw: 0, color: 0, total: 0 });
    res.json({ ok: true, ym, rows, sum, archived: false });
  });

  /* 可选月份列表 */
  app.get('/api/printers/months', requirePerm('printer.view'), (req, res) => {
    const now = new Date();
    const list = [now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0')];
    const [y, m] = list[0].split('-').map(Number);
    for (let i = 1; i < 12; i++) {
      const d = new Date(y, m - 1 - i, 1);
      list.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'));
    }
    res.json({ ok: true, months: list, archived: Object.keys(db.monthly) });
  });

  /* 月报导出 */
  app.get('/api/printers/monthly/export', requirePerm('printer.view'), (req, res) => {
    const now = new Date();
    const curYm = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    const ym = String(req.query.ym || curYm);
    const report = db.monthly[ym];
    const rows = report ? report.rows : buildMonthRows(ym);
    const sum = report ? report.sum : rows.reduce((a, r) => ({ bw: a.bw + (r.bw || 0), color: a.color + (r.color || 0), total: a.total + (r.total || 0) }), { bw: 0, color: 0, total: 0 });
    const lines = [['月份', '打印机', '型号', 'IP地址', '部门', '位置', '黑白(页)', '彩色(页)', '合计(页)', '扫描(页)'].join(',')];
    for (const r of rows) {
      lines.push([ym, r.name, r.model, r.ip, r.department, r.location,
        r.bw === null ? '' : r.bw, r.color === null ? '' : r.color, r.total === null ? '' : r.total,
        r.scans === null ? '' : r.scans].map(csvCell).join(','));
    }
    lines.push([ym, '合计', '', '', '', '', sum.bw, sum.color, sum.total, ''].map(csvCell).join(','));
    audit(req, 'export', { type: 'printers' }, '导出 ' + ym + ' 打印月报');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="print-monthly-' + ym + '.csv"');
    res.send('\uFEFF' + lines.join('\r\n'));
  });

  /* 柯美 C368 耗材 12 件套一键建档 */
  const C368_PRESETS = [
    { cat: '碳粉', models: { 黑: 'TN-221K', 黄: 'TN-221Y', 红: 'TN-221M', 蓝: 'TN-221C' } },
    { cat: '显影仓', models: { 黑: 'DV-611K', 黄: 'DV-611Y', 红: 'DV-611M', 蓝: 'DV-611C' } },
    { cat: '套鼓', models: { 黑: 'DR-216K', 黄: 'DR-216Y', 红: 'DR-216M', 蓝: 'DR-216C' } },
  ];
  app.post('/api/consumables/preset-c368', requirePerm('printer.manage'), (req, res) => {
    const created = [];
    const existing = new Set(aux.listConsumables().map((c) => (c.category || '') + '|' + (c.color || '') + '|' + c.name));
    for (const g of C368_PRESETS) {
      for (const [color, model] of Object.entries(g.models)) {
        const name = '柯美C368 ' + g.cat + '-' + color;
        if (existing.has(g.cat + '|' + color + '|' + name)) continue;
        const row = aux.createConsumable({
          name, brand: '柯尼卡美能达', model, unit: '个',
          category: g.cat, color,
          warnQty: 1, price: 0, inDate: new Date().toISOString().slice(0, 10),
          note: 'bizhub C368 专用耗材',
        });
        created.push(row);
      }
    }
    audit(req, 'consumable_create', { type: 'consumable', id: 'preset', name: '柯美C368 耗材' }, '一键建立柯美C368耗材台账 × ' + created.length);
    res.json({ ok: true, created });
  });
};
