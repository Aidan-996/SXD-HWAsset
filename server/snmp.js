'use strict';
/**
 * snmp.js —— 零依赖 SNMP v2c GET 客户端（UDP 161）
 * 用于读取打印机（柯美 bizhub C368 等）的打印页数计数器。
 * 只实现本系统需要的最小子集：一次 GET 多个 OID，超时可控。
 */
const dgram = require('dgram');

/* ---------- BER 编码 ---------- */
function tlv(tag, body) {
  const len = body.length;
  let lBytes;
  if (len < 0x80) lBytes = Buffer.from([len]);
  else if (len < 0x100) lBytes = Buffer.from([0x81, len]);
  else lBytes = Buffer.from([0x82, (len >> 8) & 0xff, len & 0xff]);
  return Buffer.concat([Buffer.from([tag]), lBytes, body]);
}
const INT = (n) => {
  const b = [];
  let v = n;
  if (v === 0) return tlv(0x02, Buffer.from([0]));
  if (v < 0) { /* 不会用到负数 */ }
  while (v > 0) { b.unshift(v & 0xff); v = Math.floor(v / 256); }
  if (b[0] & 0x80) b.unshift(0);
  return tlv(0x02, Buffer.from(b));
};
const OCT = (s) => tlv(0x04, Buffer.from(String(s), 'utf8'));
const NULLV = () => Buffer.from([0x05, 0x00]);

/** "1.3.6.1.2.1.43" -> BER 编码的 OID TLV */
function encOid(oid) {
  const arcs = String(oid).split('.').map(Number);
  const body = [40 * arcs[0] + arcs[1]];
  for (let i = 2; i < arcs.length; i++) {
    let v = arcs[i];
    if (v < 0x80) { body.push(v); continue; }
    const seg = [];
    while (v > 0) { seg.unshift(v & 0x7f); v >>= 7; }
    for (let j = 0; j < seg.length - 1; j++) seg[j] |= 0x80;
    body.push(...seg);
  }
  return tlv(0x06, Buffer.from(body));
}

/** 构造 SNMP v2c GET 请求报文 */
function buildGet(community, requestId, oids) {
  const varbinds = oids.map((o) => tlv(0x30, Buffer.concat([encOid(o), NULLV()])));
  const pdu = Buffer.concat([
    INT(requestId),
    INT(0), // error-status
    INT(0), // error-index
    tlv(0x30, Buffer.concat(varbinds)),
  ]);
  return tlv(0x30, Buffer.concat([
    INT(1),                 // version = v2c
    OCT(community || 'public'),
    tlv(0xa0, pdu),
  ]));
}

/* ---------- BER 解码 ---------- */
function readTLV(buf, off) {
  if (off + 2 > buf.length) return null;
  const tag = buf[off];
  let len = buf[off + 1];
  let hLen = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || off + 2 + n > buf.length) return null;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[off + 2 + i];
    hLen = 2 + n;
  }
  if (off + hLen + len > buf.length) return null;
  return { tag, start: off + hLen, end: off + hLen + len, next: off + hLen + len };
}

/** 解析整数（INTEGER / Counter32 / Counter64 / Gauge32 / TimeTicks） */
function parseUint(buf, s, e) {
  let v = 0;
  for (let i = s; i < e; i++) v = v * 256 + buf[i];
  return v;
}

/** 解码 OID 为字符串 */
function decOid(buf, s, e) {
  const arcs = [];
  let v = 0;
  for (let i = s; i < e; i++) {
    v = (v << 7) | (buf[i] & 0x7f);
    if (!(buf[i] & 0x80)) { arcs.push(v); v = 0; }
  }
  if (!arcs.length) return '';
  const first = Math.floor(arcs[0] / 40), second = arcs[0] % 40;
  return [first, second, ...arcs.slice(1)].join('.');
}

/**
 * SNMP GET：向 host 查询 oids，返回 { '1.3.6.x': value } （仅返回有值的键）
 * @param {string} host 打印机 IP
 * @param {string} community 团体名，默认 public
 * @param {string[]} oids
 * @param {number} timeoutMs 超时，默认 1500
 */
function snmpGet(host, community, oids, timeoutMs, port) {
  const dest = Number(port) || 161;
  return new Promise((resolve, reject) => {
    const reqId = (Date.now() % 0x7fffffff) | 0;
    const msg = buildGet(community, reqId, oids);
    const sock = dgram.createSocket('udp4');
    const out = {};
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      try { sock.close(); } catch (_) {}
      err ? reject(err) : resolve(out);
    };
    const timer = setTimeout(() => finish(new Error('SNMP 响应超时（' + host + '）')), timeoutMs || 1500);

    sock.on('message', (buf) => {
      try {
        const top = readTLV(buf, 0);
        if (!top || top.tag !== 0x30) return finish();
        // version
        let p = readTLV(buf, top.start);
        if (!p) return finish();
        // community
        p = readTLV(buf, p.next);
        if (!p) return finish();
        // PDU (GetResponse a2)
        const pdu = readTLV(buf, p.next);
        if (!pdu || pdu.tag !== 0xa2) return finish();
        // request-id / error-status / error-index
        const rid = readTLV(buf, pdu.start);
        const est = rid && readTLV(buf, rid.next);
        const eix = est && readTLV(buf, est.next);
        if (!eix) return finish();
        const errStatus = parseUint(buf, est.start, est.end);
        if (errStatus !== 0) return finish(new Error('SNMP 错误码 ' + errStatus));
        const vbs = readTLV(buf, eix.next);
        if (!vbs) return finish();
        let vb = readTLV(buf, vbs.start);
        while (vb) {
          const oidT = readTLV(buf, vb.start);
          const valT = oidT && readTLV(buf, oidT.next);
          if (oidT && valT) {
            const key = decOid(buf, oidT.start, oidT.end);
            if (valT.tag === 0x02 || valT.tag === 0x41 || valT.tag === 0x42 || valT.tag === 0x43 || valT.tag === 0x46) {
              out[key] = parseUint(buf, valT.start, valT.end);
            } else if (valT.tag === 0x04) {
              out[key] = buf.slice(valT.start, valT.end).toString('utf8');
            }
          }
          vb = readTLV(buf, vb.next);
        }
        finish();
      } catch (e) { finish(e); }
    });
    sock.on('error', () => finish(new Error('SNMP 网络错误（' + host + '）')));
    sock.send(msg, dest, host, (e) => { if (e) finish(e); });
  });
}

module.exports = { snmpGet, tlv, INT, OCT, encOid, readTLV };
