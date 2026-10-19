# -*- coding: utf-8 -*-
"""修复 install.bat 杀旧采集端逻辑：排除自身 PID + 重试 3 轮；并显示安装版本号"""
import io, re, sys

P = r"C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent\install.bat"
raw = io.open(P, "r", encoding="gbk", errors="replace").read()

OLD_KILL = r'''powershell -NoProfile -Command "Get-CimInstance Win32_Process | ? { $_.Name -eq 'powershell.exe' -and $_.CommandLine -like '*HwAssetAgent.ps1*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" 2>nul'''
NEW_KILL = r'''powershell -NoProfile -Command "$me=$PID; foreach($i in 1,2,3){ Get-CimInstance Win32_Process | ? { $_.Name -eq 'powershell.exe' -and $_.ProcessId -ne $me -and $_.CommandLine -like '*HwAssetAgent.ps1*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Seconds 1 }" 2>nul'''

if OLD_KILL not in raw:
    # 宽松匹配：按行找含 HwAssetAgent.ps1 的 Stop-Process 行
    lines = raw.split("\r\n")
    hit = [i for i, l in enumerate(lines) if "Stop-Process" in l and "HwAssetAgent.ps1" in l]
    if not hit:
        print("未找到旧杀进程行，中止")
        sys.exit(1)
    lines[hit[0]] = NEW_KILL
    raw = "\r\n".join(lines)
else:
    raw = raw.replace(OLD_KILL, NEW_KILL)

# 在复制文件成功后追加：显示已安装版本号
ANCHOR = 'echo   [1/6]'
VER_LINE = ('powershell -NoProfile -Command "$v=(Select-String -LiteralPath \'!DEST!\\HwAssetAgent.ps1\' '
            "-Pattern 'AgentVersion\\s*=\\s*''([^'']+)'''').Matches[0].Groups[1].Value; "
            "Write-Host ('      已安装采集端版本: v' + $v)\" 2>nul\r\n")
if "已安装采集端版本" not in raw:
    raw = raw.replace(ANCHOR, VER_LINE + "\r\n" + ANCHOR, 1)

io.open(P, "w", encoding="gbk", newline="").write(raw)
print("install.bat 已更新")

# 校验关键行
chk = io.open(P, "r", encoding="gbk").read()
for key in ("$me=$PID", "foreach($i in 1,2,3)", "已安装采集端版本"):
    print(key, "->", "OK" if key in chk else "MISSING")
