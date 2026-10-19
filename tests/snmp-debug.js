'use strict';
const dgram = require('dgram');
const { tlv, INT, OCT, encOid, readTLV, snmpGet, decOidSafe } = require('../server/snmp');

const sock = dgram.createSocket('udp4');
sock.on('message', (buf, ri) => {
  const top = readTLV(buf, 0);
  const p = readTLV(buf, top.start);
  const comm = readTLV(buf, p.next);
  const pdu = readTLV(buf, comm.next);
  const rid = readTLV(buf, pdu.start);
  const oid = '1.3.6.1.4.1.18334.1.1.1.5.7.2.1.1.0';
  const val = tlv(0x02, Buffer.from([0x01, 0xe2, 0x40])); // 123456
  const varbind = tlv(0x30, Buffer.concat([encOid(oid), val]));
  const respPdu = tlv(0xa2, Buffer.concat([
    tlv(0x02, buf.slice(rid.start, rid.end)), INT(0), INT(0), tlv(0x30, varbind),
  ]));
  const resp = tlv(0x30, Buffer.concat([INT(1), OCT('public'), respPdu]));
  console.log('响应 hex:', resp.toString('hex'));
  sock.send(resp, ri.port, ri.address);
});
sock.bind(9161, '127.0.0.1', () => {
  snmpGet('127.0.0.1', 'public', ['1.3.6.1.4.1.18334.1.1.1.5.7.2.1.1.0'], 2000, 9161)
    .then((v) => { console.log('客户端解析结果:', v); sock.close(); process.exit(0); })
    .catch((e) => { console.log('客户端错误:', e.message); sock.close(); process.exit(1); });
});
