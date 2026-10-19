# -*- coding: utf-8 -*-
"""兼容层 v3：纯 PS2 实现 JSON 解析（去掉 Add-Type 编译），WinHttp COM 优先"""
import io, os

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'agent'))

def P(s):
    return s.replace('\r\n', '\n').replace('\n', '\r\n')

COMPAT = P(r'''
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
    if ($c -eq 't') { $script:hwaJPos += 4; return $true }
    if ($c -eq 'f') { $script:hwaJPos += 5; return $false }
    if ($c -eq 'n') { $script:hwaJPos += 4; return $null }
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
        $wh.WaitForResponse($TimeoutSec)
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
''')

def replace_compat(path):
    p = os.path.join(ROOT, path)
    s = io.open(p, 'r', encoding='utf-8-sig', newline='').read()
    a = s.find('# ---------- 老系统兼容层')
    b = s.find('# ---------- 兼容层结束 ----------')
    assert a > 0 and b > a, path + ': markers not found'
    b = b + len('# ---------- 兼容层结束 ----------\r\n')
    s = s[:a] + COMPAT.strip('\r\n') + '\r\n' + s[b:]
    data = s.encode('utf-8-sig')
    data = data.replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')
    io.open(p, 'wb').write(data)
    print(path, '-> v3, bytes =', len(data))

replace_compat('HwAssetAgent.ps1')
replace_compat('Register.ps1')
print('DONE')
