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
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition

# 内网采集端不应走 IE/系统代理，否则配置了强制代理的电脑会全部上报失败
try { [System.Net.WebRequest]::DefaultWebProxy = $null } catch { }
$ProgressPreference = 'SilentlyContinue'

# ---------- 老系统兼容层（PowerShell 2.0 / .NET 3.5，Win7 / WinXP 也能跑） ----------
# PS2 没有 Invoke-RestMethod / ConvertTo-Json / ConvertFrom-Json，这里等价实现
function Read-HwaFileText {
    param([string]$Path)
    if (-not ([System.IO.File]::Exists($Path))) { return $null }
    try { return [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8) } catch { return $null }
}

# ---------- 纯 PS2 的 JSON 解析器（递归下降，无任何编译依赖） ----------
$script:hwaJText = ''
$script:hwaJPos = 0

function HwaJSkipWs {
    while ($script:hwaJPos -lt $script:hwaJText.Length) {
        $c = $script:hwaJText[$script:hwaJPos]
        if ($c -eq ' ' -or $c -eq "`t" -or $c -eq "`n" -or $c -eq "`r") { $script:hwaJPos++ } else { break }
    }
}

function HwaJVal {
    HwaJSkipWs
    if ($script:hwaJPos -ge $script:hwaJText.Length) { return $null }
    $c = [string]$script:hwaJText[$script:hwaJPos]
    if ($c -eq '{') { return (HwaJObj) }
    if ($c -eq '[') { return (HwaJArr) }
    if ($c -eq '"') { return (HwaJStr) }
    if ($c -ceq 't') { $script:hwaJPos += 4; return $true }
    if ($c -ceq 'f') { $script:hwaJPos += 5; return $false }
    if ($c -ceq 'n') { $script:hwaJPos += 4; return $null }
    return (HwaJNum)
}

function HwaJObj {
    $d = @{}
    $script:hwaJPos++
    HwaJSkipWs
    if ($script:hwaJPos -lt $script:hwaJText.Length -and ([string]$script:hwaJText[$script:hwaJPos]) -eq '}') {
        $script:hwaJPos++
        return $d
    }
    while ($true) {
        HwaJSkipWs
        $k = HwaJStr
        HwaJSkipWs
        $script:hwaJPos++
        $v = HwaJVal
        $d[$k] = $v
        HwaJSkipWs
        if ($script:hwaJPos -ge $script:hwaJText.Length) { break }
        $c = [string]$script:hwaJText[$script:hwaJPos]
        if ($c -eq ',') { $script:hwaJPos++; continue }
        if ($c -eq '}') { $script:hwaJPos++; break }
        break
    }
    return $d
}

function HwaJArr {
    $l = @()
    $script:hwaJPos++
    HwaJSkipWs
    if ($script:hwaJPos -lt $script:hwaJText.Length -and ([string]$script:hwaJText[$script:hwaJPos]) -eq ']') {
        $script:hwaJPos++
        return $l
    }
    while ($true) {
        $v = HwaJVal
        $l = $l + @($v)
        HwaJSkipWs
        if ($script:hwaJPos -ge $script:hwaJText.Length) { break }
        $c = [string]$script:hwaJText[$script:hwaJPos]
        if ($c -eq ',') { $script:hwaJPos++; continue }
        if ($c -eq ']') { $script:hwaJPos++; break }
        break
    }
    return $l
}

function HwaJStr {
    $sb = New-Object System.Text.StringBuilder
    $script:hwaJPos++
    while ($script:hwaJPos -lt $script:hwaJText.Length) {
        $c = $script:hwaJText[$script:hwaJPos]
        if ($c -eq '\') {
            $script:hwaJPos++
            if ($script:hwaJPos -ge $script:hwaJText.Length) { break }
            $e = $script:hwaJText[$script:hwaJPos]
            if ($e -eq 'n') { [void]$sb.Append("`n") }
            elseif ($e -eq 'r') { [void]$sb.Append("`r") }
            elseif ($e -eq 't') { [void]$sb.Append("`t") }
            elseif ($e -eq 'u') {
                $hex = $script:hwaJText.Substring($script:hwaJPos + 1, 4)
                try { [void]$sb.Append([char][Convert]::ToInt32($hex, 16)) } catch { }
                $script:hwaJPos += 4
            }
            else { [void]$sb.Append($e) }
            $script:hwaJPos++
        }
        elseif (([string]$c) -eq '"') { $script:hwaJPos++; break }
        else { [void]$sb.Append($c); $script:hwaJPos++ }
    }
    return $sb.ToString()
}

function HwaJNum {
    $st = $script:hwaJPos
    while ($script:hwaJPos -lt $script:hwaJText.Length) {
        $c = [string]$script:hwaJText[$script:hwaJPos]
        if ('-+.eE0123456789'.IndexOf($c) -ge 0) { $script:hwaJPos++ } else { break }
    }
    $t = $script:hwaJText.Substring($st, $script:hwaJPos - $st)
    if ($t -match '[.eE]') {
        $d = 0.0
        try { $d = [double]::Parse($t, [System.Globalization.CultureInfo]::InvariantCulture) } catch { $d = 0.0 }
        return $d
    }
    return [int64]$t
}

function ConvertFrom-HwaJson {
    param([string]$Text)
    if ([string]::IsNullOrEmpty($Text)) { return $null }
    $script:hwaJText = $Text
    $script:hwaJPos = 0
    try { return (HwaJVal) } catch { return $null }
}

