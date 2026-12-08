'use strict';
/* 测试用 Chrome 可执行文件路径。
 * 之前每个测试脚本都写死 C:/Program Files/...，导致非 Windows 机器上一条都跑不起来。
 * 现在优先读 CHROME_PATH，其次按平台猜默认安装位置。 */
const fs = require('fs');

const candidates = [
  process.env.CHROME_PATH,
  process.platform === 'win32' && 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  process.platform === 'win32' && 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  process.platform === 'darwin' && '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  process.platform === 'linux' && '/usr/bin/google-chrome',
  process.platform === 'linux' && '/usr/bin/chromium',
  process.platform === 'linux' && '/usr/bin/chromium-browser',
].filter(Boolean);

const found = candidates.find((p) => {
  try { return fs.existsSync(p); } catch (_) { return false; }
});

if (!found) {
  console.warn('[chrome] 未找到 Chrome，请设置环境变量 CHROME_PATH 指向浏览器可执行文件');
}

module.exports = found || candidates[0] || '';
