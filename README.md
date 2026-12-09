# SXD-HWAsset — IT 电脑硬件资产管理系统

苏州首鑫达网络科技有限公司自用的**轻量级 IT 资产管理平台**：一台服务器 + 每台电脑一个采集脚本，浏览器 / 手机即开即用，全程零第三方服务（不需要数据库、不需要 TeamViewer、不需要公网）。

**三端结构**

| 端 | 说明 |
|---|---|
| 服务端 | Node.js + Express + WebSocket，SQLite 持久化（`better-sqlite3`），前后端代码分目录 |
| 采集端 | 单文件 PowerShell 脚本，**兼容 WinXP（SP3）/ Win7 / Win10 / Win11**，零依赖 |
| Web / 手机端 | 原生 JS 单页应用，按页面拆分为模块，自动适配手机布局，扫码免登录查看 |

> 当前版本：v5.0.0

## 功能总览

**硬件资产**
- 自动采集：CPU（负载/温度）/ 内存（逐条序列号、品牌、频率）/ 硬盘（SSD/HDD、SMART 健康、温度、通电时长）/ 显卡 / 主板 / BIOS / 网卡 / 显示器 / 整机序列号
- 机型识别：台式机 / 笔记本 / 一体机 / 服务器自动判定
- **硬件变更告警**：内存、硬盘、显卡、主板、CPU 被拆换自动告警（防资产流失），支持邮件推送
- 手动录入 / 扫码入库（扫出厂条码自动建档）/ 一键调拨换人 / 回库转闲置，流转全程留痕
- 资产标签打印（二维码，多种规格）+ 手机扫码免登录查看；扫码盘点（应盘/已盘/未盘/账外，支持按部门/位置/机型圈定范围）
- 年度预算：资产采购与耗材支出按年汇总，对照预算显示结余与超支

**监控与运维**
- 5 分钟心跳，离线自动判定；CPU/内存/硬盘/显卡占用、网络速率、30 分钟趋势图
- **温度监控**：CPU/显卡/内存/硬盘/主板全机温度，超阈值告警 + 邮件推送 + 自动恢复
- **远程协助**：网页实时查看对方桌面并控制鼠标键盘 / 发送文字 / 全屏；长轮询推帧、画面不落盘、会话结束即释放
- **远程文件**：像资源管理器一样浏览对方磁盘，下载（≤300MB）/ 复制 / 删除，全部写操作留痕
- 维修 / 保养记录（手机可登记，登记时间服务器自动写入），按设备汇总与月费用统计

**打印机管理**
- 柯美 bizhub C368/C258/C308/C458 系列 SNMP 读取黑白/彩色/扫描计数，每月自动出打印量月报（CSV + 邮件）
- 耗材进销存：碳粉/显影仓/套鼓四色台账、出入库、低库存告警

**流程与权限**
- 领用 / 借用单据：电子签名或打印签字，生效自动更新使用人
- 多用户 + 32 个细粒度权限点（管理员可对单账号授权/收回，即时生效；含扫码盘点、年度预算）
- 操作日志全程留痕，可筛选导出 CSV；每日自动备份 + 一键恢复

## 快速开始

### 1. 启动服务端

```bash
npm install                 # Linux 需先装 gcc-c++ make python3（编译 better-sqlite3）
node backend/src/index.js   # 或双击 start-server.bat（需 Node.js 18+）
```

启动后打印局域网地址（如 `http://192.168.1.10:8899`）。首次登录 `admin`，初始密码见 `config.json` 的 `password` 字段（登录后请立即修改）。生产环境建议复制 `config.example.json` 为 `config.json` 后再改。

### 2. 安装采集端（每台要纳管的电脑）

把 `agent/` 拷到目标电脑，**右键 `install.bat` → 以管理员身份运行**。服务器地址与密钥已内置在脚本中，无需输入。安装时弹出「使用人登记」窗口（使用人 / 部门 / 位置 / 资产编号），约 10 秒后设备即出现在管理页。

- 系统要求：Win10/Win11 直接可用；**Win7 / WinXP** 需 SP3 + .NET 3.5（脚本会自动适配系统自带的旧版命令行环境）
- 批量静默部署：`install.bat "" "" 技术部 张三 IT-2026-001 3楼技术部`
- 脚本会自动加入 Defender 白名单、注册开机自启（计划任务 `HwAssetAgent`）、测试连接并后台启动
- 卸载：管理员运行 `agent\uninstall.bat`

### 3. 远程协助 / 远程文件

侧栏「远程协助」→ 选择在线电脑 → 远程协助（可控制）或「文件」（浏览下载）。默认仅系统管理员可见，可在「用户与权限」中按账号授予「查看远程协助」「远程控制电脑」「查看远程文件」。

实现说明：画面为服务端内存中的 JPEG 帧经长轮询推送（约 4-5 fps / 200ms 级延迟，1280 宽），鼠标键盘事件随帧下行；被控端无需安装任何第三方远控软件。

## 目录结构

