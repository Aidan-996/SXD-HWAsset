# -*- coding: utf-8 -*-
"""1) 采集端截图绘制鼠标指针（远程画面/屏幕监控都能看到对方鼠标）
   2) 采集端启动时单实例保护
   3) install.bat 重装前先结束旧采集端进程"""
import sys

AGENT = r"C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent"

# ---------- 1+2. HwAssetAgent.ps1 ----------
p1 = AGENT + r"\HwAssetAgent.ps1"
raw = open(p1, 'rb').read()
bom = raw.startswith(b'\xef\xbb\xbf')
s = raw.decode('utf-8-sig')

if 'Add-CursorOverlay' not in s:
    helper = (
        "\n# 把当前鼠标指针绘制到截图上（截屏默认不含光标，远程查看/监控需要看到鼠标）\n"
        "function Add-CursorOverlay {\n"
        "    param($Graphics, [int]$OriginX, [int]$OriginY)\n"
        "    try {\n"
        "        $cur = [System.Windows.Forms.Cursor]::Current\n"
        "        if ($cur) {\n"
        "            $cp = [System.Windows.Forms.Cursor]::Position\n"
        "            $rect = New-Object System.Drawing.Rectangle `\n"
        "                (($cp.X - $cur.HotSpot.X - $OriginX), ($cp.Y - $cur.HotSpot.Y - $OriginY)), `\n"
        "                $cur.Size\n"
        "            $cur.Draw($Graphics, $rect)\n"
        "        }\n"
        "    } catch { }\n"
        "}\n\n"
    )
    anchor = "function Send-ScreenShot {"
    assert anchor in s
    s = s.replace(anchor, helper + anchor, 1)

copy_line = "        $g.CopyFromScreen($vs.X, $vs.Y, 0, 0, $bmp.Size)"
call_line = copy_line + "\n        Add-CursorOverlay -Graphics $g -OriginX $vs.X -OriginY $vs.Y"
cnt = s.count(copy_line)
assert cnt == 2, 'CopyFromScreen count=%d' % cnt
s = s.replace(copy_line, call_line)

if '单实例保护' not in s:
    guard = (
        "# 单实例保护：已有采集端在运行则直接退出，避免双开重复上报\n"
        "try {\n"
        "    $dup = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'powershell.exe' -and $_.ProcessId -ne $PID -and $_.CommandLine -like '*HwAssetAgent.ps1*' }\n"
        "    if ($dup) { Write-Log '检测到已有采集端实例，本次不重复启动'; exit 0 }\n"
        "} catch { }\n\n"
    )
    anchor2 = "Write-Log ('采集端启动 v{0}"
    assert anchor2 in s
    s = s.replace(anchor2, guard + anchor2, 1)

open(p1, 'wb').write((b'\xef\xbb\xbf' if bom else b'') + s.encode('utf-8'))
print('agent patched: cursor=%s, guard=%s, copycalls=%d' % ('Add-CursorOverlay' in s, '单实例保护' in s, s.count('Add-CursorOverlay -Graphics')))

# ---------- 3. install.bat ----------
p2 = AGENT + r"\install.bat"
raw2 = open(p2, 'rb').read()
b2 = raw2.decode('gbk')
if '结束正在运行的旧采集端' not in b2:
    kill_step = (
        "echo   [-] 结束正在运行的旧采集端（避免双开）...\n"
        "powershell -NoProfile -Command \"Get-CimInstance Win32_Process | ? { $_.Name -eq 'powershell.exe' -and $_.CommandLine -like '*HwAssetAgent.ps1*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }\" 2>nul\n"
        "\n"
    )
    anchor3 = 'copy /y "%~dp0HwAssetAgent.ps1"'
    assert anchor3 in b2
    b2 = b2.replace(anchor3, kill_step + anchor3, 1)
    open(p2, 'wb').write(b2.encode('gbk'))
print('install.bat kill-step:', '结束正在运行的旧采集端' in b2)
