'use strict';
const fs = require('fs');
const { overview } = require('../lib/assetIdentity');
module.exports = function mount({ app, store, identity, requireAuth, requirePerm }) {
  app.get('/api/vcenter/overview', requireAuth, requirePerm('settings.edit'), (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    let data;
    try {
      data = JSON.parse(fs.readFileSync('/var/lib/hwasset-vcenter/inventory.json', 'utf8'));
      if (!data.status || !['vms','hosts','datastores','logs'].every(k => Array.isArray(data[k]))) throw new Error('snapshot');
    } catch (e) {
      const pending = e.code === 'ENOENT';
      data = { status: { state: pending ? 'pending' : 'error', checkedAt: null,
        message: pending ? '等待首次同步' : '无法读取同步快照，请检查采集服务' } };
    }
    res.json(overview(data, store, identity));
  });
};
