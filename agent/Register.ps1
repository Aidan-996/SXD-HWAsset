<#
  硬件资产管理系统 · 使用人登记窗口
  ------------------------------------------------------------
  双击运行或由 install.bat 自动调用：
   · 首次安装时弹出，登记 使用人 / 部门 / 位置 / 资产编号
   · 部门下拉列表自动从服务器获取
   · 保存后写入本机 agent.json，采集端下次心跳自动上报
  命令行静默：powershell -File Register.ps1 -Server http://IP:8899 -Token 密钥 -Owner 张三 -Department 技术部 -AssetNo IT-001 -Location 3楼 -Silent
#>
param(
    [string]$Server,
    [string]$Token,
    [string]$Owner,
    [string]$Department,
    [string]$AssetNo,
    [string]$Location,
    [switch]$Silent
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$cfgPath = Join-Path $scriptDir 'agent.json'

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


# 读取现有配置
$cfg = $null
if (Test-Path -LiteralPath $cfgPath) {
    try { $cfg = ConvertFrom-HwaJson (Read-HwaFileText $cfgPath) } catch { }
}
if (-not $Server -and $cfg -and $cfg.server) { $Server = [string]$cfg.server }
if (-not $Token -and $cfg -and $cfg.token) { $Token = [string]$cfg.token }
if (-not $Owner -and $cfg -and $cfg.owner) { $Owner = [string]$cfg.owner }
if (-not $Department -and $cfg -and $cfg.department) { $Department = [string]$cfg.department }
if (-not $AssetNo -and $cfg -and $cfg.assetNo) { $AssetNo = [string]$cfg.assetNo }
if (-not $Location -and $cfg -and $cfg.location) { $Location = [string]$cfg.location }
if (-not $Server) { $Server = 'http://192.168.100.25:8899' }
$Server = $Server.TrimEnd('/')

function Save-Json {
    param($Owner2, $Dept2, $Asset2, $Loc2)
    if (-not $Token) { throw '缺少采集密钥（token），已取消保存以免覆盖原有配置' }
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
    # 先写临时文件再替换，避免写一半断电把 agent.json 写坏
    $tmp = $cfgPath + '.tmp'
    [System.IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
    if ([System.IO.File]::Exists($cfgPath)) {
        try { [System.IO.File]::Replace($tmp, $cfgPath, $null) }
        catch { Move-Item -LiteralPath $tmp -Destination $cfgPath -Force }
    } else {
        Move-Item -LiteralPath $tmp -Destination $cfgPath -Force
    }
}

# ---------- 静默模式 ----------
if ($Silent) {
    if (-not $Owner) {
        Write-Host '静默模式缺少 -Owner 参数，已退出（未做任何修改）'
        exit 2
    }
    try {
        Save-Json $Owner $Department $AssetNo $Location
        Write-Host "已登记：使用人=$Owner 部门=$Department 编号=$AssetNo 位置=$Location"
        exit 0
    } catch {
        Write-Host ('保存失败：' + $_.Exception.Message)
        exit 1
    }
}

# ---------- 拉取部门 / 位置列表 ----------
$depts = @()
$locs = @()
$fetchErr = $false
try {
    $r = ConvertFrom-HwaJson (Invoke-HwaHttp -Uri ($Server + '/api/agent/departments') -Method GET -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 5)
    if ($r -and $r.departments) { $depts = @($r.departments) }
    if ($r -and $r.locations) { $locs = @($r.locations) }
} catch {
    $fetchErr = $true
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$form = New-Object System.Windows.Forms.Form
$form.Text = '电脑使用人登记 · IT资产管理系统'
$form.Size = New-Object System.Drawing.Size(460, 420)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.Topmost = $true
$form.BackColor = [System.Drawing.Color]::White

$lbTitle = New-Object System.Windows.Forms.Label
$lbTitle.Text = '请登记这台电脑的使用信息'
$lbTitle.Font = New-Object System.Drawing.Font('Microsoft YaHei', 12, [System.Drawing.FontStyle]::Bold)
$lbTitle.Location = New-Object System.Drawing.Point(24, 16)
$lbTitle.AutoSize = $true
$form.Controls.Add($lbTitle)

$lbSub = New-Object System.Windows.Forms.Label
$lbSub.Text = '信息会同步到 IT 资产管理系统，方便设备管理与维护'
$lbSub.ForeColor = [System.Drawing.Color]::Gray
$lbSub.Location = New-Object System.Drawing.Point(24, 46)
$lbSub.AutoSize = $true
$form.Controls.Add($lbSub)

function Add-Field {
    param([string]$Label, [string]$Value, [int]$Y)
    $lb = New-Object System.Windows.Forms.Label
    $lb.Text = $Label
    $lb.Location = New-Object System.Drawing.Point(28, $Y)
    $lb.AutoSize = $true
    $form.Controls.Add($lb)
    $tx = New-Object System.Windows.Forms.TextBox
    $tx.Text = $Value
    $tx.Location = New-Object System.Drawing.Point(120, ($Y - 4))
    $tx.Size = New-Object System.Drawing.Size(290, 24)
    $form.Controls.Add($tx)
    return $tx
}

$txOwner = Add-Field '使用人姓名' $Owner 88
$lbDept = New-Object System.Windows.Forms.Label
$lbDept.Text = '所属部门'
$lbDept.Location = New-Object System.Drawing.Point(28, 130)
$lbDept.AutoSize = $true
$form.Controls.Add($lbDept)
$cbDept = New-Object System.Windows.Forms.ComboBox
$cbDept.Location = New-Object System.Drawing.Point(120, 126)
$cbDept.Size = New-Object System.Drawing.Size(290, 24)
$cbDept.DropDownStyle = 'DropDown'   # 允许手填（服务器没有该部门时）
foreach ($d in $depts) { [void]$cbDept.Items.Add($d) }
$cbDept.Text = $Department
$form.Controls.Add($cbDept)
# 不自动选中第一个部门：否则用户不选也会把列表第一项当成他的部门存进去
if ($Department) { $cbDept.Text = $Department }

$txAsset = Add-Field '资产编号' $AssetNo 172
# 存放位置：下拉选择系统已维护的位置，也允许手填（服务器暂无该位置时）
$lbLoc = New-Object System.Windows.Forms.Label
$lbLoc.Text = '存放位置'
$lbLoc.Location = New-Object System.Drawing.Point(28, 214)
$lbLoc.AutoSize = $true
$form.Controls.Add($lbLoc)
$cbLoc = New-Object System.Windows.Forms.ComboBox
$cbLoc.Location = New-Object System.Drawing.Point(120, 210)
$cbLoc.Size = New-Object System.Drawing.Size(290, 24)
$cbLoc.DropDownStyle = 'DropDown'
foreach ($l in $locs) { [void]$cbLoc.Items.Add($l) }
if ($Location) {
    if (-not $cbLoc.Items.Contains($Location)) { [void]$cbLoc.Items.Add($Location) }
    $cbLoc.Text = $Location
} elseif ($locs.Count -gt 0) {
    $cbLoc.SelectedIndex = -1
}
$form.Controls.Add($cbLoc)
$ckConfirm = New-Object System.Windows.Forms.CheckBox
$ckConfirm.Text = '我已确认以上信息属实'
$ckConfirm.Location = New-Object System.Drawing.Point(120, 262)
$ckConfirm.AutoSize = $true
$form.Controls.Add($ckConfirm)

$btOk = New-Object System.Windows.Forms.Button
$btOk.Text = '确定登记'
$btOk.Location = New-Object System.Drawing.Point(120, 300)
$btOk.Size = New-Object System.Drawing.Size(130, 34)
$btOk.BackColor = [System.Drawing.Color]::FromArgb(37, 99, 235)
$btOk.ForeColor = [System.Drawing.Color]::White
$btOk.FlatStyle = 'Flat'
$form.Controls.Add($btOk)

$btSkip = New-Object System.Windows.Forms.Button
$btSkip.Text = '跳过'
$btSkip.Location = New-Object System.Drawing.Point(270, 300)
$btSkip.Size = New-Object System.Drawing.Size(80, 34)
$btSkip.FlatStyle = 'Flat'
$form.Controls.Add($btSkip)

$st = New-Object System.Windows.Forms.Label
$st.ForeColor = [System.Drawing.Color]::FromArgb(225, 29, 72)
$st.Location = New-Object System.Drawing.Point(120, 344)
$st.AutoSize = $true
$form.Controls.Add($st)
if ($fetchErr) { $st.Text = '部门/位置列表获取失败（网络或密钥问题），两项均可手动填写' }
elseif ($depts.Count -eq 0) { $st.ForeColor = [System.Drawing.Color]::Gray; $st.Text = '服务器暂无部门/位置列表，两项均可手动填写' }

$btOk.Add_Click({
    $o = $txOwner.Text.Trim()
    if (-not $o) { $st.Text = '请填写使用人姓名'; $txOwner.Focus(); return }
    if (-not $ckConfirm.Checked) { $st.Text = '请先勾选"我已确认以上信息属实"'; return }
    try {
        Save-Json $o $cbDept.Text.Trim() $txAsset.Text.Trim() $cbLoc.Text.Trim()
        [System.Windows.Forms.MessageBox]::Show('登记成功！信息已保存，稍后将自动同步到资产系统。', '完成', 'OK', 'Information') | Out-Null
        $form.Close()
    } catch {
        # 常见原因：不是管理员权限、文件被占用、磁盘只读
        $st.Text = '保存失败：' + $_.Exception.Message
    }
})
$btSkip.Add_Click({ $form.Close() })
$txOwner.Add_KeyDown({ if ($_.KeyCode -eq 'Enter') { $btOk.PerformClick() } })

[void]$form.ShowDialog()
