# ==================================================================
#  HwAssetAgent.lib.ps1 —— 基础功能库（JSON 解析 / HTTP 传输 / 远程文件命令）
#  说明：主脚本 HwAssetAgent.ps1 超过 1000 行，按功能拆分；
#        本文件由主脚本启动时自动加载（dot-source），请勿单独运行。
# ==================================================================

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

# ---------- 在线更新：与服务器包哈希比对，不一致则下载自替换并重启 ----------
function Get-HwaSelfHash {
    $files = @('HwAssetAgent.collect.ps1', 'HwAssetAgent.lib.ps1', 'HwAssetAgent.ps1', 'Register.ps1') | Sort-Object
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $ms = New-Object System.IO.MemoryStream
        foreach ($f in $files) {
            $b = [System.IO.File]::ReadAllBytes((Join-Path $scriptDir $f))
            $ms.Write($b, 0, $b.Length)
        }
        return ([System.BitConverter]::ToString($sha.ComputeHash($ms.ToArray()))).Replace('-', '').ToLower()
    } finally { $sha.Dispose() }
}
function Invoke-HwaDownload {
    param([string]$Uri, [string]$OutFile, [string]$Token = '')
    if ($PSVersionTable.PSVersion.Major -ge 3) {
        Invoke-WebRequest -Uri $Uri -OutFile $OutFile -UseBasicParsing -TimeoutSec 120 -Headers @{ 'X-Agent-Token' = $Token }
        return
    }
    $wh = New-Object -ComObject WinHttp.WinHttpRequest.5.1
    $wh.SetTimeouts(10000, 10000, 60000, 60000)
    $wh.Open('GET', $Uri, $false)
    if ($Token) { $wh.SetRequestHeader('X-Agent-Token', $Token) }
    $wh.Send()
    if ($wh.Status -ne 200) { throw ('HTTP ' + $wh.Status) }
    $ad = New-Object -ComObject ADODB.Stream
    $ad.Type = 1
    $ad.Open()
    $ad.Write($wh.ResponseBody)
    $ad.SaveToFile($OutFile, 2)
    $ad.Close()
}
function Update-HwaFromServer {
    # OTA 自更新 v3：独立 cmd 进程下载/解压/替换/重启；不拉起隐藏 PowerShell（避免火绒 HIPS 拦截）
    if (-not $script:agentPkgHashRemote) { return }
    if ($script:hwaUpdating) { return }
    $self = Get-HwaSelfHash
    if ($self -eq $script:agentPkgHashRemote) { return }
    $script:hwaUpdating = $true
    Write-Log ('发现采集端新版本（' + $script:agentPkgHashRemote.Substring(0, 8) + '），启动独立更新进程')
    $work = Join-Path ([System.IO.Path]::GetTempPath()) ('hwa_up_' + (Get-Date -Format 'HHmmss'))
    New-Item -ItemType Directory -Path $work -Force | Out-Null
    $up = Join-Path $work 'do-update.cmd'
    $nl = [Environment]::NewLine
    $lines = @(
        '@echo off',
        'rem HWAsset OTA updater (detached) v3',
        ('set "LOG=' + $work + '\update.log"'),
        'echo %date% %time% start >> "%LOG%"',
        '%SystemRoot%\System32\curl.exe -s -S -f --max-time 300 -H "X-Agent-Token: __TOKEN__" -o "__WORK__\update.zip" "__URL__" >> "%LOG%" 2>&1',
        'if not exist "__WORK__\update.zip" goto :fail',
        '%SystemRoot%\System32\tar.exe -xf "__WORK__\update.zip" -C "__WORK__" >> "%LOG%" 2>&1',
        'if not exist "__WORK__\agent\HwAssetAgent.ps1" goto :fail',
        'echo extracted >> "%LOG%"',
        'schtasks /end /tn HwAssetAgent >nul 2>&1',
        'ping -n 2 127.0.0.1 >nul',
        ':retry',
        'copy /y "__WORK__\agent\HwAssetAgent.ps1" "%ProgramData%\HwAsset\" >nul 2>&1',
        'copy /y "__WORK__\agent\HwAssetAgent.lib.ps1" "%ProgramData%\HwAsset\" >nul 2>&1',
        'copy /y "__WORK__\agent\HwAssetAgent.collect.ps1" "%ProgramData%\HwAsset\" >nul 2>&1',
        'copy /y "__WORK__\agent\Register.ps1" "%ProgramData%\HwAsset\" >nul 2>&1',
        'if exist "__WORK__\agent\guard.cmd" copy /y "__WORK__\agent\guard.cmd" "%ProgramData%\HwAsset\" >nul 2>&1',
        'if exist "__WORK__\agent\huorong-trust.ps1" copy /y "__WORK__\agent\huorong-trust.ps1" "%ProgramData%\HwAsset\" >nul 2>&1',
        'fc /b "__WORK__\agent\HwAssetAgent.ps1" "%ProgramData%\HwAsset\HwAssetAgent.ps1" >nul 2>&1',
        'if errorlevel 1 ( ping -n 3 127.0.0.1 >nul & goto retry )',
        'fc /b "__WORK__\agent\HwAssetAgent.lib.ps1" "%ProgramData%\HwAsset\HwAssetAgent.lib.ps1" >nul 2>&1',
        'if errorlevel 1 ( ping -n 3 127.0.0.1 >nul & goto retry )',
        'fc /b "__WORK__\agent\HwAssetAgent.collect.ps1" "%ProgramData%\HwAsset\HwAssetAgent.collect.ps1" >nul 2>&1',
        'if errorlevel 1 ( ping -n 3 127.0.0.1 >nul & goto retry )',
        'schtasks /run /tn HwAssetAgent >nul 2>&1',
        'echo %date% %time% done >> "%LOG%"',
        'rmdir /s /q "__WORK__"',
        'del "%~f0"',
        'exit /b 0',
        ':fail',
        'echo %date% %time% FAILED >> "%LOG%"',
        'exit /b 1'
    )
    $uc = ($lines -join $nl)
    $uc = $uc.Replace('__WORK__', $work).Replace('__URL__', ($Server + '/api/agent/update-package')).Replace('__TOKEN__', $Token)
    [IO.File]::WriteAllText($up, $uc, [Text.Encoding]::ASCII)
    Start-Process -FilePath 'cmd.exe' -ArgumentList ('/c "' + $up + '"') -WindowStyle Hidden
    Write-Log '在线更新：独立更新进程已启动（下载/替换/重启由其完成）'
    Release-AgentMutex
    exit 0
}