```
hwasset/
├─ backend/src/      服务端（Node + Express + WebSocket）
│  ├─ index.js       启动入口（配置 → 数据库 → 应用 → 监听）
│  ├─ app.js         Express/WS 组装与模块挂载
│  ├─ config.js      配置读写（原子写 + .bak 恢复）
│  ├─ db/            SQLite 结构、迁移、数据访问（只在这里写 SQL）
│  ├─ routes/        按域拆分的接口：auth / agent / devices / catalog / settings / extras/*
│  ├─ middleware/    会话与权限、审计、登录限流
│  ├─ services/      设备视图、扫码识别、在线状态、公开页、字典
│  └─ lib/           权限点、密码、格式化、日志等基础工具
├─ frontend/         Web / 手机端（原生 JS，无构建步骤）
│  ├─ index.html     页面骨架（按顺序加载 core / pages）
│  ├─ assets/        样式：base / pages / features / theme
│  ├─ lib/           API 调用、权限判断、工具
│  ├─ core/          状态、登录、路由、实时消息、图标
│  └─ pages/         各业务页面（设备、单据、监控、盘点、预算…）
├─ agent/            Windows 采集端（单文件 PowerShell，兼容 WinXP~Win11）
│  ├─ HwAssetAgent.ps1
│  ├─ Register.ps1   使用人登记窗口
│  └─ install.bat / uninstall.bat
├─ scripts/          打包脚本、服务看护脚本
├─ docs/API.md       接口契约（认证、权限、端点、实时消息、错误码）
├─ tests/            自动化测试（接口回归 / UI / 远程协助链路）
│  └─ lib/chrome.js  测试用浏览器路径（CHROME_PATH 可覆盖）
├─ config.example.json  配置模板（复制为 config.json 后填写）
└─ start-server.bat
```

> 注：`server/auxdata.js` 曾名为 `aux.js`——Windows 把 `aux` 视为保留设备名，Git 无法读取该文件，故改名。

## 配置（config.json）

| 字段 | 说明 |
|---|---|
| port | 服务端口，默认 8899 |
| password | 首次启动创建 admin 账号的初始密码 |
| agentToken | 采集端上报密钥，首次启动自动生成 |
| agentServer | 采集端默认上报地址 |
| thermal.* | 温度告警阈值（CPU/显卡/内存/硬盘/主板）与邮件开关 |
| smtp.* | 告警邮箱（QQ 企业邮箱等 SMTP + 授权码） |

运行数据在 `data/hwasset.db`（SQLite）与 `data/signs/`（签名图片）；旧版 `data/*.json` 会在首次启动时自动导入并改名为 `.migrated` 留档。设置页内置每日 02:00 自动备份（保留 14 份，可调）与一键恢复，备份内容为数据库一致性快照、`data/signs/` 与 `config.json`，**不含屏幕截图**。`config.json` 采用临时文件 + rename 原子写入，并保留 `config.json.bak`；若文件损坏，启动时会自动从备份恢复，不会重新生成采集密钥。

## 测试与回归

```bash
npm install

npm run test:smoke                                   # 建隔离实例(8897) + 55 项核心回归
node tests/stocktake-budget-test.js                  # 盘点 / 预算页面 14 项（需先 prep）
node tests/backup-restore-test.js                    # 备份 / 恢复 11 项（需先 prep）
node tests/prep-v41-build.js                         # 建安全回归实例(8896)
node tests/run-security-check.js                     # 11 项安全回归
BASE=http://127.0.0.1:8899 ADMIN_PWD=<管理员密码> node tests/smoke-all.js   # 页面冒烟
```

测试依赖本机 Chrome，可用 `CHROME_PATH` 指定浏览器路径；实例地址/端口支持 `BASE`、`TEST_BASE`、`TEST_HOST`/`TEST_PORT` 环境变量，Windows / macOS / Linux 均可运行。测试实例与截图产物已在 `.gitignore` 中。

## 服务托管（Windows 计划任务）

| 任务名 | 作用 |
|---|---|
| `HWAssetServer` | 开机自启，进程异常退出自动重启 |
| `HWAssetServerWatchdog` | 每 5 分钟检查端口，掉线自动拉起 |

```powershell
Start-ScheduledTask  -TaskName HWAssetServer   # 立即启动
Get-NetTCPConnection -LocalPort 8899 -State Listen
```

## 服务托管（Linux · systemd）

