# API 契约（服务端 ↔ Web 端 ↔ 采集端）

> 适用于 v5.0.0。除“采集端接口”外，所有接口都挂在同一个服务端进程上，Web 端与服务端同源部署。
> 修改接口时请同步更新本文件；前端路由与权限的对应关系由 `GET /api/session` 的 `routePerms` 下发，不要在页面里另写一份。

## 1. 通用约定

### 1.1 响应格式

成功：

```json
{ "ok": true, "...": "各接口自己的字段" }
```

失败：

```json
{ "ok": false, "error": "给用户看的中文错误信息" }
```

| 状态码 | 含义 |
|---|---|
| 200 | 成功（个别接口内部会用 `ok:false` 表示业务失败） |
| 400 | 参数不合法 |
| 401 | 未登录 / 会话过期 |
| 403 | 已登录但无权限，或采集端密钥无效 |
| 404 | 资源不存在 |
| 413 | 请求体过大 |
| 429 | 登录失败次数过多（同 IP 6 次失败锁 5 分钟） |
| 500 | 服务端异常（详情见 `logs/server.log`） |
| 502 / 504 | 远程文件：被控端返回错误 / 超时无响应 |

### 1.2 认证方式

| 调用方 | 方式 | 说明 |
|---|---|---|
| Web / 手机 | Cookie `hwa_sid` | 登录成功后下发，HttpOnly、SameSite=Lax，HTTPS 下附带 Secure，默认 7 天 |
| 采集端 | 请求头 `X-Agent-Token`（或 `?token=`） | 全局共享密钥，来自 `config.json.agentToken` |
| 扫码查看 | `GET /s/:id?k=<publicToken>` | 设备级只读令牌，可重置；不需要登录 |

权限点是字符串（如 `device.edit`），有效权限 = 角色默认权限 ∪ 账号 grants。**服务端是唯一判定方**，前端 `canPerm()` 只用于隐藏入口。

### 1.3 会话与权限下发

`POST /api/login` 与 `GET /api/session` 返回：

```json
{
  "ok": true,
  "user": { "id": "u-…", "name": "…", "role": "admin", "perms": ["device.view", "…"] },
  "routePerms": { "devices": null, "stocktakes": "stocktake.manage", "budgets": "budget.edit" },
  "perms": [ { "key": "device.edit", "group": "设备资产", "name": "编辑资产信息" } ],
  "rolePerms": { "operator": ["device.view", "…"] }
}
```

`routePerms` 是前端路由守卫的唯一映射来源；新增页面只改服务端 `ROUTE_PERMS`。

### 1.4 实时推送（WebSocket）

- 地址：`/ws`（升级时校验 Cookie，未登录直接断开）
- 服务端单向推送，消息形如 `{ "type": "...", ... }`
- 主要类型：`update`、`new-device`、`removed`、`stats`、`device-online`、`device-offline`、`device-alert`、`alert-read`、`screen`、`remote-start`、`remote-end`、`hello`

### 1.5 上传体积上限

| 通道 | 上限 |
|---|---|
| JSON 请求体（全局） | 4 MB |
| 采集端屏幕帧 `/api/agent/remote/frame` | 8 MB |
| 监控截图 `/api/agent/screen` | 4 MB |
| 远程文件下载 `/api/agent/remote/file-upload` | 320 MB（流式落盘） |

---

## 2. 采集端接口（`X-Agent-Token`）

