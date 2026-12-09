'use strict';
/** 配置加载与存储路径（config.json 原子写 + .bak 恢复） */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = function createConfig(ROOT) {
/* ---------------------------- 配置 ---------------------------- */
const CONFIG_FILE = path.join(ROOT, 'config.json');
const config = { port: 8899, password: 'admin123', agentToken: '', title: '苏州首鑫达网络科技有限公司IT电脑硬件资产管理系统' };

/* 配置文件统一走这里写：临时文件 + rename 原子落盘，并保留上一份 .bak。
 * 以前是直接 writeFileSync，断电/强杀正好落在写一半时会留下半个 JSON；
 * 下次启动解析失败就静默回落到默认密码并重新生成 agentToken，导致全公司采集端 403。 */
function saveConfigFile() {
  const tmp = CONFIG_FILE + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2), 'utf8');
    try { if (fs.existsSync(CONFIG_FILE)) fs.copyFileSync(CONFIG_FILE, CONFIG_FILE + '.bak'); } catch (_) {}
    fs.renameSync(tmp, CONFIG_FILE);
    return true;
  } catch (e) {
    console.error('[config] 写入 config.json 失败：' + e.message);
    return false;
  }
}

if (fs.existsSync(CONFIG_FILE)) {
  try {
    Object.assign(config, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')));
  } catch (e) {
    console.error('[config] config.json 解析失败：' + e.message + '，尝试从 .bak 恢复');
    try { fs.copyFileSync(CONFIG_FILE, CONFIG_FILE + '.broken-' + Date.now()); } catch (_) {}
    try {
      Object.assign(config, JSON.parse(fs.readFileSync(CONFIG_FILE + '.bak', 'utf8')));
      console.error('[config] 已从 config.json.bak 恢复配置');
    } catch (_) {
      console.error('[config] .bak 也不可用，本次使用默认配置；采集端密钥会重新生成，需同步更新采集端');
    }
  }
}

/* ---------------------- 存储路径（可在设置里自定义） ----------------------
 * config.storage 里留空 = 用程序目录下的默认位置；
 * 支持绝对路径（D:\HwAsset\data）或相对程序目录的路径（storage\data）。 */
function resolveDir(value, fallback) {
  const s = String(value || '').trim();
  if (!s) return fallback;
  if (/^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('\\\\')) return path.normalize(s);
  return path.join(ROOT, s);
}
const STORAGE = config.storage || {};
const DATA_DIR = resolveDir(STORAGE.dataDir, path.join(ROOT, 'data'));
const LOGS_DIR = resolveDir(STORAGE.logsDir, path.join(ROOT, 'logs'));
const SCREENS_DIR = resolveDir(STORAGE.screensDir, path.join(DATA_DIR, 'screens'));
const ACTIVITY_DIR = resolveDir(STORAGE.activityDir, path.join(DATA_DIR, 'activity'));
const DIRS = { data: DATA_DIR, logs: LOGS_DIR, screens: SCREENS_DIR, activity: ACTIVITY_DIR };
for (const d of [DATA_DIR, LOGS_DIR, SCREENS_DIR, ACTIVITY_DIR]) {
  try { fs.mkdirSync(d, { recursive: true }); } catch (e) { console.error('无法创建目录 ' + d + '：' + e.message); }
}
let configDirty = false;
if (!config.agentToken) { config.agentToken = crypto.randomBytes(16).toString('hex'); configDirty = true; }
if (configDirty || !fs.existsSync(CONFIG_FILE)) {
  saveConfigFile();
}


  return { config, CONFIG_FILE, DIRS, DATA_DIR, LOGS_DIR, saveConfigFile, resolveDir };
};