# 自写 JSON 序列化：支持 哈希表/数组/字符串/数字/布尔/null/PSCustomObject
function ConvertTo-HwaJson {
    param($Value)
    $inv = [System.Globalization.CultureInfo]::InvariantCulture
    function HwaEsc([string]$s) {
        $sb = New-Object System.Text.StringBuilder
        [void]$sb.Append('"')
        foreach ($ch in $s.ToCharArray()) {
            if ($ch -eq '"') { [void]$sb.Append('\"') }
            elseif ($ch -eq '\') { [void]$sb.Append('\\') }
            elseif ($ch -eq "`n") { [void]$sb.Append('\n') }
            elseif ($ch -eq "`r") { [void]$sb.Append('\r') }
            elseif ($ch -eq "`t") { [void]$sb.Append('\t') }
            elseif ([int]$ch -lt 32) { [void]$sb.Append(('\u{0:x4}' -f [int]$ch)) }
            else { [void]$sb.Append($ch) }
        }
        [void]$sb.Append('"')
        return $sb.ToString()
    }
    function HwaSer($v, [int]$d) {
        if ($null -eq $v) { return 'null' }
        if ($v -is [bool]) { if ($v) { return 'true' } else { return 'false' } }
        if ($v -is [string]) { return (HwaEsc $v) }
        if ($v -is [int] -or $v -is [long] -or $v -is [int16] -or $v -is [byte] -or `
            $v -is [double] -or $v -is [single] -or $v -is [decimal]) {
            return $v.ToString($inv)
        }
        if ($d -ge 12) { return '"..."' }
        if ($v -is [System.Collections.IDictionary]) {
            $parts = @()
            foreach ($k in $v.Keys) { $parts += ((HwaEsc ([string]$k)) + ':' + (HwaSer $v[$k] ($d + 1))) }
            return '{' + ($parts -join ',') + '}'
        }
        if ($v -is [System.Management.Automation.PSCustomObject]) {
            $parts = @()
            foreach ($pp in $v.PSObject.Properties) { $parts += ((HwaEsc ([string]$pp.Name)) + ':' + (HwaSer $pp.Value ($d + 1))) }
            return '{' + ($parts -join ',') + '}'
        }
        if ($v -is [System.Collections.IEnumerable]) {
            $parts = @()
            foreach ($x in $v) { $parts += (HwaSer $x ($d + 1)) }
            return '[' + ($parts -join ',') + ']'
        }
        return (HwaEsc ([string]$v))
    }
    return (HwaSer $Value 0)
}

function Is-Blank([string]$s) {
    if ([string]::IsNullOrEmpty($s)) { return $true }
    return ($s.Trim().Length -eq 0)
}

$script:hwaEpoch = [datetime]'1970-01-01'
function Now-UnixMs {
    return [int64](((Get-Date).ToUniversalTime() - $script:hwaEpoch).TotalMilliseconds)
}

function Invoke-HwaHttp {
    param(
        [string]$Uri,
        [string]$Method = 'GET',
        [string]$Body = '',
        [string]$InFile = '',
        [string]$ContentType = '',
        [int]$TimeoutSec = 15,
        [hashtable]$Headers = $null
    )
    # 优先 WinHttp COM（XP/Win7/Win10 都自带，不经过 .NET 配置系统，最稳）
    $wh = $null
    try { $wh = New-Object -ComObject WinHttp.WinHttpRequest.5.1 } catch { $wh = $null }
    if ($wh) {
        # 强制直连：有的电脑配了系统/IE 代理，会把内网上报也走代理导致全部失败
        try { [void]$wh.SetProxy(0, '', '') } catch { try { [void]$wh.SetProxy(0) } catch { } }
        [void]$wh.SetTimeouts(10000, 10000, ($TimeoutSec * 1000), ($TimeoutSec * 1000))
        $wh.Open($Method, $Uri, $false)
        if ($Headers) {
            foreach ($k in @($Headers.Keys)) { $wh.SetRequestHeader([string]$k, [string]$Headers[$k]) }
        }
        if ($ContentType) { $wh.SetRequestHeader('Content-Type', $ContentType) }
        if ($Method -eq 'POST' -or $Method -eq 'PUT') {
            if ($InFile) { $wh.Send([System.IO.File]::ReadAllBytes($InFile)) }
            elseif ($Body -ne '') { $wh.Send($Body) }
            else { $wh.Send() }
        } else {
            $wh.Send()
        }
        [void]$wh.WaitForResponse($TimeoutSec)
        if ([int]$wh.Status -ge 400) {
            throw ('HTTP ' + [int]$wh.Status + ': ' + [string]$wh.ResponseText)
        }
        return [string]$wh.ResponseText
    }
    # 回退：HttpWebRequest
    $req = [System.Net.HttpWebRequest]::Create($Uri)
    $req.Method = $Method
    $req.Timeout = $TimeoutSec * 1000
    $req.ReadWriteTimeout = $TimeoutSec * 1000
    try { $req.ServicePoint.Expect100Continue = $false } catch { }
    if ($ContentType) { $req.ContentType = $ContentType }
    if ($Headers) {
        foreach ($k in @($Headers.Keys)) { $req.Headers[$k] = [string]$Headers[$k] }
    }
    if ($Method -eq 'POST' -or $Method -eq 'PUT') {
        if ($InFile) { $data = [System.IO.File]::ReadAllBytes($InFile) }
        else { $data = [System.Text.Encoding]::UTF8.GetBytes($Body) }
        $req.ContentLength = $data.Length
        $rs = $req.GetRequestStream()
        $rs.Write($data, 0, $data.Length)
        $rs.Close()
    }
    try { $resp = $req.GetResponse() }
    catch [System.Net.WebException] {
        $er = $_.Exception.Response
        if ($er) {
            $etext = ''
            try {
                $esr = New-Object System.IO.StreamReader($er.GetResponseStream(), [System.Text.Encoding]::UTF8)
                $etext = $esr.ReadToEnd()
                $esr.Close()
            } catch { }
            throw ('HTTP ' + [int]$er.StatusCode + ': ' + $etext)
        }
        throw
    }
    $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
    $out = $sr.ReadToEnd()
    $sr.Close()
    $resp.Close()
    return $out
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
    try {
        $guid = (Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Cryptography' -Name MachineGuid -ErrorAction Stop).MachineGuid
        if ($guid) { return $guid.ToLower() }
    } catch { }
    try {
        $parts = @($env:COMPUTERNAME, (Get-WmiObject Win32_BIOS -ErrorAction Stop).SerialNumber) -join '|'
        $md5 = [System.Security.Cryptography.MD5]::Create()
        $hash = $md5.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($parts))
        return ([System.BitConverter]::ToString($hash) -replace '-', '').ToLower()
    } catch { }
    return ($env:COMPUTERNAME + '-' + $env:USERNAME).ToLower()
}

# ---------- 硬件清单 ----------
function Get-Inventory {
    $inv = @{}

    # 系统 + 机型判定
    try {
        $cs = Get-WmiObject Win32_ComputerSystem -ErrorAction Stop
        $csp = Get-WmiObject Win32_ComputerSystemProduct -ErrorAction SilentlyContinue

        # 机箱类型（SMBIOS ChassisTypes）：8/9/10/14/30/31/32 便携类，23/28/29 机架类，13 一体机
        $chassis = @()
        try {
            foreach ($se in @(Get-WmiObject Win32_SystemEnclosure -ErrorAction Stop)) {
                foreach ($t in @($se.ChassisTypes)) { $chassis += [int]$t }
            }
        } catch { }
        # 是否存在电池（笔记本几乎都有，台式机一般没有）
        $hasBattery = $false
        try { $hasBattery = (@(Get-WmiObject Win32_Battery -ErrorAction Stop).Count -gt 0) } catch { }

        $chassisLaptop = $false
        $chassisServer = $false
        $chassisAio = $false
        foreach ($t in $chassis) {
            if (@(8, 9, 10, 14, 30, 31, 32) -contains $t) { $chassisLaptop = $true }
            elseif (@(23, 28, 29) -contains $t) { $chassisServer = $true }
            elseif ($t -eq 13) { $chassisAio = $true }
        }
        $pst = 0
        if ($cs.PCSystemType) { $pst = [int]$cs.PCSystemType }

        if ($chassisServer -or $pst -eq 4 -or $pst -eq 5 -or $pst -eq 7) {
            $pcType = 'server';  $pcTypeText = '服务器'
        } elseif ($chassisLaptop -or $hasBattery -or $pst -eq 2) {
            $pcType = 'laptop';  $pcTypeText = '笔记本'
        } elseif ($chassisAio) {
            $pcType = 'aio';     $pcTypeText = '一体机'
        } elseif ($chassis.Count -gt 0 -or $pst -eq 1 -or $pst -eq 3) {
            $pcType = 'desktop'; $pcTypeText = '台式机'
        } else {
            $pcType = 'unknown'; $pcTypeText = '未知'
        }

        $inv.system = @{
            manufacturer = To-Text $cs.Manufacturer
            model        = To-Text $cs.Model
            serial       = To-Text $csp.IdentifyingNumber
            uuid         = To-Text $csp.UUID
            pcType       = $pcType
            pcTypeText   = $pcTypeText
            chassisType  = ($chassis -join ',')
            hasBattery   = $hasBattery
        }
    } catch { $inv.system = @{} }

    # 处理器
    try {
        $cpus = @(Get-WmiObject Win32_Processor -ErrorAction Stop)
        $c0 = $cpus[0]
        $cores = 0; $threads = 0
        foreach ($c in $cpus) {
            $cores += [int]$c.NumberOfCores
            $threads += [int]$c.NumberOfLogicalProcessors
        }
        $inv.cpu = @{
            model   = To-Text $c0.Name
            cores   = $cores
            threads = $threads
            mhz     = [int]$c0.MaxClockSpeed
            socket  = To-Text $c0.SocketDesignation
            load    = To-Text $c0.LoadPercentage
        }
    } catch { $inv.cpu = @{} }

    # CPU / 主板温度（部分机器 BIOS 不开放，取不到就留空）
    try {
        $tempC = 0
        try {
            $tz = Get-WmiObject -Namespace 'root\wmi' -Class MSAcpi_ThermalZoneTemperature -ErrorAction Stop |
                Where-Object { $_.CurrentTemperature -gt 0 } |
                Sort-Object CurrentTemperature -Descending | Select-Object -First 1
            if ($tz) { $tempC = [math]::Round(($tz.CurrentTemperature / 10) - 273.15, 1) }
        } catch { }
        if (-not $tempC -or $tempC -le 0 -or $tempC -gt 120) {
            try {
                $tz2 = Get-WmiObject -Namespace 'root\cimv2' -Class Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction Stop |
                    Where-Object { $_.Temperature -gt 0 } | Select-Object -First 1
                if ($tz2 -and $tz2.Temperature) { $tempC = [math]::Round(($tz2.Temperature / 10) - 273.15, 1) }
            } catch { }
        }
        if ($tempC -gt 0 -and $tempC -lt 120) { $inv.cpuTemp = $tempC }
    } catch { }

    # 内存
    try {
        $sticks = @(Get-WmiObject Win32_PhysicalMemory -ErrorAction Stop)
        $typeMap = @{ 20 = 'DDR'; 21 = 'DDR2'; 22 = 'DDR2 FB-DIMM'; 24 = 'DDR3'; 26 = 'DDR4'; 27 = 'LPDDR'; 28 = 'LPDDR2'; 29 = 'LPDDR3'; 30 = 'LPDDR4'; 34 = 'DDR5'; 35 = 'LPDDR5' }
        $total = 0
        $slotList = @()
        $typeSet = New-Object System.Collections.ArrayList
        $maxSpeed = 0
        $i = 0
        foreach ($s in $sticks) {
            $i++
            $cap = To-Int64 $s.Capacity
            $total += $cap
            $t = ''
            if ($s.SMBIOSMemoryType -and $typeMap[[int]$s.SMBIOSMemoryType]) { $t = $typeMap[[int]$s.SMBIOSMemoryType] }
            elseif ($s.MemoryType -and $typeMap[[int]$s.MemoryType]) { $t = $typeMap[[int]$s.MemoryType] }
            if ($t -and -not $typeSet.Contains($t)) { [void]$typeSet.Add($t) }
            $spd = [int]$s.Speed
            if ($spd -gt $maxSpeed) { $maxSpeed = $spd }
            $slotList += @{
                slot         = To-Text $(if ($s.DeviceLocator) { $s.DeviceLocator } else { 'Slot ' + $i })
                size         = $cap
                type         = $t
                speed        = $spd
                manufacturer = To-Text $s.Manufacturer
                partNumber   = To-Text $s.PartNumber
                serial       = To-Text $s.SerialNumber
            }
        }
        $inv.memory = @{
            total    = $total
            slots    = $slotList
            type     = ($typeSet -join ' / ')
            speed    = $maxSpeed
        }
    } catch { $inv.memory = @{ total = 0; slots = @() } }

    # 物理磁盘（含 SMART 健康状态）
    try {
        $pds = @()
        try { $pds = @(Get-PhysicalDisk -ErrorAction Stop) } catch { }
        $relMap = @{}
        foreach ($pd in $pds) {
            try {
                $rel = $pd | Get-StorageReliabilityCounter -ErrorAction Stop
                if ($rel) { $relMap[[string]$pd.SerialNumber] = $rel }
            } catch { }
        }
        $list = @()
        foreach ($d in @(Get-WmiObject Win32_DiskDrive -ErrorAction Stop)) {
            $size = To-Int64 $d.Size
            $media = To-Text $d.MediaType
            $sn = To-Text $d.SerialNumber
            $pd = $null
            if ($sn) { $pd = $pds | Where-Object { $_.SerialNumber -and $_.SerialNumber.Trim() -eq $sn.Trim() } | Select-Object -First 1 }
            if (-not $pd -and $size -gt 0) {
                $pd = $pds | Where-Object { $_.Size -and [math]::Abs(($_.Size - $size) / $size) -lt 0.01 } | Select-Object -First 1
            }
            if (-not $pd -and $d.Model) {
                $m = ([string]$d.Model).Trim()
                $pd = $pds | Where-Object { $_.FriendlyName -and $m.Contains(($_.FriendlyName -split '\s+')[0]) } | Select-Object -First 1
            }
            if ($pd -and $pd.MediaType) { $media = [string]$pd.MediaType }
            if ($media -eq 'Fixed hard disk media') { $media = '硬盘' }
            if ($media -eq 'SSD') { $media = '固态硬盘 SSD' }
            if ($media -eq 'HDD') { $media = '机械硬盘 HDD' }
            # SMART 健康状态 / 温度 / 通电时间 / 磨损度
            $health = ''
            $temp = 0; $poh = 0; $wear = 0
            if ($pd) {
                try { if ($pd.HealthStatus) { $health = [string]$pd.HealthStatus } } catch { }
                $relKey = ''
                if ($sn) {
                    foreach ($k in $relMap.Keys) { if ($k -and $k.Trim() -eq $sn.Trim()) { $relKey = $k; break } }
                }
                if ($relKey) {
                    $rel = $relMap[$relKey]
                    try { if ($rel.Temperature) { $temp = [int]$rel.Temperature } } catch { }
                    try { if ($rel.PowerOnHours) { $poh = [int64]$rel.PowerOnHours } } catch { }
                    try { if ($rel.Wear) { $wear = [int]$rel.Wear } } catch { }
                }
            }
            if (-not $health) {
                # 没有存储层信息时退化为 WMI 状态
                if ($d.Status -eq 'OK') { $health = 'Healthy' } else { $health = To-Text $d.Status }
            }
            if ($health -eq 'Healthy') { $healthText = '健康' }
            elseif ($health -eq 'Warning') { $healthText = '警告' }
            elseif ($health -eq 'Unhealthy') { $healthText = '异常' }
            else { $healthText = $health }
            $list += @{
                model     = To-Text $d.Model
                size      = $size
                serial    = $sn
                interface = To-Text $d.InterfaceType
                media     = $media
                health    = $healthText
                smart     = $health
                temp      = $temp
                powerOnHours = $poh
                wear      = $wear
            }
        }
        $inv.disks = $list
    } catch { $inv.disks = @() }

    # 分区
    try {
        $vols = @()
        foreach ($v in @(Get-WmiObject Win32_LogicalDisk -Filter 'DriveType=3' -ErrorAction Stop)) {
            $vols += @{
                drive = To-Text $v.DeviceID
                label = To-Text $v.VolumeName
                fs    = To-Text $v.FileSystem
                total = To-Int64 $v.Size
                free  = To-Int64 $v.FreeSpace
            }
        }
        $inv.volumes = $vols
    } catch { $inv.volumes = @() }

    # 显卡
    try {
        $gpus = @()
        foreach ($g in @(Get-WmiObject Win32_VideoController -ErrorAction Stop)) {
            $res = ''
            if ($g.CurrentHorizontalResolution -and $g.CurrentVerticalResolution) {
                $res = '{0}x{1}' -f $g.CurrentHorizontalResolution, $g.CurrentVerticalResolution
            }
            $gpus += @{
                name       = To-Text $g.Name
                vram       = To-Int64 $g.AdapterRAM
                driver     = To-Text $g.DriverVersion
                resolution = $res
            }
        }
        $inv.gpu = $gpus
    } catch { $inv.gpu = @() }

    # 主板 / BIOS
    try {
        $bb = Get-WmiObject Win32_BaseBoard -ErrorAction Stop
        $inv.motherboard = @{
            manufacturer = To-Text $bb.Manufacturer
            product      = To-Text $bb.Product
            serial       = To-Text $bb.SerialNumber
            version      = To-Text $bb.Version
        }
    } catch { $inv.motherboard = @{} }

    try {
        $bios = Get-WmiObject Win32_BIOS -ErrorAction Stop
        $bdate = ''
        if ($bios.ReleaseDate) { try { $bdate = ([datetime]$bios.ReleaseDate).ToString('yyyy-MM-dd') } catch { } }
        $inv.bios = @{
            vendor  = To-Text $bios.Manufacturer
            version = To-Text $(if ($bios.SMBIOSBIOSVersion) { $bios.SMBIOSBIOSVersion } else { $bios.Version })
            date    = $bdate
        }
    } catch { $inv.bios = @{} }

    # 网络（含链路速率 / 上下线状态 / IP）
    try {
        $physMap = @{}
        try {
            foreach ($na in @(Get-WmiObject Win32_NetworkAdapter -Filter 'PhysicalAdapter=True' -ErrorAction Stop)) {
                if ($na.MACAddress) { $physMap[[string]$na.MACAddress] = $na }
            }
        } catch { }
        $nets = @()
        foreach ($n in @(Get-WmiObject Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=True' -ErrorAction Stop)) {
            $ip = ''
            if ($n.IPAddress) { $ip = @($n.IPAddress | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' })[0] }
            $speed = 0; $link = $true
            $pa = $physMap[[string]$n.MACAddress]
            if ($pa) {
                try { if ($pa.Speed) { $speed = [math]::Round([int64]$pa.Speed / 1000000) } } catch { }
                try { $link = ($pa.NetEnabled -ne $false) } catch { }
            }
            $nets += @{
                name    = To-Text $n.Description
                mac     = To-Text $n.MACAddress
                ip      = To-Text $ip
                gateway = To-Text $(if ($n.DefaultIPGateway) { @($n.DefaultIPGateway)[0] } else { '' })
                dhcp    = [bool]$n.DHCPEnabled
                speedMbps = $speed
                link      = [bool]$link
            }
        }
        $inv.network = $nets
    } catch { $inv.network = @() }

    # 显示器
    try {
        $mons = @()
        foreach ($m in @(Get-WmiObject -Namespace 'root\wmi' -Class WmiMonitorID -ErrorAction Stop)) {
            $name = ''
            if ($m.UserFriendlyName) { $name = -join ($m.UserFriendlyName | Where-Object { $_ -gt 0 } | ForEach-Object { [char]$_ }) }
            $manu = ''
            if ($m.ManufacturerName) { $manu = -join ($m.ManufacturerName | Where-Object { $_ -gt 0 } | ForEach-Object { [char]$_ }) }
            $sn = ''
            if ($m.SerialNumberID) { $sn = -join ($m.SerialNumberID | Where-Object { $_ -gt 0 } | ForEach-Object { [char]$_ }) }
            $mons += @{
                name         = To-Text $name
                manufacturer = To-Text $manu
                year         = To-Text $m.YearOfManufacture
                serial       = To-Text $sn
            }
        }
        $inv.monitors = $mons
    } catch { $inv.monitors = @() }

    return $inv
}

# ---------- 全机温度采集 ----------
# 数据来源按优先级叠加（任何一路取不到都不报错，只留空）：
#   ① LibreHardwareMonitor / OpenHardwareMonitor 的 WMI 传感器（最全，装了才用）
#   ② ACPI 温区 MSAcpi_ThermalZoneTemperature（BIOS 开放即可用，覆盖 CPU/主板）
#   ③ nvidia-smi（N 卡 GPU 温度 + 风扇转速，最准）
#   ④ 硬盘 SMART 温度（Get-StorageReliabilityCounter，已随硬件清单采集）
function Get-Thermals {
    param($Inventory)

    $nowMs = [int64](((Get-Date).ToUniversalTime() - [datetime]'1970-01-01').TotalMilliseconds)
    $t = @{
        at      = $nowMs
        cpu     = 0
        cpuName = ''
        gpu     = 0
        gpuName = ''
        mem     = 0
        memName = ''
        board   = 0
        disk    = 0
        disks   = @()
        fans    = @()
        zones   = @()
        sensors = @()
        sources = @()
        note    = ''
    }
    $src = New-Object System.Collections.ArrayList
    $sensors = New-Object System.Collections.ArrayList
    $fans = New-Object System.Collections.ArrayList
    $lhmDiskMax = 0

    # ---- ① LibreHardwareMonitor / OpenHardwareMonitor ----
    $lhm = @()
    foreach ($ns in @('root\LibreHardwareMonitor', 'root\OpenHardwareMonitor')) {
        try {
            $lhm = @(Get-WmiObject -Namespace $ns -Class Sensor -ErrorAction Stop)
            if ($lhm.Count -gt 0) { [void]$src.Add('LHM'); break }
            $lhm = @()
        } catch { $lhm = @() }
    }
    if ($lhm.Count -gt 0) {
        foreach ($s in $lhm) {
            $st = [string]$s.SensorType
            $val = 0
            try { $val = [double]$s.Value } catch { continue }
            $id = ([string]$s.Identifier)
            $nm = ([string]$s.Name)
            $lowId = $id.ToLower()
            $lowNm = $nm.ToLower()
            if ($st -eq 'Temperature') {
                $c = To-Temp $val
                if ($c -le 0) { continue }
                if ($sensors.Count -lt 40) {
                    [void]$sensors.Add(@{ name = (To-Text $nm); id = (To-Text $id); temp = $c })
                }
                if ($lowNm -match 'dimm|memory|内存') {
                    if ($c -gt $t.mem) { $t.mem = $c; $t.memName = (To-Text $nm) }
                } elseif ($lowId -match '/nvme/|/hdd/|/ssd/' -or $lowId -match '/storage/') {
                    if ($c -gt $lhmDiskMax) { $lhmDiskMax = $c }
                } elseif ($lowId -match '/intelcpu/|/amdcpu/|/cpu/' -or $lowNm -match 'cpu package|cpu total|core \(tctl|core \(tdie') {
                    if ($c -gt $t.cpu) { $t.cpu = $c; $t.cpuName = (To-Text $nm) }
                } elseif ($lowId -match '/gpu') {
                    if ($c -gt $t.gpu) { $t.gpu = $c; $t.gpuName = (To-Text $nm) }
                } elseif ($lowId -match '/lpc/|/motherboard/' -or $lowNm -match 'motherboard|chipset|^system$|mainboard') {
                    if ($c -gt $t.board) { $t.board = $c }
                }
            } elseif ($st -eq 'Fan') {
                $rpm = 0
                try { $rpm = [int64]$val } catch { $rpm = 0 }
                if ($rpm -gt 0 -and $fans.Count -lt 12) {
                    [void]$fans.Add(@{ name = (To-Text $nm); rpm = $rpm })
                }
            }
        }
    }

    # ---- ② ACPI 温区 ----
    $zoneList = New-Object System.Collections.ArrayList
    try {
        foreach ($z in @(Get-WmiObject -Namespace 'root\wmi' -Class MSAcpi_ThermalZoneTemperature -ErrorAction Stop)) {
            $c = To-Temp (([double]$z.CurrentTemperature / 10) - 273.15)
            if ($c -le 0) { continue }
            $nm = [string]$z.InstanceName
            [void]$zoneList.Add(@{ name = (To-Text $nm); temp = $c })
        }
        if ($zoneList.Count -gt 0) { [void]$src.Add('ACPI') }
    } catch { }

    $zoneCpu = 0; $zoneBoard = 0; $zoneMem = 0; $zoneMax = 0
    foreach ($z in $zoneList) {
        $low = ([string]$z.name).ToLower()
        if ($low -match 'dimm|mem') { if ($z.temp -gt $zoneMem) { $zoneMem = $z.temp } }
        elseif ($low -match 'cpu|proc|pkg') { if ($z.temp -gt $zoneCpu) { $zoneCpu = $z.temp } }
        elseif ($low -match 'sys|board|mb|chip|amb|case') { if ($z.temp -gt $zoneBoard) { $zoneBoard = $z.temp } }
        if ($z.temp -gt $zoneMax) { $zoneMax = $z.temp }
    }
    # ACPI 温区多数机型只暴露一个（就是 CPU 封装），没命名时按 CPU 处理
    if ($t.cpu -le 0 -and $zoneCpu -gt 0) { $t.cpu = $zoneCpu; $t.cpuName = 'ACPI 温区' }
    if ($t.cpu -le 0 -and $zoneMax -gt 0) { $t.cpu = $zoneMax; $t.cpuName = 'ACPI 温区' }
    if ($t.mem -le 0 -and $zoneMem -gt 0) { $t.mem = $zoneMem; $t.memName = 'ACPI 内存温区' }
    if ($t.board -le 0 -and $zoneBoard -gt 0) { $t.board = $zoneBoard }
    # 有多个温区且除 CPU 外还有更低的温区 → 取其余温区最高值当主板/机箱温度
    if ($t.board -le 0 -and $zoneList.Count -gt 1) {
        foreach ($z in $zoneList) {
            if ($z.temp -lt $zoneMax -and $z.temp -gt $t.board) { $t.board = $z.temp }
        }
    }

    # ACPI 取不到时的兜底
    if ($t.cpu -le 0) {
        try {
            $tz2 = Get-WmiObject -Namespace 'root\cimv2' -Class Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction Stop |
                Where-Object { $_.Temperature -gt 0 } | Select-Object -First 1
            if ($tz2) {
                $c = To-Temp (([double]$tz2.Temperature / 10) - 273.15)
                if ($c -gt 0) { $t.cpu = $c; $t.cpuName = 'ACPI 温区' }
            }
        } catch { }
    }

    # ---- ③ nvidia-smi（N 卡 GPU 温度 / 风扇）----
    $smiPath = ''
    try {
        $cmd = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
        if ($cmd) { $smiPath = $(if ($cmd.Path) { $cmd.Path } else { [string]$cmd }) }
    } catch { }
    if (-not $smiPath) {
        foreach ($p in @("$env:ProgramFiles\NVIDIA Corporation\NVSMI\nvidia-smi.exe", "$env:SystemRoot\System32\nvidia-smi.exe")) {
            if (Test-Path $p) { $smiPath = $p; break }
        }
    }
    if ($smiPath) {
        try {
            $lines = @(& $smiPath --query-gpu=name,temperature.gpu,fan.speed --format=csv,noheader,nounits 2>$null)
            $got = $false
            foreach ($ln in $lines) {
                $parts = @(([string]$ln) -split ',' | ForEach-Object { $_.Trim() })
                if ($parts.Count -lt 2) { continue }
                $c = To-Temp $parts[1]
                if ($c -le 0) { continue }
                $got = $true
                if ($c -gt $t.gpu) { $t.gpu = $c; $t.gpuName = (To-Text $parts[0]) }
                if ($parts.Count -ge 3 -and $parts[2] -match '^\d+$' -and [int]$parts[2] -gt 0 -and $fans.Count -lt 12) {
                    # nvidia-smi 的 fan.speed 是百分比（不是转速），这里只写 pct，避免前端显示成 "45 RPM"
                    [void]$fans.Add(@{ name = (To-Text $parts[0]) + ' 风扇'; rpm = 0; pct = [int]$parts[2] })
                }
            }
            if ($got) { [void]$src.Add('nvidia-smi') }
        } catch { }
    }

    # ---- ④ 硬盘温度（SMART，随硬件清单采集）----
    $diskList = New-Object System.Collections.ArrayList
    foreach ($d in @($Inventory.disks)) {
        $c = To-Temp $d.temp
        [void]$diskList.Add(@{
            name   = (To-Text $d.model)
            temp   = $c
            health = (To-Text $d.health)
        })
        if ($c -gt $t.disk) { $t.disk = $c }
    }
    if ($diskList.Count -gt 0 -and $t.disk -gt 0) { [void]$src.Add('SMART') }
    if ($t.disk -le 0 -and $lhmDiskMax -gt 0) { $t.disk = $lhmDiskMax }

    # ---- ⑤ 风扇（WMI，多数机型只给转速不给温度）----
    if ($fans.Count -eq 0) {
        try {
            foreach ($f in @(Get-WmiObject Win32_Fan -ErrorAction Stop)) {
                $rpm = To-Int64 $f.DesiredSpeed
                if ($rpm -gt 0 -and $fans.Count -lt 12) {
                    [void]$fans.Add(@{ name = (To-Text $(if ($f.Name) { $f.Name } else { '风扇' })); rpm = $rpm })
                }
            }
        } catch { }
    }

    $t.disks = $diskList.ToArray()
    $t.fans = $fans.ToArray()
    $t.zones = $zoneList.ToArray()
    $t.sensors = $sensors.ToArray()
    $t.sources = $src.ToArray()

    if ($t.cpu -le 0 -and $t.gpu -le 0 -and $t.mem -le 0 -and $t.disk -le 0 -and $t.board -le 0) {
        $t.note = '该机型 BIOS / 驱动未开放温度传感器，建议安装 LibreHardwareMonitor 后开启 WMI'
    } elseif ($t.mem -le 0) {
        $t.note = '内存温度需主板支持 DIMM 温感（服务器/高端主板），或安装 LibreHardwareMonitor'
    }

    return $t
}

# ---------- 实时指标 ----------
function Get-Metrics {
    $epoch = [datetime]'1970-01-01'
    $m = @{ ts = [int64](((Get-Date).ToUniversalTime() - $epoch).TotalMilliseconds) }

    # CPU
    $cpu = 0
    try {
        $perf = Get-WmiObject Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'" -ErrorAction Stop
        if ($perf) { $cpu = [double]$perf.PercentProcessorTime }
    } catch {
        try {
            $sample = Get-Counter '\Processor(_Total)\% Processor Time' -MaxSamples 1 -ErrorAction Stop
            $cpu = [double]$sample.CounterSamples[0].CookedValue
        } catch { $cpu = 0 }
    }
    if ($cpu -lt 0) { $cpu = 0 }
    if ($cpu -gt 100) { $cpu = 100 }
    $m.cpu = [math]::Round($cpu, 1)

    # 内存
    try {
        $os = Get-WmiObject Win32_OperatingSystem -ErrorAction Stop
        $totalKB = [double]$os.TotalVisibleMemorySize
        $freeKB = [double]$os.FreePhysicalMemory
        $usedKB = $totalKB - $freeKB
        $m.memTotal = [int64]($totalKB * 1024)
        $m.memUsed = [int64]($usedKB * 1024)
        $m.memUsedPct = if ($totalKB -gt 0) { [math]::Round(($usedKB / $totalKB) * 100, 1) } else { 0 }
    } catch {
        try { Write-Log ('内存指标采集失败: ' + $_.Exception.Message + ' @ ' + $_.InvocationInfo.ScriptLineNumber) 'WARN' } catch { }
        $m.memTotal = 0; $m.memUsed = 0; $m.memUsedPct = 0
    }
    # 运行时长单独处理：LastBootUpTime 是 DMTF 字符串，直接 [datetime] 转换
    # 在某些区域设置下会抛异常（曾连累内存值一起被置 0）
    try {
        if ($os -and $os.LastBootUpTime) {
            $boot = $null
            try { $boot = [System.Management.ManagementDateTimeConverter]::ToDateTime([string]$os.LastBootUpTime) } catch { }
            if (-not $boot) { try { $boot = [datetime]$os.LastBootUpTime } catch { } }
            if ($boot -and $boot -gt [datetime]'2000-01-01') {
                $m.uptime = [int64]((Get-Date) - $boot).TotalSeconds
            } else {
                $m.uptime = 0
            }
        }
    } catch { $m.uptime = 0 }

    # 磁盘
    $disks = @()
    $maxPct = 0
    try {
        foreach ($v in @(Get-WmiObject Win32_LogicalDisk -Filter 'DriveType=3' -ErrorAction Stop)) {
            $total = To-Int64 $v.Size
            $free = To-Int64 $v.FreeSpace
            $p = if ($total -gt 0) { [math]::Round((($total - $free) / $total) * 100, 1) } else { 0 }
            if ($p -gt $maxPct) { $maxPct = $p }
            $disks += @{ drive = [string]$v.DeviceID; total = $total; free = $free; usedPct = $p }
        }
    } catch { }
    $m.disks = $disks
    $m.diskUsedPct = $maxPct

    # 进程数
    try { $m.processes = @(Get-Process).Count } catch { $m.processes = 0 }

    # 显卡利用率 / 显存占用（Win10 1709+ 的系统性能计数器；老系统取不到则标记为不可用）
    $m.gpu = 0
    $m.gpuOk = $false
    $m.gpuMem = 0
    try {
        $eng = @(Get-WmiObject Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction Stop)
        if ($eng.Count -gt 0) {
            # 多引擎（3D / Copy / VideoDecode…）的占用率不能相加，否则新显卡长期显示 100%
            $g3d = @($eng | Where-Object { $_.Name -match 'engtype_3D' })
            $list = if ($g3d.Count -gt 0) { $g3d } else { $eng }
            $max = 0.0
            foreach ($e in $list) {
                $u = [double]$e.UtilizationPercentage
                if ($u -gt $max) { $max = $u }
            }
            if ($max -gt 100) { $max = 100 }
            $m.gpu = [math]::Round($max, 1)
            $m.gpuOk = $true
        }
    } catch { }
    try {
        $gmem = @(Get-WmiObject Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory -ErrorAction Stop)
        $used = 0.0
        foreach ($g in $gmem) { $used += [double]$g.DedicatedUsage }
        $m.gpuMem = [int64]$used
    } catch { $m.gpuMem = 0 }

    # 网络吞吐（KB/s）
    try {
        $rx = 0.0; $tx = 0.0
        foreach ($n in @(Get-WmiObject Win32_PerfFormattedData_Tcpip_NetworkInterface -ErrorAction Stop)) {
            if ($n.Name -match 'Loopback|isatap|Teredo') { continue }
            $rx += [double]$n.BytesReceivedPersec
            $tx += [double]$n.BytesSentPersec
        }
        $m.netRx = [math]::Round($rx / 1024, 1)
        $m.netTx = [math]::Round($tx / 1024, 1)
    } catch { $m.netRx = 0; $m.netTx = 0 }

    return $m
}

# ---------- 屏幕监控 / 行为采集 ----------
$screenCfg = @{
    enabled     = $false
    interval    = 15
    quality     = 82
    maxWidth    = 1920
    onlyActive  = $true
    idleSeconds = 180
    activity    = $true
}
if ($cfg -and $cfg.screen) {
    try {
        if ($null -ne $cfg.screen.enabled) { $screenCfg.enabled = [bool]$cfg.screen.enabled }
        if ($cfg.screen.interval) { $screenCfg.interval = [int]$cfg.screen.interval }
        if ($cfg.screen.quality) { $screenCfg.quality = [int]$cfg.screen.quality }
        if ($cfg.screen.maxWidth) { $screenCfg.maxWidth = [int]$cfg.screen.maxWidth }
        if ($null -ne $cfg.screen.onlyActive) { $screenCfg.onlyActive = [bool]$cfg.screen.onlyActive }
        if ($cfg.screen.idleSeconds) { $screenCfg.idleSeconds = [int]$cfg.screen.idleSeconds }
        if ($null -ne $cfg.screen.activity) { $screenCfg.activity = [bool]$cfg.screen.activity }
    } catch { }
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

function Sync-MonitorConfig {
    try {
        $r = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri ($Server + '/api/agent/monitor-config') -Method GET `
            -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 10)
        if ($null -ne $r.screenEnabled) { $screenCfg.enabled = [bool]$r.screenEnabled }
        if ($r.screenInterval) { $screenCfg.interval = [int]$r.screenInterval }
        if ($r.screenQuality) { $screenCfg.quality = [int]$r.screenQuality }
        if ($r.screenMaxWidth) { $screenCfg.maxWidth = [int]$r.screenMaxWidth }
        if ($null -ne $r.onlyWhenActive) { $screenCfg.onlyActive = [bool]$r.onlyWhenActive }
        if ($r.idleSeconds) { $screenCfg.idleSeconds = [int]$r.idleSeconds }
        if ($null -ne $r.activityEnabled) { $screenCfg.activity = [bool]$r.activityEnabled }
    } catch { }
}


# 把当前鼠标指针绘制到截图上（截屏默认不含光标，远程查看/监控需要看到鼠标）
function Add-CursorOverlay {
    param($Graphics, [int]$OriginX, [int]$OriginY)
    try {
        # 用 GetCursorInfo 画全系统真实光标。不能用 [Windows.Forms.Cursor]::Current——
        # 那是采集端自己进程线程的光标，后台忙时显示为转圈/沙漏，远程画面里就跟着一个假光标。
        $ci = [HwMon.Native]::CursorSnapshot()
        if ($ci -and $ci.Length -ge 3) {
            $hdc = $Graphics.GetHdc()
            try {
                # DI_NORMAL=3：图标+掩码一起画，箭头/手型/文字光标都能正确显示
                [void][HwMon.Native]::DrawIconEx($hdc, [int]$ci[0] - $OriginX, [int]$ci[1] - $OriginY, [IntPtr]$ci[2], 0, 0, 0, [IntPtr]::Zero, 3)
            } finally {
                $Graphics.ReleaseHdc($hdc)
            }
        }
    } catch { }
}

function Send-ScreenShot {
    if (-not (Init-Native)) {
        # 初始化失败时静默 return 会让「屏幕监控一直没画面」无从排查，必须留痕
        $script:shotFail++
        if ($script:shotFail -le 3 -or $script:shotFail % 60 -eq 0) {
            Write-Log ('截图组件未就绪(' + $script:shotFail + ')：截屏依赖 .NET 组件加载失败，请检查 .NET 安装与杀毒拦截') 'WARN'
        }
        return
    }
    $tmp = Join-Path $env:TEMP ('hwshot-' + [guid]::NewGuid().ToString('N') + '.jpg')
    $bmp = $null; $small = $null; $g = $null; $g2 = $null
    try {
        $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
        if ($vs.Width -le 0 -or $vs.Height -le 0) {
            $script:shotFail++
            if ($script:shotFail -le 3 -or $script:shotFail % 60 -eq 0) {
                Write-Log ('截图跳过(' + $script:shotFail + ')：虚拟屏幕尺寸为 ' + $vs.Width + 'x' + $vs.Height + '，通常表示当前会话没有可截取的桌面（如未登录或已锁屏）') 'WARN'
            }
            return
        }
        $bmp = New-Object System.Drawing.Bitmap -ArgumentList ([int]$vs.Width), ([int]$vs.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($vs.X, $vs.Y, 0, 0, $bmp.Size)
        Add-CursorOverlay -Graphics $g -OriginX $vs.X -OriginY $vs.Y

        $maxW = [int]$screenCfg.maxWidth
        $scale = 1.0
        if ($bmp.Width -gt $maxW) { $scale = [double]$maxW / [double]$bmp.Width }
        $w = [int]($bmp.Width * $scale)
        $h = [int]($bmp.Height * $scale)

        $small = New-Object System.Drawing.Bitmap -ArgumentList $w, $h
        $g2 = [System.Drawing.Graphics]::FromImage($small)
        $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g2.DrawImage($bmp, 0, 0, $w, $h)

        $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
        $ep = New-Object System.Drawing.Imaging.EncoderParameters -ArgumentList 1
        $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter -ArgumentList ([System.Drawing.Imaging.Encoder]::Quality), ([long]$screenCfg.quality)
        $small.Save($tmp, $codec, $ep)
        $ep.Dispose()

        $url = $Server + '/api/agent/screen?id=' + [uri]::EscapeDataString($machineId) + '&w=' + $w + '&h=' + $h
        Invoke-HwaHttp -Uri $url -Method POST -InFile $tmp -ContentType 'image/jpeg' `
            -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 25 | Out-Null
        $script:shotFail = 0
    } catch {
        $script:shotFail++
        if ($script:shotFail -le 3 -or $script:shotFail % 30 -eq 0) {
            Write-Log ('截图上传失败(' + $script:shotFail + '): ' + $_.Exception.Message) 'WARN'
        }
    } finally {
        if ($g2) { $g2.Dispose() }
        if ($g) { $g.Dispose() }
        if ($small) { $small.Dispose() }
        if ($bmp) { $bmp.Dispose() }
        Remove-Item $tmp -ErrorAction SilentlyContinue
    }
}

# ---------- 远程协助：实时画面 + 会话循环 ----------
function Capture-ScreenToFile {
    param([int]$MaxWidth = 1600, [int]$Quality = 58, [bool]$DrawCursor = $true)
    if (-not (Init-Native)) { return $null }
    $tmp = Join-Path $env:TEMP ('hwremote-' + [guid]::NewGuid().ToString('N') + '.jpg')
    $bmp = $null; $small = $null; $g = $null; $g2 = $null
    try {
        $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
        if ($vs.Width -le 0 -or $vs.Height -le 0) { return $null }
        $bmp = New-Object System.Drawing.Bitmap -ArgumentList ([int]$vs.Width), ([int]$vs.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($vs.X, $vs.Y, 0, 0, $bmp.Size)
        # 控制模式下不画被控端光标：观看者自己的鼠标就是指针，再画一个是重影；
        # 仅查看模式下保留，否则观看者完全看不到对方在动哪里。
        if ($DrawCursor) { Add-CursorOverlay -Graphics $g -OriginX $vs.X -OriginY $vs.Y }

        $scale = 1.0
        if ($bmp.Width -gt $MaxWidth) { $scale = [double]$MaxWidth / [double]$bmp.Width }
        $w = [int]($bmp.Width * $scale)
        $h = [int]($bmp.Height * $scale)

        $small = New-Object System.Drawing.Bitmap -ArgumentList $w, $h
        $g2 = [System.Drawing.Graphics]::FromImage($small)
        # 双线性插值足够清晰，但比 HighQualityBicubic 快数倍，远程画面要的是跟手
        $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::Bilinear
        $g2.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
        $g2.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighSpeed
        $g2.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighSpeed
        $g2.DrawImage($bmp, 0, 0, $w, $h)

        $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
        $ep = New-Object System.Drawing.Imaging.EncoderParameters -ArgumentList 1
        $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter -ArgumentList ([System.Drawing.Imaging.Encoder]::Quality), ([long]$Quality)
        $small.Save($tmp, $codec, $ep)
        $ep.Dispose()
        return @{ path = $tmp; w = $w; h = $h }
    } catch {
        Write-Log ('远程画面采集失败: ' + $_.Exception.Message) 'WARN'
        Remove-Item $tmp -ErrorAction SilentlyContinue
        return $null
    } finally {
        if ($g2) { $g2.Dispose() }
        if ($g) { $g.Dispose() }
        if ($small) { $small.Dispose() }
        if ($bmp) { $bmp.Dispose() }
    }
}

function Start-RemoteSession {
    param($Info)
    $sid = [string]$Info.sid
    if (-not $sid) { return }
    $gap = [int]$Info.intervalMs
    if ($gap -lt 60) { $gap = 60 }
    $maxW = [int]$Info.maxWidth
    if ($maxW -le 0) { $maxW = 1280 }
    if ($maxW -lt 320) { $maxW = 320 }
    if ($maxW -gt 3840) { $maxW = 3840 }
    $q = [int]$Info.quality
    if ($q -le 0) { $q = 50 }
    if ($q -lt 30) { $q = 30 }
    if ($q -gt 90) { $q = 90 }

    Write-Log ('远程协助会话开始: ' + $sid + '  control=' + [bool]$Info.control)
    if ($Info.inputs) { Invoke-RemoteInputs -Events $Info.inputs }

    $startedAt = Now-UnixMs
    $lastBeat = $startedAt
    $endReason = 'agent'
    $fail = 0
    while ($true) {
        $iterAt = Now-UnixMs
        # 控制模式：不画被控端光标（观看者自己的鼠标就是指针）；仅查看：保留
        $shot = Capture-ScreenToFile -MaxWidth $maxW -Quality $q -DrawCursor (-not [bool]$Info.control)
        if ($shot) {
            try {
                $url = $Server + '/api/agent/remote/frame?sid=' + [uri]::EscapeDataString($sid) + '&w=' + $shot.w + '&h=' + $shot.h
                $r = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri $url -Method POST -InFile $shot.path -ContentType 'image/jpeg' `
                    -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 12)
                $fail = 0
                if ($r.inputs) { Invoke-RemoteInputs -Events $r.inputs }
                if ($r.fileReq) { Invoke-FileCmd -Cmd $r.fileReq }
                if ($r.active -eq $false) { $endReason = 'server'; break }
            } catch {
                $fail++
                if ($fail -ge 5) { Write-Log ('远程协助中断: ' + $_.Exception.Message) 'WARN'; $endReason = 'timeout'; break }
            } finally {
                Remove-Item $shot.path -ErrorAction SilentlyContinue
            }
        } else {
            $fail++
            if ($fail -ge 5) { $endReason = 'capture'; break }
        }

        # 远程协助期间主循环被阻塞，这里每 60 秒补一次轻量心跳，避免设备被误判离线
        $nowMs = Now-UnixMs
        if ($nowMs - $lastBeat -ge 60000) {
            try {
                Invoke-HwaHttp -Uri ($Server + '/api/agent/heartbeat') -Method POST -Body (ConvertTo-HwaJson @{ id = $machineId }) `
                    -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Agent-Token' = $Token } `
                    -TimeoutSec 5 | Out-Null
                $lastBeat = $nowMs
            } catch { }
        }

        # 单次接管最长 8 分钟，之后回到主循环，保证心跳与其它采集不被长时间阻塞
        # 注意：必须先把 Now-UnixMs 的结果取出来再减；写成 (Now-UnixMs - $startedAt) 会被
        # PowerShell 当成"调用 Now-UnixMs 命令"，返回值就是当前时间戳，条件恒为真，会话会秒退。
        $elapsedMs = (Now-UnixMs) - $startedAt
        if ($elapsedMs -gt 480000) { $endReason = 'rotate'; break }

        # 按"目标间隔"补足剩余时间：本帧采集+编码+上传已经花掉的时间要扣掉，
        # 否则每帧都会多睡一个完整 interval，实际帧率只有目标值的一半左右。
        $spentMs = (Now-UnixMs) - $iterAt
        $sleepMs = $gap - $spentMs
        if ($sleepMs -gt 0) { Start-Sleep -Milliseconds $sleepMs }
    }

    # 兜底释放可能卡住的修饰键 / 鼠标键（网页端异常断开时 keyup 丢失，
    # Alt 卡住会让远端此后所有双击都弹出"属性"）
    try { if (Init-RemoteNative) { [HwRemote.Input]::ReleaseStuckKeys() } } catch { }

    # 主动告知服务端会话已结束，避免网页端一直停在"已连接"等超时
    try {
        Invoke-HwaHttp -Uri ($Server + '/api/agent/remote/close') -Method POST -Body (ConvertTo-HwaJson @{ sid = $sid; reason = $endReason }) `
            -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Agent-Token' = $Token } `
            -TimeoutSec 5 | Out-Null
    } catch { }
    Write-Log ('远程协助会话结束: ' + $sid + '  原因=' + $endReason)
}