| 方法 | 路径 | 用途 |
|---|---|---|
| POST | `/api/report` | 硬件清单 + 实时指标 + 温度上报；`id` 必须匹配 `^[A-Za-z0-9_-]{1,64}$` |
| POST | `/api/agent/heartbeat` | 轻量心跳（远控等长任务期间刷新在线状态） |
| GET | `/api/agent/monitor-config` | 拉取屏幕监控 / 行为记录配置 |
| GET | `/api/agent/departments` | 安装向导拉取部门与位置候选 |
| POST | `/api/agent/screen?id=&w=&h=` | 上传桌面上传（raw JPEG），同设备 5 秒限速 |
| POST | `/api/agent/activity` | 前台应用行为记录（NDJSON 落盘） |
| GET | `/api/agent/remote?device=` | 轮询是否有待接管的远控会话 / 文件指令 |
| POST | `/api/agent/remote/frame?sid=&w=&h=` | 上传远控帧（raw JPEG），响应带回输入事件与文件指令 |
| POST | `/api/agent/remote/close` | 主动结束远控会话 |
| POST | `/api/agent/remote/file-result` | 回传目录列表 / 删除 / 复制结果 |
| POST | `/api/agent/remote/file-upload?reqId=` | 上传待下载文件内容 |

采集端上报示例：

```http
POST /api/report
X-Agent-Token: <agentToken>
Content-Type: application/json

{ "id": "a1b2c3…", "hostname": "PC-001", "os": "Windows 11 专业版",
  "hardware": { "system": {}, "cpu": {}, "memory": {}, "disks": [], "gpu": [], "network": [] },
  "metrics": { "cpu": 12.5, "memUsedPct": 43, "diskUsedPct": 61, "ts": 1760000000000 } }
```

---

## 3. 认证与个人

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| POST | `/api/login` | 公开 | `{username,password}`；失败 6 次锁 IP 5 分钟 |
| POST | `/api/logout` | 登录 | 销毁会话 |
| GET | `/api/session` | 公开 | 未登录返回 `ok:false`，同时下发 `routePerms`/`perms` |
| POST | `/api/me/password` | 登录 | `{oldPassword,newPassword}`，新密码 ≥6 位 |
| POST | `/api/me/signature` | 登录 | `{dataUrl}`（PNG data URL，≤800KB） |
| GET | `/api/signs/:file` | 登录 | 签名图片 |
| POST | `/api/audit/print` | 登录 | 打印留痕（标签/资料卡/单据） |
| GET | `/api/ping` | 公开 | 健康检查与系统名称 |

## 4. 设备资产

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/devices` | 登录 | 设备列表（含在线状态、硬件摘要、温度摘要） |
| GET | `/api/devices/:id` | 登录 | 详情 + 原始数据 `raw`（有 `device.qr` 权限才返回 `publicToken`）+ 运行趋势 |
| POST | `/api/devices` | `device.create` | 手动登记设备 |
| PATCH | `/api/devices/:id` | `device.edit` | 修改资产字段（使用人变更自动写流转记录） |
| PATCH | `/api/devices/:id/manual` | `device.edit` | 修改手动登记设备的硬件配置 |
| DELETE | `/api/devices/:id` | `device.delete` | 删除 |
| POST | `/api/devices/:id/transfer` | `device.transfer` | 转交（`{to,department,location,note}`） |
| POST | `/api/devices/:id/to-idle` | `device.edit` | 回库转闲置 |
| GET | `/api/devices/:id/qr` | `device.qr` | 返回二维码 SVG 与扫码链接 |
| POST | `/api/devices/:id/qr/reset` | `device.qr` | 重置 `publicToken`，旧标签失效 |
| GET | `/api/devices/export` | `device.export` | 导出 CSV（注意：该路由必须排在 `/:id` 之前处理） |
| GET | `/api/stats` | 登录 | 首页统计 |
| GET | `/api/options` | 登录 | 类型/状态/部门/位置候选 |
| POST | `/api/options` | `settings.edit` | 新增或删除自定义选项 |
| POST | `/api/locations/rename` | `settings.edit` | 位置重命名（同步设备） |
| POST | `/api/locations/assign` | `device.edit` | 批量改设备位置 |
| GET | `/s/:id?k=` | `publicToken` | 手机扫码只读资料页（服务端直出 HTML） |

## 5. 扫码入库 / 盘点

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/scan/resolve?code=` | 登录 | 按条码/资产号/序列号解析设备 |
| POST | `/api/stockin` | `device.import` | 扫码建档 |
| GET | `/api/stocktakes` | 登录 | 盘点任务列表（含统计） |
| POST | `/api/stocktakes` | `stocktake.manage` | 创建任务，`scope:{type:all/department/location/type,value}` |
| GET | `/api/stocktakes/:id` | 登录 | 任务详情 + 应盘清单 + 统计 |
| POST | `/api/stocktakes/:id/scan` | `stocktake.manage` | `{code}`；返回 `marked/duplicate/extra` |
| POST | `/api/stocktakes/:id/unmark` | `stocktake.manage` | `{deviceId}` 撤销标记 |
| POST | `/api/stocktakes/:id/finish` | `stocktake.manage` | 结束盘点（不可再扫码） |
| DELETE | `/api/stocktakes/:id` | `stocktake.delete` | 删除任务 |
| GET | `/api/stocktakes/:id/export` | 登录 | 导出 CSV（含账外设备） |

