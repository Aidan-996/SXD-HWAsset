# -*- coding: utf-8 -*-
"""把采集端脚本降级兼容到 PowerShell 2.0 / .NET 3.5（Win7 / WinXP SP3）

要点：
- Invoke-RestMethod / ConvertTo-Json / ConvertFrom-Json / Get-CimInstance / [ordered]
  / Get-Content -Raw / [string]::IsNullOrWhiteSpace / [DateTimeOffset]::ToUnixTimeMilliseconds
  全部是 PS3+/新 .NET 才有，Win7 默认 PS2.0 + .NET 3.5 上会崩。
- 统一替换为：HttpWebRequest 封装 + JavaScriptSerializer 解析 + 自写 JSON 序列化
  + Get-WmiObject + 普通哈希表。
"""
import io, os, re, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'agent'))

def P(s):
    """LF 文本 -> CRLF"""
    return s.replace('\r\n', '\n').replace('\n', '\r\n')

COMPAT = P(r'''
# ---------- 老系统兼容层（PowerShell 2.0 / .NET 3.5，Win7 / WinXP 也能跑） ----------
# PS2 没有 Invoke-RestMethod / ConvertTo-Json / ConvertFrom-Json，这里等价实现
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

function Read-HwaFileText {
    param([string]$Path)
    if (-not ([System.IO.File]::Exists($Path))) { return $null }
    try { return [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8) } catch { return $null }
}

$script:hwaJsonSer = $null
function Get-HwaJsonSerializer {
    if (-not $script:hwaJsonSer) {
        try {
            Add-Type -AssemblyName System.Web.Extensions -ErrorAction Stop
            $s = New-Object System.Web.Extensions.JavaScriptSerializer
            try { $s.MaxJsonLength = [int]::MaxValue } catch { }
            $script:hwaJsonSer = $s
        } catch { $script:hwaJsonSer = $null }
    }
    return $script:hwaJsonSer
}

function ConvertFrom-HwaJson {
    param([string]$Text)
    if ([string]::IsNullOrEmpty($Text)) { return $null }
    $ser = Get-HwaJsonSerializer
    if (-not $ser) { return $null }
    try { return $ser.DeserializeObject($Text) } catch { return $null }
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
        if ($v -is [int] -or $v -is [long] -or $v -is [short] -or $v -is [byte] -or `
            $v -is [uint32] -or $v -is [uint64] -or $v -is [int16] -or $v -is [uint16]) {
            return $v.ToString($inv)
        }
        if ($v -is [double] -or $v -is [single] -or $v -is [decimal]) { return $v.ToString($inv) }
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
# ---------- 兼容层结束 ----------
''')

