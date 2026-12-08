/* 300 台虚拟客户端压测：
   1) 心跳风暴：300 台同一秒内并发上报（最坏情况）
   2) 持续负载：模拟 300 台 / 5 分钟心跳 = 每秒 1 台，持续 20 秒
   统计延迟分布与服务端内存占用 */
const http = require('http');

const BASE = {
  host: process.env.TEST_HOST || '127.0.0.1',
  port: Number(process.env.TEST_PORT) || 8899,
  path: '/api/report',
};
// 默认值仅用于本地；对正式服务器压测请传 AGENT_TOKEN=<服务端 config.json 里的 agentToken>
const TOKEN = process.env.AGENT_TOKEN || 'da0e23b54e45662eae9e2d41a73c57c6';
const N = 300;

function mkPayload(i, cycle) {
  return JSON.stringify({
    id: 'loadtest-' + i,
    hostname: 'LOAD-PC-' + i,
    ip: '10.0.' + Math.floor(i / 250) + '.' + (i % 250 + 2),
    mac: '02:00:00:00:' + String(Math.floor(i / 256) + 10).padStart(2, '0') + ':' + String(i % 256).padStart(2, '0'),
    user: 'user' + i,
    department: '压测部',
    owner: '压测员' + i,
    os: 'Windows 10 专业版',
    agentVersion: '2.2.0',
    hardware: {
      system: { manufacturer: 'Dell Inc.', model: 'OptiPlex 7090', serial: 'S' + i, uuid: 'U' + i, pcType: 'desktop', pcTypeText: '台式机', chassisType: '3', hasBattery: false },
      cpu: { model: 'Intel Core i5-10500 CPU @ 3.10GHz', cores: 6, threads: 12, mhz: 3100, socket: 'U3E1', load: 20 },
      cpuTemp: 40 + (i % 10),
      memory: { total: 17179869184, type: 'DDR4', speed: 2666, slots: [
        { slot: 'DIMM0', size: 8589934592, type: 'DDR4', speed: 2666, manufacturer: 'Samsung', partNumber: 'M323R4GA3PB0-CWMOD', serial: 'SN' + i + 'A' },
        { slot: 'DIMM1', size: 8589934592, type: 'DDR4', speed: 2666, manufacturer: 'Samsung', partNumber: 'M323R4GA3PB0-CWMOD', serial: 'SN' + i + 'B' },
      ] },
      disks: [{ model: 'SAMSUNG PM9A1', size: 512110190592, serial: 'DSK' + i, interface: 'PCIe', media: '固态硬盘 SSD', health: '健康', smart: 'Healthy', temp: 38, powerOnHours: 1000 + i, wear: 3 }],
      volumes: [{ drive: 'C:', label: '', fs: 'NTFS', total: 512110190592, free: 256110190592 }],
      gpu: [{ name: 'Intel(R) UHD Graphics 630', vram: 1073741824, driver: '27.20.100.9168', resolution: '1920x1080' }],
      motherboard: { manufacturer: 'Dell Inc.', product: '0K240M', serial: 'MB' + i, version: 'A00' },
      bios: { vendor: 'Dell Inc.', version: '1.4.0', date: '2021-03-02' },
      network: [{ name: 'Intel Ethernet I219-LM', mac: '02:00:00:00:00:' + String(i % 256).padStart(2, '0'), ip: '10.0.0.' + (i % 250 + 2), gateway: '10.0.0.1', dhcp: true, speedMbps: 1000, link: true }],
      monitors: [],
    },
    metrics: { cpu: 20 + (i % 30), memUsedPct: 50 + (i % 20), diskUsedPct: 60, uptime: 86400, ts: Date.now() },
    _cycle: cycle,
  });
}

function report(payload) {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    const req = http.request({
      host: BASE.host, port: BASE.port, path: BASE.path, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agent-Token': TOKEN, 'Content-Length': Buffer.byteLength(payload) },
    }, (res) => {
      res.resume();
      res.on('end', () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        resolve({ ms, code: res.statusCode });
      });
    });
    req.on('error', (e) => resolve({ ms: -1, code: 0, err: e.message }));
    req.write(payload);
    req.end();
  });
}

function stats(list) {
  const ok = list.filter((x) => x.ms >= 0);
  const fail = list.length - ok.length;
  if (!ok.length) return { total: list.length, fail };
  const s = ok.map((x) => x.ms).sort((a, b) => a - b);
  return {
    total: list.length, fail,
    avg: Math.round(s.reduce((a, b) => a + b, 0) / s.length),
    p50: Math.round(s[Math.floor(s.length * 0.5)]),
    p95: Math.round(s[Math.floor(s.length * 0.95)]),
    p99: Math.round(s[Math.floor(s.length * 0.99)]),
    max: Math.round(s[s.length - 1]),
  };
}

async function burst(label, items) {
  const t0 = Date.now();
  const rs = await Promise.all(items.map((p) => report(p)));
  console.log(label, JSON.stringify(stats(rs)), '耗时', ((Date.now() - t0) / 1000).toFixed(1) + 's');
}

(async () => {
  console.log('== 预热：注册', N, '台虚拟设备 ==');
  await burst('预热 ', Array.from({ length: N }, (_, i) => mkPayload(i, 0)));

  await new Promise((r) => setTimeout(r, 3000));

  console.log('\n== 场景1：300 台同时并发上报（心跳风暴，最坏情况）==');
  await burst('风暴 ', Array.from({ length: N }, (_, i) => mkPayload(i, 1)));

  console.log('\n== 场景2：持续负载 每秒 10 台上报（相当于 3000 台的 5 分钟心跳强度）持续 15 秒 ==');
  const steady = [];
  const t0 = Date.now();
  let i = 0;
  while (Date.now() - t0 < 15000) {
    const batch = [];
    for (let k = 0; k < 10; k++) batch.push(mkPayload((i++ % N), 2));
    const rs = await Promise.all(batch.map((p) => report(p)));
    steady.push(...rs);
    await new Promise((r) => setTimeout(r, 1000 - (Date.now() - t0) % 1000));
  }
  console.log('持续 ', JSON.stringify(stats(steady)), '共', steady.length, '次上报');

  /* 服务端内存 */
  const mem = await new Promise((resolve) => {
    http.get({ host: '192.168.188.112', port: 8899, path: '/api/ping' }, (res) => {
      resolve(res.headers['x-process-uptime'] || '');
      res.resume();
    }).on('error', () => resolve('?'));
  });
  console.log('\n（服务端进程内存请看任务管理器 node.exe）');
  console.log('\n清理：删除压测设备...');
  let cleaned = 0;
  for (let k = 0; k < N; k += 20) {
    await Promise.all(Array.from({ length: 20 }, (_, j) => k + j).filter((j) => j < N).map((j) =>
      report(mkPayload(j, 99)).then(() => { cleaned++; })));
  }
  console.log('压测完成。压测设备仍在台账中（loadtest-*），可在网页端批量删除，或忽略（7天无上报不影响）。');
  process.exit(0);
})();
