# -*- coding: utf-8 -*-
"""兼容层 v2：WinHttp COM 优先 + C# JSON 解析器（.NET 2.0 可用）"""
import io, os

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'agent'))

CS_JSON = r'''
namespace HwaTools {
public class Json {
    private string s; private int i;
    private Json(string text) { s = text; i = 0; }
    public static object Parse(string text) {
        Json j = new Json(text);
        j.Ws();
        object v = j.Val();
        return v;
    }
    private void Ws() { while (i < s.Length && char.IsWhiteSpace(s[i])) i++; }
    private object Val() {
        Ws();
        if (i >= s.Length) return null;
        char c = s[i];
        if (c == '{') return Obj();
        if (c == '[') return Arr();
        if (c == '"') return Str();
        if (c == 't') { i += 4; return (object)true; }
        if (c == 'f') { i += 5; return (object)false; }
        if (c == 'n') { i += 4; return null; }
        return Num();
    }
    private System.Collections.Generic.Dictionary<string, object> Obj() {
        System.Collections.Generic.Dictionary<string, object> d = new System.Collections.Generic.Dictionary<string, object>();
        i++; Ws();
        if (i < s.Length && s[i] == '}') { i++; return d; }
        while (true) {
            Ws();
            string k = Str();
            Ws();
            i++;
            object v = Val();
            d[k] = v;
            Ws();
            if (i < s.Length && s[i] == ',') { i++; continue; }
            if (i < s.Length && s[i] == '}') { i++; break; }
            break;
        }
        return d;
    }
    private System.Collections.Generic.List<object> Arr() {
        System.Collections.Generic.List<object> l = new System.Collections.Generic.List<object>();
        i++; Ws();
        if (i < s.Length && s[i] == ']') { i++; return l; }
        while (true) {
            object v = Val();
            l.Add(v);
            Ws();
            if (i < s.Length && s[i] == ',') { i++; continue; }
            if (i < s.Length && s[i] == ']') { i++; break; }
            break;
        }
        return l;
    }
    private string Str() {
        System.Text.StringBuilder sb = new System.Text.StringBuilder();
        i++;
        while (i < s.Length) {
            char c = s[i];
            if (c == '\\') {
                i++;
                char e = s[i];
                if (e == 'n') sb.Append('\n');
                else if (e == 'r') sb.Append('\r');
                else if (e == 't') sb.Append('\t');
                else if (e == 'b') sb.Append('\b');
                else if (e == 'f') sb.Append('\f');
                else if (e == 'u') { sb.Append((char)System.Convert.ToInt32(s.Substring(i + 1, 4), 16)); i += 4; }
                else sb.Append(e);
                i++;
            } else if (c == '"') { i++; break; }
            else { sb.Append(c); i++; }
        }
        return sb.ToString();
    }
    private object Num() {
        int st = i;
        while (i < s.Length && "-+.eE0123456789".IndexOf(s[i]) >= 0) i++;
        string t = s.Substring(st, i - st);
        if (t.IndexOf('.') >= 0 || t.IndexOf('e') >= 0 || t.IndexOf('E') >= 0) {
            double d = 0;
            double.TryParse(t, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out d);
            return (object)d;
        }
        long n = 0;
        long.TryParse(t, System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out n);
        return (object)n;
    }
}
}
'''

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

# C# 版 JSON 解析器：.NET 2.0 就能编译运行，Win7/XP 不依赖任何 PS3+ 组件
$script:hwaJsonReady = $false
function Get-HwaJsonReady {
    if ($script:hwaJsonReady) { return $true }
    try {
        Add-Type -TypeDefinition @'
CSJSON
'@ -ErrorAction Stop
        $script:hwaJsonReady = $true
    } catch {
        Write-Host ('[警告] JSON 解析组件初始化失败：' + $_.Exception.Message)
        $script:hwaJsonReady = $false
    }
    return $script:hwaJsonReady
}

function ConvertFrom-HwaJson {
    param([string]$Text)
    if ([string]::IsNullOrEmpty($Text)) { return $null }
    if (-not (Get-HwaJsonReady)) { return $null }
    try { return [HwaTools.Json]::Parse($Text) } catch { return $null }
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
        try {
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
        } catch { throw }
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
''').replace('CSJSON', CS_JSON)

def replace_compat(path):
    p = os.path.join(ROOT, path)
    s = io.open(p, 'r', encoding='utf-8-sig', newline='').read()
    a = s.find('# ---------- 老系统兼容层')
    b = s.find('# ---------- 兼容层结束 ----------')
    assert a > 0 and b > a, path + ': compat markers not found'
    b = b + len('# ---------- 兼容层结束 ----------\r\n')
    s = s[:a] + COMPAT.strip('\r\n') + '\r\n' + s[b:]
    io.open(p, 'wb').write(s.encode('utf-8-sig'))
    print(path, 'compat replaced, bytes =', len(s.encode('utf-8-sig')))

replace_compat('HwAssetAgent.ps1')
replace_compat('Register.ps1')
print('DONE')
