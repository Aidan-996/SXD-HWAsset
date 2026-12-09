'use strict';
/** 手机扫码免登录页 */
module.exports = function mount(ctx) {
  const { app, store, config } = ctx;
  const { renderNotice, renderPublicPage } = require('../services/public-page')({ config, store });

// 扫码访问入口
app.get('/s/:id', (req, res) => {
  const dev = store.get(req.params.id);
  if (!dev) {
    return res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8')
      .send(renderNotice('设备不存在', '该二维码可能已失效，或设备已从台账中删除。'));
  }
  if (!dev.publicToken || String(req.query.k || '') !== dev.publicToken) {
    return res.status(403).setHeader('Content-Type', 'text/html; charset=utf-8')
      .send(renderNotice('链接已失效', '请扫描设备上最新的资产标签二维码。'));
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(renderPublicPage(dev));
});


};