## 6. 单据 / 用户 / 日志

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/forms`、`/api/forms/:id` | 登录 | 领用/借用单列表与详情 |
| POST | `/api/forms` | `form.create` | 新建单据 |
| POST | `/api/forms/:id/sign` | `form.sign` | 签署（手写签名或纸质签字登记），生效后更新使用人 |
| POST | `/api/forms/:id/void` | `form.void` | 作废 |
| POST | `/api/forms/:id/return` | `form.return` | 归还入库 |
| DELETE | `/api/forms/:id` | `form.delete` | 删除 |
| GET | `/api/users` | `user.manage` | 账号列表（含在线会话数） |
| POST | `/api/users` | `user.manage` | 新建账号 |
| PATCH | `/api/users/:id` | `user.manage` | 改角色/启停/重置密码/grants |
| DELETE | `/api/users/:id` | `user.manage` | 删除（不能删自己，至少保留一个管理员） |
| GET | `/api/perms` | 登录 | 权限点定义与角色默认权限 |
| GET | `/api/logs` | `log.view` | 操作日志筛选分页 |
| GET | `/api/logs/export` | `log.view` | 导出 CSV |

## 7. 运维监控 / 远程

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/thermal`、`/api/alerts` | `alert.view` | 温度总览 / 告警列表 |
| POST | `/api/alerts/read` | 登录 | 标记已读 |
| DELETE | `/api/alerts/:id` | `alert.view` | 删除告警 |
| GET/PUT | `/api/monitor/config` | `monitor.view` / `monitor.config` | 监控开关与参数（存 `settings` 表的 monitor 键） |
| GET | `/api/monitor/overview` | `monitor.view` | 各机最新截图与前台应用 |
| GET | `/api/screens/:id/days`、`/frames`、`/frame/:day/:file` | `monitor.view` | 回放帧列表与单帧 |
| GET | `/api/screens/:id/export?date=` | `monitor.view` | 打包下载全天 ZIP |
| GET | `/api/activity/summary`、`/api/activity/:id` | `monitor.activity` | 应用使用统计与明细 |
| GET | `/api/monitor/storage` | `monitor.view` | 截图/行为目录占用 |
| POST | `/api/monitor/purge` | `monitor.config` | 手动清理 |
| POST | `/api/remote/start` | `remote.control` | 发起远控 `{deviceId,control}` |
| GET | `/api/remote/sessions`、`/api/remote/:sid` | `remote.view` | 会话列表/详情（仅发起人、管理员或有 `remote.control` 的人可见） |
| GET | `/api/remote/:sid/frame?after=&wait=1` | `remote.view` | 取帧；长轮询最多挂 1.2s，新帧立即返回 |
| POST | `/api/remote/:sid/input` | `remote.control` | 鼠标/键盘/文字事件队列 |
| POST | `/api/remote/:sid/end` | `remote.view` | 结束会话 |
| GET | `/api/remote-files/:deviceId?path=` | `remote.files` | 列目录（空路径 = 磁盘列表） |
| GET | `/api/remote-files/:deviceId/download?path=` | `remote.files` | 下载（服务端临时落盘后流式返回，≤320MB） |
| POST | `/api/remote-files/:deviceId/delete`、`/copy` | `remote.files` | 删除 / 复制（只接受盘符绝对路径） |
| GET/POST | `/api/settings/remote` | `settings.edit` | 远控画质/帧率/开关 |

