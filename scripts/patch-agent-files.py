# -*- coding: utf-8 -*-
"""采集端新增远程文件能力：
   - Invoke-FileCmd：list（列磁盘/目录）/ download（上传文件）
   - Test-RemoteSession 轮询响应与远程会话帧响应里处理 fileReq
"""
P = r"C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent\HwAssetAgent.ps1"
raw = open(P, 'rb').read()
bom = raw.startswith(b'\xef\xbb\xbf')
s = raw.decode('utf-8-sig')

if 'Invoke-FileCmd' in s:
    print('already patched')
    raise SystemExit(0)

block = r'''# ---------- 远程文件：代为列目录 / 上传文件 ----------
function Post-FileResult {
    param($ReqId, $Payload)
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes(($Payload | ConvertTo-Json -Depth 5 -Compress))
        Invoke-RestMethod -Uri ($Server + '/api/agent/remote/file-result?reqId=' + [uri]::EscapeDataString($ReqId)) `
            -Method Post -Body $bytes -ContentType 'application/json; charset=utf-8' `
            -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 10 -ErrorAction Stop | Out-Null
    } catch { }
}

function Invoke-FileCmd {
    param($Cmd)
    if (-not $Cmd -or -not $Cmd.reqId) { return }
    $rid = [string]$Cmd.reqId
    $ftype = [string]$Cmd.type
    $fpath = [string]$Cmd.path
    try {
        if ($ftype -eq 'list') {
            $items = @()
            if (-not $fpath) {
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
                $kids = @(Get-ChildItem -LiteralPath $fpath -Force -ErrorAction Stop)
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
            }
            Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; items = $items }
        } elseif ($ftype -eq 'download') {
            if (-not ($fpath -and (Test-Path -LiteralPath $fpath -PathType Leaf))) {
                Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '文件不存在或已被移动' }
                return
            }
            $fi = Get-Item -LiteralPath $fpath -Force
            if ($fi.Length -gt 300MB) {
                Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '文件超过 300MB，暂不支持下载' }
                return
            }
            Invoke-RestMethod -Uri ($Server + '/api/agent/remote/file-upload?reqId=' + [uri]::EscapeDataString($rid)) `
                -Method Post -InFile $fpath -ContentType 'application/octet-stream' `
                -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 300 -ErrorAction Stop | Out-Null
        } else {
            Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = '未知指令类型' }
        }
    } catch {
        Post-FileResult -ReqId $rid -Payload @{ reqId = $rid; error = ('读取失败: ' + $_.Exception.Message) }
    }
}

'''

anchor = 'function Test-RemoteSession {'
assert anchor in s
s = s.replace(anchor, block + anchor, 1)

# 轮询响应里处理 fileReq
old1 = (
"        $r = Invoke-RestMethod -Uri $u -Method Get -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 8 -ErrorAction Stop\n"
"        if ($r.mode -eq 'active') {"
)
new1 = (
"        $r = Invoke-RestMethod -Uri $u -Method Get -Headers @{ 'X-Agent-Token' = $Token } -TimeoutSec 8 -ErrorAction Stop\n"
"        if ($r.fileReq) { Invoke-FileCmd -Cmd $r.fileReq }\n"
"        if ($r.mode -eq 'active') {"
)
assert old1 in s
s = s.replace(old1, new1, 1)

# 远程会话帧响应里处理 fileReq
old2 = "                if ($r.inputs) { Invoke-RemoteInputs -Events $r.inputs }"
new2 = old2 + "\n                if ($r.fileReq) { Invoke-FileCmd -Cmd $r.fileReq }"
assert old2 in s
s = s.replace(old2, new2, 1)

open(P, 'wb').write((b'\xef\xbb\xbf' if bom else b'') + s.encode('utf-8'))
print('agent file-cmd patched')