# ---------- 远程文件：代为列目录 / 上传文件 ----------
function Post-FileResult {
    param($ReqId, $Payload)
    for ($i = 1; $i -le 3; $i++) {
        try {
            Invoke-HwaHttp -Uri ($Server + '/api/agent/remote/file-result?reqId=' + [uri]::EscapeDataString($ReqId)) `
                -Method POST -Body (ConvertTo-HwaJson $Payload) -ContentType 'application/json; charset=utf-8' `
                -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 10 | Out-Null
            return $true
        } catch {
            if ($i -lt 3) { Start-Sleep -Milliseconds (300 * $i) }
            else { Write-Log ('远程文件结果回传失败(' + $ReqId + '): ' + $_.Exception.Message) 'WARN'; return $false }
        }
    }
}

# 统一把用户给的路径规范成绝对路径；不合法返回 $null
function Resolve-AbsPath {
    param([string]$P)
    if (Is-Blank $P) { return $null }
    $t = $P.Trim()
    if ($t -match '^[A-Za-z]:$') { $t = $t + '\' }
    if ($t -notmatch '^[A-Za-z]:\\') { return $null }
    try { return [System.IO.Path]::GetFullPath($t) } catch { return $null }
}

function Invoke-FileCmd {
    param($Cmd)
    if (-not $Cmd -or -not $Cmd.reqId) { return }
    $rid = [string]$Cmd.reqId
    $ftype = [string]$Cmd.type
    $fpath = [string]$Cmd.path
    $tgt = [string]$Cmd.target

    try {
        if ($ftype -eq 'list') {
            $items = @()
            if (Is-Blank $fpath) {
                foreach ($d in [System.IO.DriveInfo]::GetDrives()) {
                    try {
                        if ($d.IsReady) {
                            $items += @{ name = $d.Name; isDir = $true; drive = $true; label = [string]$d.VolumeLabel; size = [double]$d.TotalSize; free = [double]$d.AvailableFreeSpace; mtime = '' }
                        } else {
                            $items += @{ name = $d.Name; isDir = $true; drive = $true; label = ''; size = 0; free = 0; mtime = '' }
                        }
                    } catch { }
                }
            } else {
                $full = Resolve-AbsPath $fpath
                if (-not $full) {
                    Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '路径格式不正确，需要形如 D:\文件夹' }
                    return
                }
                if (Test-Path -LiteralPath $full -PathType Container) {
                    $kids = @(Get-ChildItem -LiteralPath $full -Force -ErrorAction Stop)
                    foreach ($f in $kids) {
                        try {
                            $items += @{
                                name  = $f.Name
                                isDir = [bool]$f.PSIsContainer
                                size  = $(if ($f.PSIsContainer) { 0 } else { [double]$f.Length })
                                mtime = $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm')
                            }
                        } catch { }
                    }
                } elseif (Test-Path -LiteralPath $full -PathType Leaf) {
                    # 直接点了文件路径：返回它自己这一条，而不是把文件当成文件夹去列
                    $f = Get-Item -LiteralPath $full -Force
                    $items += @{ name = $f.Name; isDir = $false; size = [double]$f.Length; mtime = $f.LastWriteTime.ToString('yyyy-MM-dd HH:mm') }
                } else {
                    Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '文件夹不存在或已被移动' }
                    return
                }
            }
            Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; items = $items }
        } elseif ($ftype -eq 'download') {
            $full = Resolve-AbsPath $fpath
            if (-not $full -or -not (Test-Path -LiteralPath $full -PathType Leaf)) {
                Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '文件不存在或已被移动' }
                return
            }
            $fi = Get-Item -LiteralPath $full -Force
            if ($fi.Length -gt 300MB) {
                Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '文件超过 300MB，暂不支持下载' }
                return
            }
            # 超时按文件大小估算：最低 60 秒，300MB 约 360 秒，避免大文件必然超时
            $timeout = [int]([Math]::Max(60, [Math]::Min(900, [Math]::Ceiling($fi.Length / 1MB) + 60)))
            Invoke-HwaHttp -Uri ($Server + '/api/agent/remote/file-upload?reqId=' + [uri]::EscapeDataString($rid)) `
                -Method POST -InFile $full -ContentType 'application/octet-stream' `
                -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec $timeout | Out-Null
        } elseif ($ftype -eq 'delete') {
            $full = Resolve-AbsPath $fpath
            if (-not $full) {
                Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '路径格式不正确，需要形如 D:\文件夹' }
                return
            }
            if (-not (Test-Path -LiteralPath $full)) {
                Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '文件不存在或已被移动' }
                return
            }
            $it = Get-Item -LiteralPath $full -Force
            $norm = $it.FullName.TrimEnd('\')
            if ($it.PSIsContainer -and ($norm -match '^[A-Za-z]:$')) {
                Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '出于安全考虑，不能删除磁盘根目录' }
                return
            }
            # 系统关键目录保护：误删会导致整台电脑无法启动
            $protected = @($env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramData, ($env:SystemDrive + '\Users'))
            foreach ($p in $protected) {
                if ($p -and ($norm -ieq ([string]$p).TrimEnd('\'))) {
                    Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = ('系统关键目录不允许删除：' + $norm) }
                    return
                }
            }
            Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction Stop
            Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; message = ('已删除：' + $it.Name) }
        } elseif ($ftype -eq 'copy') {
            $srcFull = Resolve-AbsPath $fpath
            $tgtFull = Resolve-AbsPath $tgt
            if (-not $srcFull -or -not (Test-Path -LiteralPath $srcFull)) {
                Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '源文件不存在或已被移动' }
                return
            }
            if (-not $tgtFull -or -not (Test-Path -LiteralPath $tgtFull -PathType Container)) {
                Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '目标文件夹不存在或不可写入' }
                return
            }
            $it = Get-Item -LiteralPath $srcFull -Force
            $srcDir = $it.FullName.TrimEnd('\')
            $tgtDir = (Get-Item -LiteralPath $tgtFull -Force).FullName.TrimEnd('\')

            # 不能把文件夹复制进它自己的子目录（会无限递归）
            if ($it.PSIsContainer -and $tgtDir.StartsWith($srcDir + '\', 'OrdinalIgnoreCase')) {
                Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '不能把文件夹复制到它自己的子文件夹里' }
                return
            }
            $dest = Join-Path $tgtDir $it.Name
            if ($dest -ieq $srcDir) {
                Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '目标位置与源位置相同' }
                return
            }
            # Test-Path 默认看不到隐藏/系统文件，这里用 Get-Item -Force 再确认一次，避免静默覆盖
            $hit = (Test-Path -LiteralPath $dest) -or [bool](Get-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue)
            if ($hit) {
                $base = [System.IO.Path]::GetFileNameWithoutExtension($it.Name)
                $ext = [System.IO.Path]::GetExtension($it.Name)
                if ($it.PSIsContainer) { $base = $it.Name; $ext = '' }
                $picked = $null
                for ($n = 1; $n -lt 100; $n++) {
                    $suffix = if ($n -le 1) { ' - 副本' } else { ' - 副本(' + $n + ')' }
                    $cand = Join-Path $tgtDir ($base + $suffix + $ext)
                    $used = (Test-Path -LiteralPath $cand) -or [bool](Get-Item -LiteralPath $cand -Force -ErrorAction SilentlyContinue)
                    if (-not $used) { $picked = $cand; break }
                }
                if (-not $picked) {
                    Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '目标文件夹里同名副本过多，请先整理后再试' }
                    return
                }
                $dest = $picked
            }
            Copy-Item -LiteralPath $srcFull -Destination $dest -Recurse -Force -ErrorAction Stop
            Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; message = ('已复制到 ' + $dest) }
        } else {
            Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = ('未知指令类型：' + $ftype) }
        }
    } catch {
        $act = @{ list = '读取目录'; download = '读取文件'; delete = '删除'; copy = '复制' }[$ftype]
        if (-not $act) { $act = '执行指令' }
        Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = ($act + '失败：' + $_.Exception.Message) }
    }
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