## 8. 打印机 / 耗材 / 维修 / 预算

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/printers`、`/monthly`、`/months` | `printer.view` | 打印机台账、月度计数 |
| POST/PATCH/DELETE | `/api/printers`、`/:id` | `printer.manage` | 维护打印机 |
| POST | `/api/printers/:id/poll`、`/poll-all` | `printer.manage` | SNMP 读取计数 |
| POST | `/api/printers/:id/manual` | `printer.manage` | 人工录入计数 |
| GET | `/api/printers/monthly/export` | `printer.view` | 月报 CSV |
| GET | `/api/consumables`、`/export` | `printer.view` | 耗材台账 / 导出 |
| POST/PATCH/DELETE | `/api/consumables…` | `printer.manage` | 耗材维护、领用、归还 |
| POST | `/api/consumables/preset-c368` | `printer.manage` | 初始化柯美 C368 四色耗材 |
| GET | `/api/maintenance`、`/device/:id` | `repair.view` | 维修保养记录 |
| POST | `/api/maintenance` | `repair.create` | 登记（时间由服务器写入） |
| DELETE | `/api/maintenance/:id` | `repair.manage` | 删除 |
| GET | `/api/budgets` | 登录 | 年度预算与支出汇总 |
| POST | `/api/budgets` | `budget.edit` | `{year,asset,consumable}` |

## 9. 系统设置 / 备份

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/settings` | 登录 | 系统信息（敏感字段仅管理员可见） |
| POST | `/api/settings` | `settings.edit` | 标题/单位/电话/告警/邮件 |
| POST | `/api/settings/title` | `settings.edit` | 兼容旧接口 |
| GET/POST | `/api/settings/storage` | `settings.edit` | 数据/日志/截图目录，可迁移 |
| GET/POST | `/api/settings/backup` | `settings.edit` | 备份配置 / 立即备份 |
| POST | `/api/settings/backup/run`、`/restore`、`/delete` | `settings.edit` | 手动备份、恢复（先自动备份当前数据）、删除 |
| POST | `/api/mail/test` | `settings.edit` | 测试 SMTP |
| POST | `/api/restart` | `settings.edit` | 退出进程，由计划任务 / systemd 拉起 |

---

## 10. 前端调用对照

| 页面路由 | 服务端 `routePerms` | 主要接口 |
|---|---|---|
| `#/devices`、`#/devices/:id` | `null` / `null` | `/api/devices…` |
| `#/stockin` | `device.import` | `/api/scan/resolve`、`/api/stockin` |
| `#/stocktakes`、`#/stocktakes/:id` | `stocktake.manage` | `/api/stocktakes…` |
| `#/forms`、`#/forms/:id` | `form.create` | `/api/forms…` |
| `#/consumables` | `printer.view` | `/api/printers…`、`/api/consumables…` |
| `#/budgets` | `budget.edit` | `/api/budgets` |
| `#/screens`、`#/screens/:id` | `monitor.view` | `/api/screens…` |
| `#/activity` | `monitor.activity` | `/api/activity…` |
| `#/remote` | `remote.view` | `/api/remote…` |
| `#/maintain` | `repair.view` | `/api/maintenance…` |
| `#/logs`、`#/users` | `log.view`、`user.manage` | `/api/logs`、`/api/users` |
| `#/settings/:sub` | `settings.edit`（`account` 除外） | `/api/settings…`、`/api/me/…` |

> 权限键与路由映射只在 `backend/src/lib/permissions.js`（PERMS）与 `backend/src/lib/route-perms.js`（ROUTE_PERMS）定义；前端 `frontend/lib/perm.js` 只消费服务端下发的权限清单。