def patch_agent():
    p = os.path.join(ROOT, 'HwAssetAgent.ps1')
    s = io.open(p, 'r', encoding='utf-8-sig', newline='').read()
    orig = s

    if 'function Invoke-HwaHttp' in s:
        print('HwAssetAgent.ps1 已打过补丁，跳过')
        return

    # 1. 版本号
    s = s.replace("$AgentVersion = '5.0.0'", "$AgentVersion = '5.1.0'")

    # 2. 插入兼容层（在 $ProgressPreference 行之后）
    anchor = "$ProgressPreference = 'SilentlyContinue'\r\n"
    assert anchor in s, 'anchor ProgressPreference not found'
    s = s.replace(anchor, anchor + COMPAT + '\r\n', 1)

    # 3. Get-Content -Raw | ConvertFrom-Json
    s = s.replace(
        'try { $cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json }',
        'try { $cfg = ConvertFrom-HwaJson (Read-HwaFileText $cfgPath) }')
    s = s.replace(
        '$c = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json',
        '$c = ConvertFrom-HwaJson (Read-HwaFileText $cfgPath)')

    # 4. Get-CimInstance -> Get-WmiObject（PS2 没有 CIM cmdlet）
    s = s.replace("Get-CimInstance -Namespace root/wmi -ClassName ",
                  "Get-WmiObject -Namespace 'root\\wmi' -Class ")
    s = s.replace("Get-CimInstance -Namespace root/cimv2 -ClassName ",
                  "Get-WmiObject -Namespace 'root\\cimv2' -Class ")
    s = s.replace("Get-CimInstance -Namespace root\\wmi -ClassName ",
                  "Get-WmiObject -Namespace 'root\\wmi' -Class ")
    s = s.replace("Get-CimInstance -Namespace $ns -ClassName Sensor",
                  "Get-WmiObject -Namespace $ns -Class Sensor")
    s = s.replace("Get-CimInstance ", "Get-WmiObject ")
    s = s.replace("@('root/LibreHardwareMonitor', 'root/OpenHardwareMonitor')",
                  "@('root\\LibreHardwareMonitor', 'root\\OpenHardwareMonitor')")

    # 5. [ordered]（PS3+）
    s = s.replace('[ordered]@{', '@{')

    # 6. DateTimeOffset.ToUnixTimeMilliseconds（.NET 4.6+）
    s = s.replace('[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()', 'Now-UnixMs')

    # 7. IsNullOrWhiteSpace（.NET 4+）
    s = s.replace('if ([string]::IsNullOrWhiteSpace($P)) { return $null }',
                  'if (Is-Blank $P) { return $null }')
    s = s.replace('if ([string]::IsNullOrWhiteSpace($fpath)) {',
                  'if (Is-Blank $fpath) {')

    # 8. nvidia-smi 路径：PS2 的 Get-Command 结果没有 .Source 属性
    s = s.replace('if ($cmd) { $smiPath = $cmd.Source }',
                  'if ($cmd) { $smiPath = $(if ($cmd.Path) { $cmd.Path } else { [string]$cmd }) }')

    # 9. LOCALAPPDATA / ProgramData 兜底（XP 可能没有）
    s = s.replace("$logDir = Join-Path $env:LOCALAPPDATA 'HwAsset'",
                  P("$logDir = $env:LOCALAPPDATA\n"
                    "if (-not $logDir) { $logDir = $env:USERPROFILE }\n"
                    "if (-not $logDir) { $logDir = $scriptDir }\n"
                    "try { $logDir = Join-Path $logDir 'HwAsset' } catch { $logDir = $scriptDir }"))
    s = s.replace("$markDir = Join-Path $env:ProgramData 'HwAsset'",
                  P("$markBase = $env:ProgramData\n"
                    "if (-not $markBase) { $markBase = $env:ALLUSERSPROFILE }\n"
                    "if (-not $markBase) { $markBase = $scriptDir }\n"
                    "try { $markDir = Join-Path $markBase 'HwAsset' } catch { $markDir = $scriptDir }"))

    # 10. Invoke-RestMethod 调用点
    reps = [
        # (a) Sync-MonitorConfig
        ("        $r = Invoke-RestMethod -Uri ($Server + '/api/agent/monitor-config') -Method Get `\r\n"
         "            -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 10 -ErrorAction Stop\r\n",
         "        $r = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri ($Server + '/api/agent/monitor-config') -Method GET `\r\n"
         "            -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 10)\r\n"),
        # (b) Send-ScreenShot
        ("        Invoke-RestMethod -Uri $url -Method Post -InFile $tmp -ContentType 'image/jpeg' `\r\n"
         "            -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 25 -ErrorAction Stop | Out-Null\r\n",
         "        Invoke-HwaHttp -Uri $url -Method POST -InFile $tmp -ContentType 'image/jpeg' `\r\n"
         "            -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 25 | Out-Null\r\n"),
        # (c) 远程画面上传
        ("                $r = Invoke-RestMethod -Uri $url -Method Post -InFile $shot.path -ContentType 'image/jpeg' `\r\n"
         "                    -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 12 -ErrorAction Stop\r\n",
         "                $r = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri $url -Method POST -InFile $shot.path -ContentType 'image/jpeg' `\r\n"
         "                    -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 12)\r\n"),
        # (d) 心跳
        ("                $hb = [System.Text.Encoding]::UTF8.GetBytes((@{ id = $machineId } | ConvertTo-Json -Compress))\r\n"
         "                Invoke-RestMethod -Uri ($Server + '/api/agent/heartbeat') -Method Post -Body $hb `\r\n"
         "                    -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Agent-Token' = $Token } `\r\n"
         "                    -TimeoutSec 5 -ErrorAction Stop | Out-Null\r\n",
         "                Invoke-HwaHttp -Uri ($Server + '/api/agent/heartbeat') -Method POST -Body (ConvertTo-HwaJson @{ id = $machineId }) `\r\n"
         "                    -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Agent-Token' = $Token } `\r\n"
         "                    -TimeoutSec 5 | Out-Null\r\n"),
        # (e) 会话结束
        ("        $body = [System.Text.Encoding]::UTF8.GetBytes((@{ sid = $sid; reason = $endReason } | ConvertTo-Json -Compress))\r\n"
         "        Invoke-RestMethod -Uri ($Server + '/api/agent/remote/close') -Method Post -Body $body `\r\n"
         "            -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Agent-Token' = $Token } `\r\n"
         "            -TimeoutSec 5 -ErrorAction Stop | Out-Null\r\n",
         "        Invoke-HwaHttp -Uri ($Server + '/api/agent/remote/close') -Method POST -Body (ConvertTo-HwaJson @{ sid = $sid; reason = $endReason }) `\r\n"
         "            -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Agent-Token' = $Token } `\r\n"
         "            -TimeoutSec 5 | Out-Null\r\n"),
        # (f) 远程文件结果回传
        ("    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($Payload | ConvertTo-Json -Depth 5 -Compress))\r\n"
         "    for ($i = 1; $i -le 3; $i++) {\r\n"
         "        try {\r\n"
         "            Invoke-RestMethod -Uri ($Server + '/api/agent/remote/file-result?reqId=' + [uri]::EscapeDataString($ReqId)) `\r\n"
         "                -Method Post -Body $bytes -ContentType 'application/json; charset=utf-8' `\r\n"
         "                -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 10 -ErrorAction Stop | Out-Null\r\n",
         "    for ($i = 1; $i -le 3; $i++) {\r\n"
         "        try {\r\n"
         "            Invoke-HwaHttp -Uri ($Server + '/api/agent/remote/file-result?reqId=' + [uri]::EscapeDataString($ReqId)) `\r\n"
         "                -Method POST -Body (ConvertTo-HwaJson $Payload) -ContentType 'application/json; charset=utf-8' `\r\n"
         "                -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 10 | Out-Null\r\n"),
        # (g) 文件上传
        ("            Invoke-RestMethod -Uri ($Server + '/api/agent/remote/file-upload?reqId=' + [uri]::EscapeDataString($rid)) `\r\n"
         "                -Method Post -InFile $full -ContentType 'application/octet-stream' `\r\n"
         "                -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec $timeout -ErrorAction Stop | Out-Null\r\n",
         "            Invoke-HwaHttp -Uri ($Server + '/api/agent/remote/file-upload?reqId=' + [uri]::EscapeDataString($rid)) `\r\n"
         "                -Method POST -InFile $full -ContentType 'application/octet-stream' `\r\n"
         "                -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec $timeout | Out-Null\r\n"),
        # (h) Test-RemoteSession
        ("        $r = Invoke-RestMethod -Uri $u -Method Get -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 8 -ErrorAction Stop\r\n",
         "        $r = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri $u -Method GET -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 8)\r\n"),
        # (i) 行为上报
        ("        $bytes = [System.Text.Encoding]::UTF8.GetBytes(($payload | ConvertTo-Json -Depth 3 -Compress))\r\n"
         "        # 失败时不要推进游标，否则这段时间的窗口标题就永远补不回来了\r\n"
         "        Invoke-RestMethod -Uri ($Server + '/api/agent/activity') -Method Post -Body $bytes `\r\n"
         "            -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Agent-Token' = $Token } `\r\n"
         "            -TimeoutSec 10 -ErrorAction Stop | Out-Null\r\n",
         "        # 失败时不要推进游标，否则这段时间的窗口标题就永远补不回来了\r\n"
         "        Invoke-HwaHttp -Uri ($Server + '/api/agent/activity') -Method POST -Body (ConvertTo-HwaJson $payload) `\r\n"
         "            -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Agent-Token' = $Token } `\r\n"
         "            -TimeoutSec 10 | Out-Null\r\n"),
        # (j) Send-Report
        ("    $json = $Payload | ConvertTo-Json -Depth 8 -Compress\r\n"
         "    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)\r\n"
         "    $headers = @{ 'X-Agent-Token' = $Token }\r\n"
         "    $resp = Invoke-RestMethod -Uri ($Server + '/api/report') -Method Post -Body $bytes `\r\n"
         "        -ContentType 'application/json; charset=utf-8' -Headers $headers -TimeoutSec 20 -ErrorAction Stop\r\n"
         "    return $resp\r\n",
         "    $headers = @{ 'X-Agent-Token' = $Token }\r\n"
         "    $resp = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri ($Server + '/api/report') -Method POST -Body (ConvertTo-HwaJson $Payload) `\r\n"
         "        -ContentType 'application/json; charset=utf-8' -Headers $headers -TimeoutSec 20)\r\n"
         "    return $resp\r\n"),
        # (k) -Once 成功日志
        ("        if ($Once) { Write-Log ('上报成功: ' + ($r | ConvertTo-Json -Compress)) }\r\n",
         "        if ($Once) { Write-Log ('上报成功: ' + (ConvertTo-HwaJson $r)) }\r\n"),
    ]
    for old, new in reps:
        n = s.count(old)
        if n == 0:
            print('!! agent 未命中替换：' + old.split('\r\n')[0][:90])
        elif n > 1:
            print('!! agent 命中 %d 次（只替换第 1 次）：' % n + old.split('\r\n')[0][:90])
        s = s.replace(old, new, 1)
    import re as _re
    for m in _re.finditer(r'.*Invoke-RestMethod.*', s):
        print('!! 残留行：' + m.group(0)[:120])

    # 兼容层注释里提到了这些名字，只允许出现这一次
    assert s.count('Invoke-RestMethod') <= 1, 'still has Invoke-RestMethod'
    assert s.count('ConvertTo-Json') <= 1, 'still has ConvertTo-Json'
    assert s.count('ConvertFrom-Json') <= 1, 'still has ConvertFrom-Json'
    assert 'Get-CimInstance' not in s, 'still has Get-CimInstance'
    assert '[ordered]' not in s, 'still has [ordered]'
    assert 'ToUnixTimeMilliseconds' not in s, 'still has ToUnixTimeMilliseconds'
    assert 'IsNullOrWhiteSpace' not in s, 'still has IsNullOrWhiteSpace'

    if s != orig:
        data = s.encode('utf-8-sig') if not s.startswith('\ufeff') else s.encode('utf-8')
        io.open(p, 'wb').write(data)
        print('HwAssetAgent.ps1 patched, bytes =', len(data))
    else:
        print('HwAssetAgent.ps1 unchanged!?')


