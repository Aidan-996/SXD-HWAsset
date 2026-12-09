'use strict';
/**
 * 服务端启动入口：配置 → 数据库/存储 → 鉴权中间件 → 应用组装 → 监听。
 * 业务接口按域拆在 routes/，数据访问在 db/。
 */
const path = require('path');
const os = require('os');

const createConfig = require('./config');
const { Store, ONLINE_TIMEOUT_MS } = require('./store');
const { Aux } = require('./auxdata');
const createAuth = require('./middleware/auth');
const createApp = require('./app');
const runtime = require('./runtime');
const { init: initLog, logLine } = require('./lib/log');

const ROOT = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(ROOT, 'frontend');

const { config, CONFIG_FILE, DIRS, DATA_DIR, saveConfigFile, resolveDir } = createConfig(ROOT);
const store = new Store(DATA_DIR);
const aux = new Aux(DATA_DIR);
aux.ensureBootstrap(config.password);
const VERSION = '5.0.0';
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';

initLog(path.join(DIRS.logs, 'server.log'));

function flush() {
  try { store.saveNow(); aux.saveNow(); } catch (_) {}
}

function shutdown(code) {
  try { store.saveNow(); aux.saveNow(); } catch (_) {}
  try { require('./db').close(); } catch (_) {}
  process.exit(code || 0);
}

const auth = createAuth({ aux, config, TRUST_PROXY });
const { server, alertMod } = createApp({
  config, store, aux, DIRS, ROOT, PUBLIC_DIR, VERSION, TRUST_PROXY,
  auth, saveConfigFile, resolveDir, ONLINE_TIMEOUT_MS, shutdown, flush,
});
runtime.alertMod = alertMod;

process.on('uncaughtException', (e) => { logLine('未捕获异常：' + ((e && e.stack) || e)); });
process.on('unhandledRejection', (e) => { logLine('未处理的 Promise 拒绝：' + ((e && e.stack) || e)); });

const PORT = Number(process.env.PORT) || config.port || 8899;
/* 默认 0.0.0.0（采集端需从内网访问）；套本机反代后可用 HOST=127.0.0.1 限制来源 */
const BIND_HOST = process.env.HOST || '0.0.0.0';

const onListening = () => {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const n of nets[name] || []) {
      if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
    }
  }
  console.log('');
  console.log('  ' + config.title);
  console.log('  ------------------------------------------');
  console.log('  本机访问 : http://localhost:' + PORT);
  ips.forEach((ip) => console.log('  局域网   : http://' + ip + ':' + PORT + '   (手机连同一 WiFi 即可)'));
  console.log('  初始/重置密码 : ' + (config.password || '（未设置）') + '   ← 改过密码后这里仍是旧值，以实际登录为准');
  console.log('  采集密钥 : ' + config.agentToken);
  console.log('  数据库   : ' + store.file);
  console.log('');
  logLine('服务已启动：http://' + (ips[0] || 'localhost') + ':' + PORT);
};

let listenTries = 0;
function bootListen() {
  listenTries += 1;
  server.listen(PORT, BIND_HOST, onListening);
}
server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE' && listenTries <= 20) {
    logLine('端口 ' + PORT + ' 被占用，3 秒后重试（第 ' + listenTries + ' 次）');
    setTimeout(() => { try { server.close(); } catch (_) {} bootListen(); }, 3000);
  } else {
    logLine('服务启动失败：' + ((err && err.message) || err));
    process.exit(1);
  }
});
bootListen();

process.on('SIGINT', () => { console.log('\n数据已保存，服务已停止。'); shutdown(0); });
process.on('SIGTERM', () => { console.log('\n收到停止信号，数据已保存。'); shutdown(0); });

module.exports = { server };
