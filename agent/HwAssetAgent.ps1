<#
  硬件资产管理系统 · Windows 采集端
  ------------------------------------------------------------
  纯 PowerShell 实现，无需安装任何运行时。
  开机随用户登录自动运行，定时把硬件配置与实时指标上报到服务端。

  手动运行示例：
    powershell -ExecutionPolicy Bypass -File HwAssetAgent.ps1 -Server http://192.168.1.10:8899 -Token 密钥
#>
[CmdletBinding()]
param(
    [string]$Server,
    [string]$Token,
    [string]$Department,
    [string]$Owner,
    [string]$AssetNo,
    [string]$Location,
    [int]$Interval = 0,
    [int]$InventoryEvery = 0,
    [switch]$Once
)

$ErrorActionPreference = 'Continue'
$AgentVersion = '5.0.0'
# OTA-TEST-MARKER-20261214
# OTA-TEST-MARKER-2-ROUND2
# DEBUG-TRIGGER-FOR-DIAG
# OTA-TEST-MARKER-2-ROUND2
# DEBUG-TRIGGER-FOR-DIAG
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition

# Hide own console quickly (launched Minimized; avoids Huorong hidden-PowerShell HIPS prompt)
if (-not $Once) {
    try {
        Add-Type -Namespace HwaCon -Name Hide -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);' -ErrorAction Stop
        $hwaHwnd = [HwaCon.Hide]::GetConsoleWindow()
        if ($hwaHwnd -ne [IntPtr]::Zero) { [void][HwaCon.Hide]::ShowWindow($hwaHwnd, 0) }
    } catch { }
}

# 内网采集端不应走 IE/系统代理，否则配置了强制代理的电脑会全部上报失败
try { [System.Net.WebRequest]::DefaultWebProxy = $null } catch { }
$ProgressPreference = 'SilentlyContinue'

# ---------- 老系统兼容层（PowerShell 2.0 / .NET 3.5，Win7 / WinXP 也能跑） ----------
# PS2 没有 Invoke-RestMethod / ConvertTo-Json / ConvertFrom-Json，这里等价实现

# ---------- 功能库（文件超千行拆分：基础库 + 采集库，缺失则无法运行） ----------
foreach ($f in @('HwAssetAgent.lib.ps1', 'HwAssetAgent.collect.ps1')) {
    $p = Join-Path $scriptDir $f
    if (Test-Path $p) { . $p } else { Write-Host ("[FATAL] 缺少功能库文件: " + $f); exit 1 }
}
# ---------- 兼容层结束 ----------


# ---------- 配置 ----------
$cfg = $null
$cfgPath = Join-Path $scriptDir 'agent.json'
if (Test-Path -LiteralPath $cfgPath) {
    try { $cfg = ConvertFrom-HwaJson (Read-HwaFileText $cfgPath) }
    catch {
        $cfg = $null
        Write-Host ('[警告] 配置文件解析失败，将使用命令行参数 / 默认值：' + $_.Exception.Message)
    }
}
if (-not $Server -and $cfg -and $cfg.server) { $Server = $cfg.server }
if (-not $Token -and $cfg -and $cfg.token) { $Token = $cfg.token }
if (-not $Department -and $cfg -and $cfg.department) { $Department = [string]$cfg.department }
if (-not $Owner -and $cfg -and $cfg.owner) { $Owner = [string]$cfg.owner }
if (-not $AssetNo -and $cfg -and $cfg.assetNo) { $AssetNo = [string]$cfg.assetNo }
if (-not $Location -and $cfg -and $cfg.location) { $Location = [string]$cfg.location }
if ($Department) { $Department = $Department.Trim() }
if ($Owner) { $Owner = $Owner.Trim() }
if ($AssetNo) { $AssetNo = $AssetNo.Trim() }
if ($Location) { $Location = $Location.Trim() }
if (-not $Interval -or $Interval -le 0) { $Interval = if ($cfg -and $cfg.interval) { [int]$cfg.interval } else { 15 } }
if (-not $InventoryEvery -or $InventoryEvery -le 0) { $InventoryEvery = if ($cfg -and $cfg.inventoryEvery) { [int]$cfg.inventoryEvery } else { 30 } }
# 上报（心跳）周期：默认 5 分钟一次；屏幕截图与行为记录仍按各自配置独立进行
if ($cfg -and $cfg.reportEvery) { $ReportEverySec = [int]$cfg.reportEvery } else { $ReportEverySec = 300 }
if ($Once) { $ReportEverySec = 0 }
if (-not $Server) { $Server = 'http://127.0.0.1:8899' }
$Server = $Server.TrimEnd('/')

