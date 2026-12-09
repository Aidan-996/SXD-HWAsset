'use strict';
/* 统一 API 调用：同源 Cookie、401 弹登录、错误统一抛出 */
async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, Object.assign({
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
    }, opts));
  } catch (e) {
    /* 网络层失败：服务端没在运行 / 断网 */
    throw new Error('无法连接服务器，请确认服务端程序正在运行（双击「1-启动服务端」），刷新页面重试');
  }
  let data = null;
  try { data = await res.json(); } catch (_) { data = { ok: false, error: '服务端返回异常' }; }
  if (res.status === 401) { showLogin(); throw new Error('未登录'); }
  if (!res.ok || data.ok === false) throw new Error((data && data.error) || '请求失败');
  return data;
}
