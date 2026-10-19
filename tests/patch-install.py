# -*- coding: utf-8 -*-
"""给 install.bat 增加「防病毒白名单」步骤并重排步骤编号"""
import io, os

P = r'C:\Users\Administrator\WorkBuddy\2026-10-18-16-01-34\hwasset\agent\install.bat'
s = open(P, 'rb').read().decode('gbk')

old = (
    'echo   [1/3] 正在注册开机自启...\r\n'
    'schtasks /Create /TN "HwAssetAgent" /TR "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \\"!DEST!\\HwAssetAgent.ps1\\"" /SC ONLOGON /RL HIGHEST /F >nul 2>&1\r\n'
    'if errorlevel 1 (\r\n'
    '  echo         [警告] 计划任务注册失败，可稍后手动运行。\r\n'
    ') else (\r\n'
    '  echo         已注册计划任务 HwAssetAgent\r\n'
    ')\r\n'
    '\r\n'
    'echo   [2/3] 正在测试连接并上报资产...\r\n'
    'powershell -NoProfile -ExecutionPolicy Bypass -File "!DEST!\\HwAssetAgent.ps1" -Once\r\n'
    '\r\n'
    'echo   [3/3] 正在后台启动采集端...\r\n'
    'start "" /min powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "!DEST!\\HwAssetAgent.ps1"\r\n'
).replace('\r\n', '\n').replace('\n', '\r\n')

new = (
    'echo   [1/4] 正在添加防病毒白名单（采集脚本含截屏功能，杀软可能误报）...\r\n'
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Add-MpPreference -ExclusionPath \'!DEST!\' -ErrorAction Stop; Add-MpPreference -ExclusionPath (Join-Path $env:LOCALAPPDATA \'HwAsset\') -ErrorAction Stop; Write-Host \'      已加入 Windows Defender 白名单\' } catch { Write-Host \'      [提示] 未能自动添加白名单，若采集端被杀软拦截请手动添加该目录\' }"\r\n'
    '\r\n'
    'echo   [2/4] 正在注册开机自启...\r\n'
    'schtasks /Create /TN "HwAssetAgent" /TR "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \\"!DEST!\\HwAssetAgent.ps1\\"" /SC ONLOGON /RL HIGHEST /F >nul 2>&1\r\n'
    'if errorlevel 1 (\r\n'
    '  echo         [警告] 计划任务注册失败，可稍后手动运行。\r\n'
    ') else (\r\n'
    '  echo         已注册计划任务 HwAssetAgent\r\n'
    ')\r\n'
    '\r\n'
    'echo   [3/4] 正在测试连接并上报资产...\r\n'
    'powershell -NoProfile -ExecutionPolicy Bypass -File "!DEST!\\HwAssetAgent.ps1" -Once\r\n'
    '\r\n'
    'echo   [4/4] 正在后台启动采集端...\r\n'
    'start "" /min powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "!DEST!\\HwAssetAgent.ps1"\r\n'
).replace('\r\n', '\n').replace('\n', '\r\n')

if old not in s:
    raise SystemExit('old block not found')

s = s.replace(old, new)
open(P, 'wb').write(s.encode('gbk'))
print('patched', os.path.getsize(P), 'bytes')