# ---------- RMM 运维扩展（命令执行 / USB 检测 / 黑名单 / 软件清单 / 系统信息） ----------
function Get-HwaUsbDrives {
    $out = @()
    try {
        Get-WmiObject Win32_LogicalDisk -Filter 'DriveType=2' -ErrorAction Stop | ForEach-Object { $out += $_.DeviceID }
    } catch {}
    return ($out -join ',')
}
function Get-HwaBlacklistHit {
    param([string[]]$Names)
    if (-not $Names -or $Names.Count -eq 0) { return '' }
    try {
        $procs = Get-Process -ErrorAction SilentlyContinue
        foreach ($p in $procs) {
            foreach ($n in $Names) {
                if ($n -and $p.ProcessName -like $n) { return ($p.ProcessName + '|' + $p.Id) }
            }
        }
    } catch {}
    return ''
}
function Get-HwaSoftware {
    $out = @()
    $paths = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    foreach ($p in $paths) {
        try {
            Get-ItemProperty $p -ErrorAction SilentlyContinue | ForEach-Object {
                if ($_.DisplayName) {
                    $out += @{ n = [string]$_.DisplayName; v = [string]$_.DisplayVersion; pub = [string]$_.Publisher }
                }
            }
        } catch {}
    }
    $seen = @{}
    $uniq = @()
    foreach ($i in $out) {
        if ($i.n -and -not $seen.ContainsKey($i.n.ToLower())) { $seen[$i.n.ToLower()] = 1; $uniq += $i }
    }
    return $uniq
}
function Get-HwaSysInfo {
    $r = @{ hotfix = 0; autostart = @(); lastboot = '' }
    try { $r.hotfix = @(Get-WmiObject Win32_QuickFixEngineering -ErrorAction SilentlyContinue).Count } catch {}
    try {
        Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue | ForEach-Object {
            $_.PSObject.Properties | ForEach-Object {
                if ($_.Name -notlike 'PS*') { $r.autostart += ($_.Name + ' = ' + [string]$_.Value) }
            }
        }
    } catch {}
    try { $r.lastboot = [string]((Get-WmiObject Win32_OperatingSystem -ErrorAction SilentlyContinue).LastBootUpTime) } catch {}
    return $r
}
function Invoke-HwaCmdLocal {
    param([string]$Cmd)
    try {
        $out = cmd.exe /c $Cmd 2>&1 | Out-String
        if ($out.Length -gt 65536) { $out = $out.Substring(0, 65536) }
        return $out
    } catch { return ('执行失败: ' + $_.Exception.Message) }
}