def patch_register():
    p = os.path.join(ROOT, 'Register.ps1')
    raw = io.open(p, 'rb').read()
    raw = raw.replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')   # 先归一化 CRLF
    io.open(p, 'wb').write(raw)
    s = raw.decode('utf-8-sig')

    if 'function Invoke-HwaHttp' in s:
        print('Register.ps1 已打过补丁，跳过')
        return

    # 1. 插入兼容层（$cfgPath 定义之后）
    anchor = "$cfgPath = Join-Path $scriptDir 'agent.json'\r\n"
    assert anchor in s
    s = s.replace(anchor, anchor + COMPAT + '\r\n', 1)

    # 2. 配置读取
    s = s.replace(
        'try { $cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { }',
        'try { $cfg = ConvertFrom-HwaJson (Read-HwaFileText $cfgPath) } catch { }')

    # 3. Save-Json：去掉 [ordered]，兼容 IDictionary / PSCustomObject
    old_save = P(r'''
    $obj = [ordered]@{
        server     = $Server
        token      = $Token
        owner      = $Owner2
        department = $Dept2
        assetNo    = $Asset2
        location   = $Loc2
        savedAt    = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    }
    # 保留其它已有字段（interval 等）
    if ($cfg) {
        foreach ($p in $cfg.PSObject.Properties) {
            if (-not $obj.Contains($p.Name)) { $obj[$p.Name] = $p.Value }
        }
    }
    $json = $obj | ConvertTo-Json -Depth 4
''')
    new_save = P(r'''
    $obj = @{
        server     = $Server
        token      = $Token
        owner      = $Owner2
        department = $Dept2
        assetNo    = $Asset2
        location   = $Loc2
        savedAt    = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    }
    # 保留其它已有字段（interval 等）
    if ($cfg) {
        if ($cfg -is [System.Collections.IDictionary]) {
            foreach ($k in @($cfg.Keys)) { if (-not $obj.ContainsKey($k)) { $obj[$k] = $cfg[$k] } }
        } else {
            foreach ($p in $cfg.PSObject.Properties) {
                if (-not $obj.ContainsKey($p.Name)) { $obj[$p.Name] = $p.Value }
            }
        }
    }
    $json = ConvertTo-HwaJson $obj
''')
    assert old_save in s, 'Save-Json block not found'
    s = s.replace(old_save, new_save, 1)

    # 4. 部门/位置列表拉取（PS2 没有 Invoke-RestMethod），失败给出界面提示
    old_fetch = P(r'''
try {
    $r = Invoke-RestMethod -Uri ($Server + '/api/agent/departments') -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 5
    if ($r -and $r.departments) { $depts = @($r.departments) }
    if ($r -and $r.locations) { $locs = @($r.locations) }
} catch { }
''')
    new_fetch = P(r'''
$fetchErr = $false
try {
    $r = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri ($Server + '/api/agent/departments') -Method GET -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 5)
    if ($r -and $r.departments) { $depts = @($r.departments) }
    if ($r -and $r.locations) { $locs = @($r.locations) }
} catch {
    $fetchErr = $true
}
''')
    assert old_fetch in s, 'fetch block not found'
    s = s.replace(old_fetch, new_fetch, 1)

    old_st = P(r'''
$st.AutoSize = $true
$form.Controls.Add($st)
''')
    new_st = P(r'''
$st.AutoSize = $true
$form.Controls.Add($st)
if ($fetchErr) { $st.Text = '部门/位置列表获取失败（网络或密钥问题），两项均可手动填写' }
elseif ($depts.Count -eq 0) { $st.ForeColor = [System.Drawing.Color]::Gray; $st.Text = '服务器暂无部门/位置列表，两项均可手动填写' }
''')
    assert old_st in s
    s = s.replace(old_st, new_st, 1)

    # 兼容层注释里提到这些名字，各允许出现一次
    assert s.count('Invoke-RestMethod') <= 1 and s.count('ConvertTo-Json') <= 1 and s.count('ConvertFrom-Json') <= 1
    assert '[ordered]' not in s

    data = s.encode('utf-8-sig')
    io.open(p, 'wb').write(data)
    print('Register.ps1 patched, bytes =', len(data))