$inventory = $null
$cycle = 0
$script:failCount = 0
$script:nextReportAt = 0        # 下一次全量上报的时间戳（失败会退避，避免每 15 秒重跑一遍 WMI）
$script:retryDelaySec = 0       # 当前失败退避秒数
$script:lastCfgSyncAt = 0
$script:cfgMtime = $null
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
        if (-not $script:cfgLogged) {
            $script:cfgLogged = $true
            Write-Log ('监控配置已同步：截图={0} 间隔={1}s 画质={2} 最大宽={3} 仅活动时={4} 空闲阈值={5}s 行为记录={6}' -f `
                $screenCfg.enabled, $screenCfg.interval, $screenCfg.quality, $screenCfg.maxWidth, $screenCfg.onlyActive, $screenCfg.idleSeconds, $screenCfg.activity)
        }
    }

    if (-not $dueReport -and -not $Once) {
        # 未到心跳时间：只处理屏幕截图 / 行为记录
        if ($screenCfg.enabled -or $screenCfg.activity) {
            try {
                $idleSec = Get-IdleSeconds
                if ($screenCfg.activity) { Send-Activity -IdleSec $idleSec }
                if ($screenCfg.enabled) {
                    $gap = [int]$screenCfg.interval * 1000
                    if ($gap -lt 10000) { $gap = 10000 }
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
                if ($gap -lt 10000) { $gap = 10000 }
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
