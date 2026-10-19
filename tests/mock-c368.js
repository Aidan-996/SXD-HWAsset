'use strict';
// 独立模拟柯美 C368 SNMP agent（UDP 9161），供手动验证
const dgram = require('dgram');
const { tlv, INT, OCT, encOid, readTLV } = require('../server/snmp');
const COUNTERS = { total: 12300, copyBlack: 100, printBlack: 9000, copyColor: 200, printColor: 3000, scans: 500, lifeCount: 12300 };
const OIDS = {
  total: '1.3.6.1.4.1.18334.1.1.1.5.7.2.1.1.0',
  copyBlack: '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.1.1',
  printBlack: '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.1.2',
  copyColor: '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.2.1',
  printColor: '1.3.6.1.4.1.18334.1.1.1.5.7.2.2.1.5.2.2',
  scans: '1.3.6.1.4.1.18334.1.1.1.5.7.2.1.5.0',
  lifeCount: '1.3.6.1.2.1.43.10.2.1.4.1.1',
};
function uintBytes(n) { const b = []; let v = n; do { b.unshift(v & 0xff); v = Math.floor(v / 256); } while (v > 0); return Buffer.from(b); }
const sock = dgram.createSocket('udp4');
sock.on('message', (buf, ri) => {
  try {
    const top = readTLV(buf, 0);
    const p = readTLV(buf, top.start);
    const comm = readTLV(buf, p.next);
    const pdu = readTLV(buf, comm.next);
    const rid = readTLV(buf, pdu.start);
    const varbinds = Object.keys(OIDS).map((k) => tlv(0x30, Buffer.concat([encOid(OIDS[k]), tlv(0x02, uintBytes(COUNTERS[k]))])));
    const resp = tlv(0x30, Buffer.concat([INT(1), OCT('public'),
      tlv(0xa2, Buffer.concat([tlv(0x02, buf.slice(rid.start, rid.end)), INT(0), INT(0), tlv(0x30, Buffer.concat(varbinds))]))]));
    sock.send(resp, ri.port, ri.address);
    console.log('agent 已响应', ri.address + ':' + ri.port);
  } catch (e) { console.log('agent 错误', e.message); }
});
sock.bind(9161, '127.0.0.1', () => console.log('模拟柯美C368 agent 运行在 UDP 9161'));