# ---------- 日志 ----------
$logDir = $env:LOCALAPPDATA
if (-not $logDir) { $logDir = $env:USERPROFILE }
if (-not $logDir) { $logDir = $scriptDir }
try { $logDir = Join-Path $logDir 'HwAsset' } catch { $logDir = $scriptDir }
try { if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null } } catch { }
$logFile = Join-Path $logDir 'agent.log'

function Write-Log {
    param([string]$Msg, [string]$Level = 'INFO')
    $line = '{0} [{1}] {2}' -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'), $Level, $Msg
    if ($Once) { Write-Host $line }
    try {
        if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
        # 超过 1MB 轮转一份，保留上一次的日志便于回溯，而不是直接删掉
        if (Test-Path -LiteralPath $logFile) {
            $size = (Get-Item -LiteralPath $logFile).Length
            if ($size -gt 1MB) {
                $bak = $logFile + '.1'
                Remove-Item -LiteralPath $bak -Force -ErrorAction SilentlyContinue
                Move-Item -LiteralPath $logFile -Destination $bak -Force -ErrorAction SilentlyContinue
            }
        }
        Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
    } catch { }
}

function To-Text {
    param($Value)
    if ($null -eq $Value) { return $null }
    $s = [string]$Value
    $s = $s.Trim()
    if ($s -eq '') { return $null }
    return $s
}

function To-Int64 {
    param($Value)
    try { return [int64]$Value } catch { return 0 }
}

# 温度清洗：只接受 0~130℃ 的合理值，其余一律当无效（0 = 取不到）
function To-Temp {
    param($Value)
    try { $d = [double]$Value } catch { return 0 }
    if ($d -gt 0 -and $d -lt 130) { return [math]::Round($d, 1) }
    return 0
}

# ---------- 设备唯一标识 ----------
function Get-MachineId {
    $guid = ''
    try {
        $guid = (Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Cryptography' -Name MachineGuid -ErrorAction Stop).MachineGuid
    } catch { }
    # 克隆的虚拟机（VDA 模板机）MachineGuid 相同，联合计算机名即可区分不同克隆，
    # 且每台机器的 ID 稳定不变（不受重装/重启影响）
    $seed = ($guid + '|' + $env:COMPUTERNAME).ToLower()
    try {
        $sha = [System.Security.Cryptography.SHA256]::Create()
        try {
            $h = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($seed))
            return ([System.BitConverter]::ToString($h) -replace '-', '').ToLower()
        } finally { $sha.Dispose() }
    } catch { }
    try {
        $parts = @($env:COMPUTERNAME, (Get-WmiObject Win32_BIOS -ErrorAction Stop).SerialNumber) -join '|'
        $md5 = [System.Security.Cryptography.MD5]::Create()
        $hash = $md5.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($parts))
        return ([System.BitConverter]::ToString($hash) -replace '-', '').ToLower()
    } catch { }
    return ($env:COMPUTERNAME + '-' + $env:USERNAME).ToLower()
}


$script:scReady = $false
$script:shotFail = 0
$script:loopFail = 0
$script:cfgLogged = $false
$script:lastShotAt = 0
$script:lastApp = ''
$script:lastTitle = ''
$script:lastActAt = 0
$script:rmReady = $false

