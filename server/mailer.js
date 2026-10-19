'use strict';
/**
 * mailer.js —— 极简 SMTP 邮件客户端（零依赖）
 * 支持隐式 TLS(465) / STARTTLS(587) / 明文(25)，AUTH LOGIN 登录。
 * 邮件队列串行发送，失败自动重试，避免阻塞业务。
 */
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');

function b64(s) { return Buffer.from(String(s), 'utf8').toString('base64'); }

/* 读取一行或多行 SMTP 响应（以 "250 " 空格结尾才算完成） */
function readResponse(sock, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('SMTP 响应超时'));
    }, timeoutMs || 15000);
    const onData = (d) => {
      buf += d.toString('utf8');
      // 响应必须以换行结束才算完整
      if (!/\r?\n$/.test(buf)) return;
      const body = buf.replace(/\r?\n$/, '');
      const lastLine = body.split(/\r?\n/).pop();
      if (/^\d{3}[ ]/.test(lastLine)) {
        cleanup();
        resolve({ code: parseInt(lastLine.slice(0, 3), 10), text: body });
      }
    };
    const onErr = (e) => { cleanup(); reject(e); };
    const onClose = () => { cleanup(); reject(new Error('SMTP 连接被关闭')); };
    function cleanup() {
      clearTimeout(timer);
      sock.removeListener('data', onData);
      sock.removeListener('error', onErr);
      sock.removeListener('close', onClose);
    }
    sock.on('data', onData);
    sock.on('error', onErr);
    sock.on('close', onClose);
  });
}

function cmd(sock, line, expect, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (line !== undefined) sock.write(line + '\r\n');
    readResponse(sock, timeoutMs).then((r) => {
      if (expect && !expect.includes(r.code)) {
        reject(new Error('SMTP ' + r.code + ': ' + r.text.slice(0, 200)));
      } else resolve(r);
    }).catch(reject);
  });
}

/**
 * 发送一封邮件
 * cfg: { host, port, secure, user, pass, from, to: [] }
 * mail: { subject, html, text }
 */
function sendOnce(cfg, mail) {
  return new Promise((resolve, reject) => {
    const port = Number(cfg.port) || (cfg.secure ? 465 : 25);
    const onConnect = () => {
      run().then(resolve).catch(reject);
    };
    let sock;
    try {
      if (cfg.secure) {
        sock = tls.connect({ host: cfg.host, port, rejectUnauthorized: false }, onConnect);
      } else {
        sock = net.connect({ host: cfg.host, port }, onConnect);
      }
    } catch (e) { return reject(e); }
    sock.setTimeout(30000, () => { try { sock.destroy(); } catch (_) {} reject(new Error('SMTP 连接超时')); });
    sock.on('error', (e) => reject(e));

    async function run() {
      try {
        await cmd(sock, undefined, [220]);            // 问候
        await cmd(sock, 'EHLO hwasset', [250]);
        if (!cfg.secure && port !== 25) {
          // 尝试 STARTTLS
          try {
            await cmd(sock, 'STARTTLS', [220]);
            sock.removeAllListeners('close');
            sock = tls.connect({ socket: sock, rejectUnauthorized: false });
            await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
            await cmd(sock, 'EHLO hwasset', [250]);
          } catch (_) { /* 服务器不支持 STARTTLS 则继续明文 */ }
        }
        if (cfg.user) {
          await cmd(sock, 'AUTH LOGIN', [334]);
          await cmd(sock, b64(cfg.user), [334]);
          await cmd(sock, b64(cfg.pass || ''), [235]);
        }
        const from = cfg.from || cfg.user;
        await cmd(sock, 'MAIL FROM:<' + from + '>', [250]);
        for (const to of (mail.to || [])) {
          await cmd(sock, 'RCPT TO:<' + to + '>', [250, 251]);
        }
        await cmd(sock, 'DATA', [354]);
        const boundary = 'hwa-' + crypto.randomBytes(8).toString('hex');
        const headers = [
          'From: ' + (cfg.fromName ? cfg.fromName + ' <' + from + '>' : from),
          'To: ' + (mail.to || []).join(', '),
          'Subject: =?UTF-8?B?' + b64(mail.subject || '通知') + '?=',
          'Date: ' + new Date().toUTCString(),
          'MIME-Version: 1.0',
          'Content-Type: multipart/alternative; boundary="' + boundary + '"',
        ];
        const bodyText = mail.text || (mail.html || '').replace(/<[^>]+>/g, ' ');
        const parts = [
          '--' + boundary,
          'Content-Type: text/plain; charset=utf-8',
          'Content-Transfer-Encoding: base64', '',
          b64(bodyText),
          '--' + boundary,
          'Content-Type: text/html; charset=utf-8',
          'Content-Transfer-Encoding: base64', '',
          b64(mail.html || bodyText),
          '--' + boundary + '--', '',
        ];
        // DATA 结尾的 . 需要引用补全
        const data = headers.join('\r\n') + '\r\n\r\n' + parts.join('\r\n')
          .replace(/\r\n\./g, '\r\n..') + '\r\n.';
        await cmd(sock, data, [250], 30000);
        try { await cmd(sock, 'QUIT', [221]); } catch (_) {}
        try { sock.destroy(); } catch (_) {}
        resolve(true);
      } catch (e) {
        try { sock.destroy(); } catch (_) {}
        reject(e);
      }
    }
  });
}

/* ---------------- 队列（串行 + 重试） ---------------- */
const queue = [];
let sending = false;
let lastResult = { at: 0, ok: null, error: '' };

function enqueue(task) {
  queue.push(task);
  if (queue.length > 100) queue.splice(0, queue.length - 100); // 防积压
  pump();
}

async function pump() {
  if (sending) return;
  sending = true;
  while (queue.length) {
    const task = queue.shift();
    let ok = false, lastErr = '';
    for (let i = 0; i < 3 && !ok; i++) {
      try {
        await sendOnce(task.cfg, task.mail);
        ok = true;
      } catch (e) {
        lastErr = e.message;
        await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
      }
    }
    lastResult = { at: Date.now(), ok, error: ok ? '' : lastErr };
    if (task.cb) task.cb(ok, lastErr);
  }
  sending = false;
}

/** 对外入口：按当前配置发信，未启用时静默跳过 */
function sendMail(cfg, mail, cb) {
  if (!cfg || !cfg.enabled || !cfg.host || !cfg.from || !(mail.to || cfg.to || []).length) {
    if (cb) cb(false, '邮件未启用或配置不完整');
    return false;
  }
  const merged = Object.assign({}, cfg, { to: mail.to || cfg.to });
  enqueue({ cfg: merged, mail, cb });
  return true;
}

module.exports = { sendMail, sendOnce, lastResult: () => lastResult };
