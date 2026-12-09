'use strict';
/* 模块间运行期引用（alertMod 在 app 组装完成后挂上，避免循环依赖） */
module.exports = { alertMod: null };