function Init-Native {
    if ($script:scReady) { return $true }
    try {
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
        Add-Type -AssemblyName System.Drawing -ErrorAction Stop
        Add-Type -Namespace HwMon -Name Native -MemberDefinition @'
[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }

[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern System.IntPtr GetForegroundWindow();

[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern uint GetWindowThreadProcessId(System.IntPtr hWnd, out uint pid);

[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
public static extern int GetWindowText(System.IntPtr hWnd, System.Text.StringBuilder text, int max);

[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool SetProcessDPIAware();

[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
public struct HWPOINT { public int x; public int y; }

[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
public struct HWCURSORINFO { public int cbSize; public int flags; public System.IntPtr hCursor; public HWPOINT pt; }

[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool GetCursorInfo(ref HWCURSORINFO pci);

[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool DrawIconEx(System.IntPtr hdc, int xLeft, int yTop, System.IntPtr hIcon, int cxWidth, int cyHeight, uint istepIfAniCur, System.IntPtr hbrFlickerFreeDraw, uint diFlags);

/* 取全局真实光标：位置 + 句柄。Cursor.Current 只反映本进程线程的光标，
   后台采集进程忙时是转圈/沙漏，画到截图上就是假的；GetCursorInfo 才是全系统的真实指针。
   返回 long[]{ x, y, hCursor }；光标隐藏时返回 null。 */
public static long[] CursorSnapshot() {
    HWCURSORINFO ci = new HWCURSORINFO();
    ci.cbSize = System.Runtime.InteropServices.Marshal.SizeOf(typeof(HWCURSORINFO));
    if (!GetCursorInfo(ref ci)) { return null; }
    if ((ci.flags & 1) == 0) { return null; }
    return new long[] { ci.pt.x, ci.pt.y, ci.hCursor.ToInt64() };
}

public static int IdleSeconds() {
    LASTINPUTINFO li = new LASTINPUTINFO();
    li.cbSize = (uint)System.Runtime.InteropServices.Marshal.SizeOf(li);
    if (!GetLastInputInfo(ref li)) { return 0; }
    return (int)(((uint)System.Environment.TickCount - li.dwTime) / 1000);
}
'@ -ErrorAction Stop
        try { [void][HwMon.Native]::SetProcessDPIAware() } catch { }
        $script:scReady = $true
    } catch {
        Write-Log ('监控组件初始化失败: ' + $_.Exception.Message) 'WARN'
        $script:scReady = $false
    }
    return $script:scReady
}

# ---------- 远程协助：鼠标 / 键盘注入 ----------
function Init-RemoteNative {
    if ($script:rmReady) { return $true }
    try {
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
        Add-Type -Namespace HwRemote -Name Input -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool SetCursorPos(int x, int y);

[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern void mouse_event(uint flags, uint dx, uint dy, int data, System.UIntPtr extra);

[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);

[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool SetForegroundWindow(System.IntPtr hWnd);

[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern System.IntPtr GetForegroundWindow();

[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern short GetAsyncKeyState(int vKey);

/* 会话结束兜底：释放物理/注入状态卡住的修饰键与鼠标键。
   网页端异常断开时 keyup 丢失，Alt 卡住会让远端所有双击都弹出"属性"。 */
public static void ReleaseStuckKeys() {
    int[] vks = new int[] { 0x10, 0x11, 0x12, 0x5B, 0x5C, 0x01, 0x02, 0x04 };
    foreach (int vk in vks) {
        if ((GetAsyncKeyState(vk) & 0x8000) != 0) {
            if (vk <= 0x04) {
                uint f = vk == 0x02 ? 0x0010u : vk == 0x04 ? 0x0040u : 0x0004u;
                mouse_event(f, 0, 0, 0, System.UIntPtr.Zero);
            } else {
                keybd_event((byte)vk, 0, 2u, System.UIntPtr.Zero);
            }
        }
    }
}
'@ -ErrorAction Stop
        $script:rmReady = $true
    } catch {
        Write-Log ('远程协助组件初始化失败: ' + $_.Exception.Message) 'WARN'
        $script:rmReady = $false
    }
    return $script:rmReady
}

function Invoke-RemoteInputs {
    param($Events)
    if (-not $Events) { return }
    if (-not (Init-RemoteNative)) { return }
    $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
    foreach ($e in @($Events)) {
        try {
            $t = [string]$e.t
            switch ($t) {
                'm' {
                    $x = [int]([double]$e.x * $vs.Width) + $vs.X
                    $y = [int]([double]$e.y * $vs.Height) + $vs.Y
                    [void][HwRemote.Input]::SetCursorPos($x, $y)
                }
                'c' {
                    # 补发的"抬起"事件可能不带坐标：此时只按键，不移动光标
                    if ($null -ne $e.x -and $null -ne $e.y) {
                        $x = [int]([double]$e.x * $vs.Width) + $vs.X
                        $y = [int]([double]$e.y * $vs.Height) + $vs.Y
                        [void][HwRemote.Input]::SetCursorPos($x, $y)
                    }
                    $down = ([int]$e.down -eq 1)
                    $b = [string]$e.b
                    if ($b -eq 'r') { $flag = $(if ($down) { 0x0008 } else { 0x0010 }) }
                    elseif ($b -eq 'm') { $flag = $(if ($down) { 0x0020 } else { 0x0040 }) }
                    else { $flag = $(if ($down) { 0x0002 } else { 0x0004 }) }
                    [HwRemote.Input]::mouse_event([uint32]$flag, 0, 0, 0, [System.UIntPtr]::Zero)
                }
                'w' {
                    $delta = [int]$e.d
                    [HwRemote.Input]::mouse_event([uint32]0x0800, 0, 0, $delta, [System.UIntPtr]::Zero)
                }
                'k' {
                    $vk = [int]$e.vk
                    if ($vk -le 0 -or $vk -gt 255) { continue }
                    $down = ([int]$e.down -eq 1)
                    $flag = $(if ($down) { 0 } else { 2 })
                    [HwRemote.Input]::keybd_event([byte]$vk, 0, [uint32]$flag, [System.UIntPtr]::Zero)
                }
                'txt' {
                    $s = [string]$e.s
                    if (-not $s) { continue }
                    try {
                        [System.Windows.Forms.Clipboard]::SetText($s)
                        [System.Windows.Forms.SendKeys]::SendWait('^v')
                    } catch {
                        Write-Log ('远程文字输入失败: ' + $_.Exception.Message) 'WARN'
                    }
                }
            }
        } catch { }
    }
}

function Get-IdleSeconds {
    if (-not (Init-Native)) { return 0 }
    try { return [int][HwMon.Native]::IdleSeconds() } catch { return 0 }
}

function Get-ForegroundApp {
    $r = @{ app = ''; title = '' }
    if (-not (Init-Native)) { return $r }
    try {
        $h = [HwMon.Native]::GetForegroundWindow()
        if ($h -eq [System.IntPtr]::Zero) { return $r }
        $wpid = [uint32]0
        [void][HwMon.Native]::GetWindowThreadProcessId($h, [ref]$wpid)
        if ($wpid -gt 0) {
            $p = Get-Process -Id $wpid -ErrorAction SilentlyContinue
            if ($p) { $r.app = [string]$p.ProcessName }
        }
        $sb = New-Object System.Text.StringBuilder 512
        [void][HwMon.Native]::GetWindowText($h, $sb, 512)
        $r.title = [string]$sb.ToString()
    } catch { }
    return $r
}


function Test-RemoteSession {
    if ($Once) { return $false }
    try {
        $u = $Server + '/api/agent/remote?device=' + [uri]::EscapeDataString($machineId)
        $r = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri $u -Method GET -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 8)
        if ($r.fileReq) { Invoke-FileCmd -Cmd $r.fileReq }
        if ($r.mode -eq 'active') {
            Start-RemoteSession -Info $r
            return $true
        }
    } catch { }
    return $false
}

# 主循环的等待：按秒切片，期间持续应答远程协助请求
function Wait-Tick {
    param([int]$Seconds)
    if ($Seconds -le 0) { return }
    for ($i = 0; $i -lt $Seconds; $i++) {
        # 每 2 秒应答一次远程协助请求：发起后最快 2 秒内出画面（原来 4 秒，用户感觉"点了没反应"）
        if (($i % 2) -eq 0) { [void](Test-RemoteSession) }
        Start-Sleep -Seconds 1
    }
}

function Send-Activity {
    param([int]$IdleSec)
    try {
        $fg = Get-ForegroundApp
        $now = Now-UnixMs
        $app = $fg.app
        $title = $fg.title
        if ($IdleSec -ge [int]$screenCfg.idleSeconds) { $app = 'idle'; $title = '' }
        if (-not $app) { return }
        $changed = ($app -ne $script:lastApp) -or ($title -ne $script:lastTitle)
        $stale = ($now - $script:lastActAt) -ge 300000
        if (-not ($changed -or $stale)) { return }

        $payload = @{
            id    = $machineId
            app   = $app
            title = $title
            at    = $now
            idle  = $IdleSec
            ev    = $(if ($changed) { 'focus' } else { 'beat' })
        }
        # 失败时不要推进游标，否则这段时间的窗口标题就永远补不回来了
        Invoke-HwaHttp -Uri ($Server + '/api/agent/activity') -Method POST -Body (ConvertTo-HwaJson $payload) `
            -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Agent-Token' = $Token } `
            -TimeoutSec 10 | Out-Null
        $script:lastApp = $app
        $script:lastTitle = $title
        $script:lastActAt = $now
    } catch { }
}

# ---------- 上报 ----------
function Get-PrimaryNet {
    try {
        $adapters = @(Get-WmiObject Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=True' -ErrorAction Stop)
        $picked = $adapters | Where-Object { $_.DefaultIPGateway } | Select-Object -First 1
        if (-not $picked) { $picked = $adapters | Select-Object -First 1 }
        if ($picked) {
            $ip = ''
            if ($picked.IPAddress) {
                $ip = @($picked.IPAddress | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' -and $_ -notmatch '^169\.254\.' })[0]
            }
            return @{ ip = $ip; mac = $picked.MACAddress }
        }
    } catch { }
    return @{ ip = ''; mac = '' }
}

function Send-Report {
    param([hashtable]$Payload)
    $headers = @{ 'X-Agent-Token' = $Token }
    $resp = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri ($Server + '/api/report') -Method POST -Body (ConvertTo-HwaJson $Payload) `
        -ContentType 'application/json; charset=utf-8' -Headers $headers -TimeoutSec 20)
    return $resp
}

# ---------- 主流程 ----------
# 单实例保护：优先用命名互斥体（原子、可靠），失败时回退到命令行扫描
$script:InstanceMutex = $null
$gotMutex = $false
try {
    $script:InstanceMutex = New-Object System.Threading.Mutex($false, 'Global\HwAssetAgent_v5')
    $gotMutex = $script:InstanceMutex.WaitOne(0)
} catch {
    $gotMutex = $false
}
if (-not $gotMutex) {
    try {
        $dup = Get-WmiObject Win32_Process -ErrorAction SilentlyContinue | Where-Object {
            $_.ProcessId -ne $PID -and $_.CommandLine -like '*HwAssetAgent.ps1*'
        }
        # 互斥体创建失败时，只有确实存在其它采集端进程才退出
        if ($dup) {
            $real = @($dup | Where-Object { $_.ProcessId -ne $PID })
            if ($real.Count -gt 0) {
                Write-Log '检测到已有采集端实例，本次不重复启动'
                exit 0
            }
        }
    } catch { }
    # 互斥体被残留句柄占住但已无其它实例：强制重置，避免开机后采集端「起了但不干活」
    try {
        $script:InstanceMutex = New-Object System.Threading.Mutex($true, 'Global\HwAssetAgent_v5')
        $gotMutex = $true
    } catch { }
}
# 退出时释放互斥体（进程结束系统也会自动释放）
function Release-AgentMutex {
    if ($script:InstanceMutex) {
        try { $script:InstanceMutex.ReleaseMutex() } catch { }
        try { $script:InstanceMutex.Dispose() } catch { }
        $script:InstanceMutex = $null
    }
}

Write-Log ('采集端启动 v{0}  服务器={1}  心跳={2}s  屏幕循环={3}s' -f $AgentVersion, $Server, $ReportEverySec, $Interval)

$machineId = Get-MachineId
Write-Log ('设备唯一标识: ' + $machineId)

if (-not $Once) {
    try { Start-HwaDesktopOsd } catch { }
}

$inventory = $null
$software = $null
$sysinfo = $null
$cycle = 0
$script:failCount = 0
$script:nextReportAt = 0        # 下一次全量上报的时间戳（失败会退避，避免每 15 秒重跑一遍 WMI）
$script:retryDelaySec = 0       # 当前失败退避秒数
$script:lastCfgSyncAt = 0
$script:cfgMtime = $null
$script:lastUsb = ''
$script:blReported = New-Object System.Collections.ArrayList
try { if (Test-Path -LiteralPath $cfgPath) { $script:cfgMtime = (Get-Item -LiteralPath $cfgPath).LastWriteTimeUtc.Ticks } } catch { }
$markBase = $env:ProgramData
if (-not $markBase) { $markBase = $env:ALLUSERSPROFILE }
if (-not $markBase) { $markBase = $scriptDir }
try { $markDir = Join-Path $markBase 'HwAsset' } catch { $markDir = $scriptDir }
$markPath = Join-Path $markDir 'agent.last'
try { if (-not (Test-Path -LiteralPath $markDir)) { New-Item -ItemType Directory -Path $markDir -Force | Out-Null } } catch { }

# 登记信息热加载：重新运行 Register.ps1 或网页改过信息后，无需重启采集端即可生效
function Reload-AgentConfig {
    if (-not (Test-Path -LiteralPath $cfgPath)) { return }
    try {
        $it = Get-Item -LiteralPath $cfgPath
        if ($script:cfgMtime -and $it.LastWriteTimeUtc.Ticks -eq $script:cfgMtime) { return }
        $c = ConvertFrom-HwaJson (Read-HwaFileText $cfgPath)
        $script:cfgMtime = $it.LastWriteTimeUtc.Ticks
        if ($c.owner) { $script:Owner = ([string]$c.owner).Trim() }
        if ($c.department) { $script:Department = ([string]$c.department).Trim() }
        if ($c.assetNo) { $script:AssetNo = ([string]$c.assetNo).Trim() }
        if ($c.location) { $script:Location = ([string]$c.location).Trim() }
        if ($c.server) { $script:Server = ([string]$c.server).TrimEnd('/') }
        if ($c.token) { $script:Token = [string]$c.token }
        Write-Log '检测到 agent.json 变更，已重新加载登记信息'
    } catch {
        Write-Log ('重新加载 agent.json 失败: ' + $_.Exception.Message) 'WARN'
    }
}

while ($true) {
    # 主循环必须整段兜底：任何未捕获异常都会让进程永久退出，
    # 而且日志里什么都不会留下（表现为「电脑开着但一直显示离线」）。
    try {
    $cycle++
    $nowTick = Now-UnixMs
    $dueReport = ($script:nextReportAt -le 0) -or ($nowTick -ge $script:nextReportAt)
    $dueCfg = ($script:lastCfgSyncAt -le 0) -or (($nowTick - $script:lastCfgSyncAt) -ge 60000)

    # 心跳标记：供本机看门狗判断采集端是否还活着
    if (-not $Once) {
        try { Set-Content -LiteralPath $markPath -Value $nowTick -ErrorAction Stop } catch { }
    }

    # 配置同步独立计时，绝不能把它当成"该上报了"的条件（否则每 60 秒就全量采一次）
    if ($dueCfg -and -not $Once) {
        try { Sync-MonitorConfig } catch { }
        $script:lastCfgSyncAt = $nowTick
        Reload-AgentConfig
        if (-not $Once) {
            try { Update-HwaFromServer } catch { Write-Log ('在线更新执行失败: ' + $_.Exception.Message) 'WARN' }
        }
        if (-not $script:cfgLogged) {
            $script:cfgLogged = $true
            Write-Log ('监控配置已同步：截图={0} 间隔={1}s 画质={2} 最大宽={3} 仅活动时={4} 空闲阈值={5}s 行为记录={6}' -f `
                $screenCfg.enabled, $screenCfg.interval, $screenCfg.quality, $screenCfg.maxWidth, $screenCfg.onlyActive, $screenCfg.idleSeconds, $screenCfg.activity)
        }
    }

    # ---------- RMM 运维轮询（命令 / USB / 黑名单 / 分发），独立容错不影响主流程 ----------
    if (-not $Once) {
    try { [System.IO.File]::AppendAllText('C:\\ProgramData\\HwAsset\\rmm-tick.log', 'rmm-tick ' + (Get-Date -Format HH:mm:ss) + "`r`n", [Text.Encoding]::UTF8) } catch {}
        try {
            $cmdResp = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri ($Server + '/api/agent/cmd-poll?id=' + $machineId) -Method GET -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 10)
            if ($cmdResp.cmd) {
                Write-Log ('收到远程命令: ' + [string]$cmdResp.cmd)
                $out = Invoke-HwaCmdLocal -Cmd ([string]$cmdResp.cmd)
                Invoke-HwaHttp -Uri ($Server + '/api/agent/cmd-result') -Method POST -Headers @{ 'X-Agent-Token' = $Token } -ContentType 'application/json' -Body (ConvertTo-HwaJson @{ id = $machineId; cmd = [string]$cmdResp.cmd; output = $out }) -TimeoutSec 15 | Out-Null
            }
        } catch { }
        try {
            $usb = Get-HwaUsbDrives
            if ($usb -ne $script:lastUsb) {
                if ($usb -ne '') {
                    Invoke-HwaHttp -Uri ($Server + '/api/agent/event') -Method POST -Headers @{ 'X-Agent-Token' = $Token } -ContentType 'application/json' -Body (ConvertTo-HwaJson @{ id = $machineId; type = 'usb'; detail = $usb }) -TimeoutSec 10 | Out-Null
                }
                $script:lastUsb = $usb
            }
        } catch { }
        try {
            if ($screenCfg.blacklist -and $screenCfg.blacklist.Count -gt 0) {
                $hit = Get-HwaBlacklistHit -Names ([string[]]$screenCfg.blacklist)
                if ($hit -and -not $script:blReported.Contains($hit)) {
                    Invoke-HwaHttp -Uri ($Server + '/api/agent/event') -Method POST -Headers @{ 'X-Agent-Token' = $Token } -ContentType 'application/json' -Body (ConvertTo-HwaJson @{ id = $machineId; type = 'blacklist'; detail = $hit }) -TimeoutSec 10 | Out-Null
                    $script:blReported.Add($hit) | Out-Null
                }
            }
        } catch { }
        try {
            $distResp = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri ($Server + '/api/agent/dist-poll?id=' + $machineId) -Method GET -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 10)
            if ($distResp.pkgId) {
                Write-Log ('收到软件分发任务: ' + [string]$distResp.name)
                $rc = 0
                try {
                    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('hwa_dist_' + [string]$distResp.pkgId)
                    Invoke-HwaDownload -Uri ($Server + [string]$distResp.url) -OutFile $tmp -Token $Token
                    if ([string]$distResp.filename -like '*.msi') {
                        $p = Start-Process msiexec.exe -ArgumentList ('/i "' + $tmp + '" ' + [string]$distResp.args + ' /quiet /norestart') -Wait -PassThru -WindowStyle Hidden
                        $rc = $p.ExitCode
                    } else {
                        $p = Start-Process -FilePath $tmp -ArgumentList ([string]$distResp.args) -Wait -PassThru -WindowStyle Hidden
                        $rc = $p.ExitCode
                    }
                    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
                } catch { $rc = -1; Write-Log ('分发安装失败: ' + $_.Exception.Message) 'WARN' }
                Invoke-HwaHttp -Uri ($Server + '/api/agent/dist-status') -Method POST -Headers @{ 'X-Agent-Token' = $Token } -ContentType 'application/json' -Body (ConvertTo-HwaJson @{ id = $machineId; pkgId = [string]$distResp.pkgId; code = $rc }) -TimeoutSec 15 | Out-Null
                Write-Log ('软件分发完成: ' + [string]$distResp.name + ' 退出码=' + $rc)
            }
        } catch { }
    }
    if (-not $dueReport -and -not $Once) {
        # 未到心跳时间：只处理屏幕截图 / 行为记录
        if ($screenCfg.enabled -or $screenCfg.activity) {
            try {
                $idleSec = Get-IdleSeconds
                if ($screenCfg.activity) { Send-Activity -IdleSec $idleSec }
                if ($screenCfg.enabled) {
                    $gap = [int]$screenCfg.interval * 1000
                    if ($gap -lt 5000) { $gap = 5000 }
                    $isActive = (-not $screenCfg.onlyActive) -or ($idleSec -lt [int]$screenCfg.idleSeconds)
                    $nowMs = Now-UnixMs
                    if ($isActive -and (($nowMs - $script:lastShotAt) -ge $gap)) {
                        Send-ScreenShot
                        $script:lastShotAt = $nowMs
                    }
                }
            } catch { }
        }
        Wait-Tick -Seconds $Interval
        continue
    }

    try {
        if (-not $inventory -or ($cycle - 1) % $InventoryEvery -eq 0 -or $dueReport) {
            $inventory = Get-Inventory
            $software = Get-HwaSoftware
            $sysinfo = Get-HwaSysInfo
            if ($dueReport) { Write-Log '硬件清单已刷新（心跳上报）' }
        }

        $os = Get-WmiObject Win32_OperatingSystem -ErrorAction SilentlyContinue
        $cs = Get-WmiObject Win32_ComputerSystem -ErrorAction SilentlyContinue
        $net = Get-PrimaryNet
        $metrics = Get-Metrics

        # 全机温度（每次心跳采一次：CPU / 显卡 / 内存 / 硬盘 / 主板）
        $thermal = $null
        try { $thermal = Get-Thermals -Inventory $inventory } catch { $thermal = $null }
        if ($thermal -and $thermal.cpu -gt 0 -and $inventory.cpu) { $inventory.cpuTemp = $thermal.cpu }

        $userName = ''
        if ($cs -and $cs.UserName) { $userName = [string]$cs.UserName }

        $payload = @{
            id             = $machineId
            hostname       = $env:COMPUTERNAME
            ip             = $net.ip
            mac            = $net.mac
            user           = $userName
            department     = $Department
            owner          = $Owner
            assetNo        = $AssetNo
            location       = $Location
            domain         = $(if ($cs) { [string]$cs.Domain } else { '' })
            os             = $(if ($os) { [string]$os.Caption } else { '' })
            osVersion      = $(if ($os) { [string]$os.Version } else { '' })
            arch           = $env:PROCESSOR_ARCHITECTURE
            agentVersion   = $AgentVersion
            hardware       = $inventory
            metrics        = $metrics
            thermal        = $thermal
            software       = $software
            sysinfo        = $sysinfo
        }

        $r = Send-Report -Payload $payload
        if ($script:failCount -gt 0) { Write-Log ('上报已恢复（此前连续失败 {0} 次）' -f $script:failCount) }
        $script:failCount = 0
        $script:retryDelaySec = 0
        $script:nextReportAt = (Now-UnixMs) + $ReportEverySec * 1000
        if ($Once) { Write-Log ('上报成功: ' + (ConvertTo-HwaJson $r)) }

        # ---- 屏幕监控与行为记录（开关由服务端下发，管理员在网页上控制）----
        if ($screenCfg.enabled -or $screenCfg.activity) {
            $idleSec = Get-IdleSeconds
            if ($screenCfg.activity) { Send-Activity -IdleSec $idleSec }
            if ($screenCfg.enabled -and -not $Once) {
                $gap = [int]$screenCfg.interval * 1000
                if ($gap -lt 5000) { $gap = 5000 }
                $isActive = (-not $screenCfg.onlyActive) -or ($idleSec -lt [int]$screenCfg.idleSeconds)
                $nowMs = Now-UnixMs
                if ($isActive -and (($nowMs - $script:lastShotAt) -ge $gap)) {
                    Send-ScreenShot
                    $script:lastShotAt = $nowMs
                }
            }
        }
    } catch {
        $script:failCount++
        # 失败退避：15 → 30 → 60 → 120 → 300 秒封顶，避免断网时每 15 秒重跑一遍全量硬件清点
        if ($script:retryDelaySec -le 0) { $script:retryDelaySec = 15 } else { $script:retryDelaySec = [Math]::Min(300, $script:retryDelaySec * 2) }
        $script:nextReportAt = (Now-UnixMs) + $script:retryDelaySec * 1000
        if ($script:failCount -le 3 -or $script:failCount % 10 -eq 0) {
            Write-Log ('上报失败({0}次)，{1} 秒后重试：{2}' -f $script:failCount, $script:retryDelaySec, $_.Exception.Message) 'WARN'
        }
        # 安装自检（-Once）：失败必须返回非 0，install.bat 才能提示用户
        if ($Once) {
            Write-Log ('首次上报失败：' + $_.Exception.Message) 'ERROR'
            Release-AgentMutex
            exit 1
        }
    }

    if ($Once) { break }
    Wait-Tick -Seconds $Interval
    } catch {
        # 记录异常并继续下一轮，绝不让采集端静默死掉
        $script:loopFail++
        if ($script:loopFail -le 5 -or $script:loopFail % 20 -eq 0) {
            Write-Log ('主循环异常(' + $script:loopFail + ')，继续运行: ' + $_.Exception.Message) 'ERROR'
        }
        try { Set-Content -LiteralPath $markPath -Value (Now-UnixMs) -ErrorAction Stop } catch { }
        Start-Sleep -Seconds 15
    }
}

Release-AgentMutex
Write-Log '采集端退出'
