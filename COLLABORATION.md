# 协作交接说明（新成员必读）

> 项目：苏州首鑫达网络科技有限公司 IT 电脑硬件资产管理系统 v5.0.0
> 技术栈：Node.js + Express + ws（服务端） / PowerShell 2.0+ 兼容采集端 / 原生 JS 前端
> 服务器：`http://192.168.1.220:8899`（正式）· 本机开发默认 8899

## 一、仓库与目录

- 仓库：`https://github.com/Aidan-996/SXD-HWAsset.git`（main 为唯一稳定分支）
- `hwasset/server/` 服务端（Express，JSON 持久化，`data/` 目录原子写）
- `hwasset/public/` 前端（app.js / features.js / style.css，纯静态，改动即时生效）
- `hwasset/agent/` 采集端（HwAssetAgent.ps1 / install.bat / Register.ps1）
- `hwasset/scripts/` 打包与补丁脚本；`hwasset/tests/` 测试
- `config.json`（含密码/密钥）**不入库**，用 `config.example.json` 作模板

## 二、三条铁律（违反会直接弄坏采集端）

1. **`agent/install.bat` / `uninstall.bat` 必须 GBK + CRLF**——用能保存 GBK 编码的编辑器，别用 UTF-8 存。
2. **`agent/HwAssetAgent.ps1` / `Register.ps1` 必须 UTF-8 BOM**——无 BOM 会被 PS5.1 按 GBK 误解码报语法错。
3. 仓库已用 `.gitattributes` 把这 4 个文件锁定为 `-text`，并关闭了仓库级 `autocrlf`。**不要改动这两个配置文件**；提交前如改过采集端，用下面的命令自查：

```bash
python -c "
for f in ['agent/install.bat','agent/HwAssetAgent.ps1','agent/Register.ps1']:
    b=open(f,'rb').read()
    print(f,'CRLF行:',b.count(b'\r\n'),'纯LF行:',b.count(b'\n')-b.count(b'\r\n'),'BOM:',b[:3]==b'\xef\xbb\xbf')
b=open('agent/install.bat','rb').read(); b.decode('gbk'); print('install.bat GBK OK')
"
```

## 三、PowerShell 采集端已知大坑（改 agent 前必读）

1. 主循环必须整段 `try/catch`，否则任何未捕获异常让进程静默退出（现象：电脑开着却一直离线）。
2. `while($true)` 循环内的计时/计数变量必须加 `$script:` 前缀，否则心跳周期紊乱。
3. `(函数名 - $var)` 不是减法，会被解析成命令调用。
4. WMI 的 `LastBootUpTime` 可能返回 DMTF 字符串，必须用 `ManagementDateTimeConverter::ToDateTime()`，且不能和其它指标共用同一个 try。
5. 改完必须过 PS 解析器检查：

```powershell
$errs=$null;$t=$null
[System.Management.Automation.Language.Parser]::ParseFile("$PWD\agent\HwAssetAgent.ps1",[ref]$t,[ref]$errs)|Out-Null
$errs.Count   # 必须 0
```

## 四、提交前必跑的测试（全绿才能合入 main）

```bash
npm run test:smoke                  # v42-prep 建隔离实例(8897) + 55 项核心回归
node tests/prep-v41-build.js        # 建安全回归实例(8896)
node tests/run-security-check.js    # 11 项安全回归（自动起实例 + mock 上报）
BASE=http://127.0.0.1:8899 ADMIN_PWD=<管理员密码> node tests/smoke-all.js  # 11 个页面冒烟
BASE=http://127.0.0.1:8899 node tests/asset-status-col-test.js            # 使用状态列 10 项
BASE=http://127.0.0.1:8899 node tests/online-state-check.js               # 在线状态一致性
```

测试依赖 `puppeteer-core` 与本机 Chrome，浏览器路径可用 `CHROME_PATH` 指定；测试实例端口/地址已支持环境变量，不再写死 Windows 路径和内网 IP。

注意：`smoke-all.js` 的管理员密码用环境变量 `ADMIN_PWD` 传入，**不要把密码写进代码或文档**。

## 五、打包与部署约定

- 版本号当前钉在 **5.0.0**，修复并入重打包，不递增。
- 打包：同步改动到 `dist/SXD-HWAsset/` 后运行 `python hwasset/scripts/pack-release.py`，产出服务端包（含 node 运行时）与采集端包。
- 服务器 192.168.1.220 **只部署不开发**：改动在本地验证 → 提交 → 打包 → 按《新服务器部署与升级说明.txt》替换。
- 采集端改动需目标机重跑 `install.bat` 才生效；服务端改动需重启 8899 进程；前端静态文件即时生效。

## 六、Git 工作流

- `main` 受保护：改动走分支 + 合并前跑完第四节测试，禁止 `push --force`。
- 提交信息格式：`feat:/fix:/style:/docs: 一句话说明`。
- 合并/checkout 之后**必须**重跑第二条铁律的编码自查（换行符转换是本项目最大的历史事故来源）。
