'use strict';
/* 密码哈希与校验（scrypt + timingSafeEqual） */
const crypto = require('crypto');

function hashPassword(pwd, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(pwd), s, 64).toString('hex');
  return s + ':' + h;
}

function verifyPassword(pwd, stored) {
  try {
    const [s, h] = String(stored || '').split(':');
    if (!s || !h) return false;
    const calc = crypto.scryptSync(String(pwd), s, 64).toString('hex');
    const a = Buffer.from(calc, 'hex');
    const b = Buffer.from(h, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (_) {
    return false;
  }
}

module.exports = { hashPassword, verifyPassword };