```ini
[Unit]
Description=SXD HWAsset Server
After=network-online.target
Wants=network-online.target

[Service]
User=hwasset
Group=hwasset
WorkingDirectory=/opt/hwasset
ExecStart=/usr/bin/node backend/src/index.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```bash
dnf install -y gcc-c++ make python3       # 编译 better-sqlite3 需要
npm install --omit=dev
useradd -r -s /sbin/nologin hwasset
chown -R hwasset:hwasset /opt/hwasset
systemctl daemon-reload && systemctl enable --now hwasset
firewall-cmd --permanent --add-port=8899/tcp && firewall-cmd --reload   # firewalld
journalctl -u hwasset -f                                               # 运行日志
```

升级时只替换 `server/`、`public/` 与依赖，不要覆盖 `config.json` 和 `data/`。

## 已知限制

- **屏幕监控**：按设定间隔逐帧截图留档（不是视频流），服务端 5 秒限速、采集端最小 5 秒；常用 15–30 秒，属准实时。需要真实时画面请用「远程协助」（4–10 fps）。采集进程无窗口、无托盘，用户侧无感知。
- **磁盘保护**：截图目录剩余空间不足 2GB 时服务端自动停止接收截图并告警，避免写满磁盘影响整个系统。
- **锁屏/未登录**：采集端运行在交互式登录会话中，锁屏、未登录或 UAC 安全桌面下截图为黑屏。
- **截图不备份**：自动备份只含数据 JSON、签名单据与配置；截图按保留期（默认 7 天）自动清理，10 GB 磁盘建议保留 2–3 天或把间隔调到 30–60 秒。
- **纯 HTTP**：对外访问请套 HTTPS 反向代理，并设置 `TRUST_PROXY=1`，否则登录失败限流会把所有客户端识别为同一 IP。

## 常见问题

**网页打不开？** 看 `logs\server.log` 与 `logs\watchdog.log`；执行 `Start-ScheduledTask -TaskName HWAssetServer` 即可恢复。

**设备离线？** 超 6 分钟未上报判离线；检查采集端进程（`HwAssetAgent`），日志在 `%LOCALAPPDATA%\HwAsset\agent.log`。

**远程协助卡顿 / 无画面？** 被控电脑需运行 v5.0.0 采集端并在线；画面速率约 4-5 fps，受被控端屏幕分辨率与性能影响。

**忘记 admin 密码？** 停止服务，删掉数据库里的 admin 记录后重启，系统会用 config.json 的 password 重建：

```bash
systemctl stop hwasset
node -e "const D=require('better-sqlite3');const d=new D('/opt/hwasset/data/hwasset.db');d.prepare('delete from users where username=?').run('admin');d.close()"
systemctl start hwasset
```

## 更新记录

**2026-12 维护包（功能与数据结构兼容，无需迁移）**

- 修复设备清单导出返回「设备不存在」：`/api/devices/export` 被设备详情路由抢占
- 补齐扫码盘点 / 年度预算权限点（权限点总数 29 → 32），资产管理员默认具备盘点权限
- `config.json` 改为原子写入并保留 `.bak`；损坏时自动恢复，避免误生成新采集密钥导致全员离线
- 自动备份纳入 `data/signs/`，一键恢复时同步还原签名单据
- 采集端上报增加设备 ID 校验，杜绝 `__proto__` 等特殊键污染数据文件
- 远程协助保存设置时不再把未提交的帧率重置为默认值；畸形 Cookie、登录锁定计数加固
- 测试链路去除 Windows 硬编码，支持 `CHROME_PATH` / `BASE` 等环境变量，可在 macOS/Linux 复现
- 新增「扫码盘点」页面：创建任务、范围圈定、扫码核对、撤销、结束、CSV 导出
- 新增「年度预算」页面：资产/耗材预算维护，实际支出、结余与超支提示
- 权限键单一来源：路由权限映射由 `/api/session` 下发，前端不再维护硬编码副本；接口契约整理到 `docs/API.md`
- 前端抽出 `public/lib/{util,perm,api}.js` 基础设施层，页面代码仍保持零构建
- 修复手机端（≤900px）用户/日志/盘点/预算等表格整行被隐藏的问题：卡片式布局现在只作用于设备列表
- 采集端 `install.bat` / `Register.ps1` 默认服务器更新为 `http://192.168.100.25:8899`（编码与换行保持不变）
- 工程结构调整：前后端分为 `backend/` 与 `frontend/`，服务端按 routes/services/db/middleware 拆分，前端按 core/pages/assets 拆分，单文件控制在 600 行以内
- 数据层迁移到 SQLite（`data/hwasset.db`），首次启动自动导入旧 JSON；备份/恢复改为数据库快照
- 测试实例与密码重置改为直接操作 SQLite（`tests/lib/set-admin-pwd.js`）
- 屏幕监控：服务端增加 1GB 磁盘保护，采集端截图最小间隔降到 5 秒；生产实例按 30 秒 / 1280 宽 / 画质 75 / 保留 3 天启用
- `better-sqlite3` 固定 11.x，兼容部署机 Node 18，避免 13.x 在旧 Node 上启动崩溃
- 修复删除设备后重启又出现的数据库删除失效；备份前强制落盘（避免快照丢最近操作）并防止同秒备份目录互相覆盖
- 修复“存储路径迁移”在 SQLite 模式下的未定义变量与 WAL 一致性问题；新增 SIGTERM 优雅退出，重启/停止前落盘
- 远程文件操作支持 POSIX 绝对路径；新增备份/恢复回归测试，v41 用例顺序与 prep 自愈修正

## 安全建议

- 上线后立即修改 admin 初始密码，为每个使用人建独立账号（操作留痕可追责）
- 不要把 8899 直接暴露公网；外网访问请套 HTTPS 反向代理
- `config.json` 含密钥与邮箱授权码，已列入 .gitignore，切勿提交到仓库；同目录的 `config.json.bak`、`config.json.broken-*` 同样含敏感信息，拷贝/迁移后注意文件权限