def patch_install():
    p = os.path.join(ROOT, 'install.bat')
    s = io.open(p, 'r', encoding='gbk', newline='').read()

    # PowerShell 存在性检查（XP 可能没装）
    old_head = P(r'''
net session >nul 2>&1
''')
    new_head = P(r'''
powershell -NoProfile -Command "exit 0" >nul 2>&1
if errorlevel 1 (
  echo.
  echo   [错误] 这台电脑没有安装 Windows PowerShell，无法运行采集端。
  echo          Windows XP 需先安装 .NET 3.5 与 PowerShell 2.0（装好后再运行本程序）。
  echo.
  pause
  exit /b 1
)

net session >nul 2>&1
''')
    assert old_head in s
    s = s.replace(old_head, new_head, 1)

    # XP 没有 ProgramData
    old_dest = P(r'''
set "DEST=%ProgramData%\HwAsset"
''')
    new_dest = P(r'''
set "DEST=%ProgramData%\HwAsset"
if not defined ProgramData set "DEST=%ALLUSERSPROFILE%\HwAsset"
''')
    assert old_dest in s
    s = s.replace(old_dest, new_dest, 1)

    # 内联 PowerShell：Get-CimInstance -> Get-WmiObject（PS2 兼容）
    s = s.replace('Get-CimInstance Win32_Process', 'Get-WmiObject Win32_Process')

    # 读取登记结果：ConvertFrom-Json / -Raw 在 PS2 没有，改用正则解析
    old_info = ('for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "$c = Get-Content -LiteralPath '
                '\'!DEST!\\agent.json\' -Raw -Encoding UTF8 | ConvertFrom-Json; Write-Host ($c.owner + \'|\' + '
                '$c.department + \'|\' + $c.location)"`) do set "REGINFO=%%i"\r\n')
    new_info = ('for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "$t=[System.IO.File]::ReadAllText(\'!DEST!\\agent.json\'); '
                '$o=\'\';$d=\'\';$l=\'\'; if($t -match \'\\"owner\\"\\s*:\\s*\\"([^\\"]*)\\"$\'){}; '
                '"`) do set "REGINFO=%%i"\r\n')
    # 上面这行转义太绕，直接用逐行替换法
    lines = s.split('\r\n')
    out = []
    for ln in lines:
        if ln.startswith('for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "$c = Get-Content'):
            out.append('for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "$t=[System.IO.File]::ReadAllText(\'!DEST!\\agent.json\'); $o=\'\';$d=\'\';$l=\'\'; if($t -match \'owner\'){ $o=[System.Text.RegularExpressions.Regex]::Match($t,\'owner\\x22\\s*:\\s*\\x22([^\\x22]*)\\x22\').Groups[1].Value }; if($t -match \'department\'){ $d=[System.Text.RegularExpressions.Regex]::Match($t,\'department\\x22\\s*:\\s*\\x22([^\\x22]*)\\x22\').Groups[1].Value }; if($t -match \'location\'){ $l=[System.Text.RegularExpressions.Regex]::Match($t,\'location\\x22\\s*:\\s*\\x22([^\\x22]*)\\x22\').Groups[1].Value }; Write-Host ($o + \'|\' + $d + \'|\' + $l)"`) do set "REGINFO=%%i"')
        elif 'Get-Content -LiteralPath $f -Tail 5' in ln:
            out.append('powershell -NoProfile -Command "$f=Join-Path $env:LOCALAPPDATA \'HwAsset\\agent.log\'; if(Test-Path -LiteralPath $f){ $L=[System.IO.File]::ReadAllLines($f, [System.Text.Encoding]::UTF8); $n=$L.Length; $st=0; if($n -gt 5){ $st=$n-5 }; for($i=$st; $i -lt $n; $i++){ Write-Host (\'      \' + $L[$i]) } } else { Write-Host \'      [提示] 未找到日志文件\' }" 2>nul')
        else:
            out.append(ln)
    s = '\r\n'.join(out)

    io.open(p, 'wb').write(s.encode('gbk'))
    print('install.bat patched, bytes =', len(s.encode('gbk')))


patch_agent()
patch_register()
patch_install()
print('ALL DONE')
