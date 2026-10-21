# -*- coding: utf-8 -*-
"""为 install.bat 增加三层开机自启保障（保持 GBK + CRLF）"""
import os

os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
p = os.path.join('agent', 'install.bat')
b = open(p, 'rb').read().decode('gbk')

old = (
    'echo   [4/6] 注册开机自启...\r\n'
    'schtasks /Create /TN "HwAssetAgent" /TR "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \\"!DEST!\\HwAssetAgent.ps1\\"" /SC ONLOGON /RL HIGHEST /F >nul 2>&1\r\n'
    'if errorlevel 1 (\r\n'
    '  echo         [警告] 计划任务注册失败（不影响本次运行，重启后需手动启动）。\r\n'
    ') else (\r\n'
    '  echo         已注册计划任务 HwAssetAgent\r\n'
    ')\r\n'
)

PS = 'powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File'

new = (
    'echo   [4/6] 注册开机自启（三层保障）...\r\n'
    'rem ---- 保障 1：用户登录即启动（ONLOGON）—— 截屏/行为采集必须在交互会话里才能拿到画面 ----\r\n'
    'schtasks /Create /TN "HwAssetAgent" /TR "' + PS + ' \\"!DEST!\\HwAssetAgent.ps1\\"" /SC ONLOGON /RL HIGHEST /F >nul 2>&1\r\n'
    'if errorlevel 1 (\r\n'
    '  echo         [警告] 计划任务 HwAssetAgent 注册失败。\r\n'
    ') else (\r\n'
    '  echo         已注册计划任务 HwAssetAgent\r\n'
    ')\r\n'
    '\r\n'
    'rem ---- 保障 2：开机即启动（ONSTART + SYSTEM），不依赖是否有人登录 ----\r\n'
    'rem 用于远程重启 / 无人值守时立刻恢复资产上报；SYSTEM 会话截不到桌面，只做上报与心跳\r\n'
    'schtasks /Create /TN "HwAssetAgentBoot" /TR "' + PS + ' \\"!DEST!\\HwAssetAgent.ps1\\"" /SC ONSTART /RU SYSTEM /RL HIGHEST /F >nul 2>&1\r\n'
    'if errorlevel 1 (\r\n'
    '  echo         [提示] 开机启动任务未注册（部分精简系统不支持 SYSTEM 任务，不影响登录启动）。\r\n'
    ') else (\r\n'
    '  echo         已注册开机启动任务 HwAssetAgentBoot\r\n'
    ')\r\n'
    '\r\n'
    'rem ---- 保障 3：启动文件夹快捷方式，兜底计划任务被安全软件拦截的情况 ----\r\n'
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $s=New-Object -ComObject WScript.Shell; $k=$s.CreateShortcut((Join-Path ([Environment]::GetFolderPath(\'Startup\')) \'HwAssetAgent.lnk\')); $k.TargetPath=\'powershell.exe\'; $k.Arguments=\'-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \\"!DEST!\\HwAssetAgent.ps1\\"\'; $k.WorkingDirectory=\'!DEST!\'; $k.WindowStyle=7; $k.Save(); Write-Host \'         已创建登录启动项（启动文件夹兜底）\' } catch { Write-Host \'         [提示] 启动文件夹兜底项创建失败，不影响前两层自启\' }" 2>nul\r\n'
)

assert old in b, '未找到原段落'
b = b.replace(old, new)
open(p, 'wb').write(b.encode('gbk'))

b2 = open(p, 'rb').read()
print('install.bat 已更新')
print('CRLF =', b2.count(b'\r\n'), '| 裸 LF =', b2.count(b'\n') - b2.count(b'\r\n'))
print('含 ONSTART =', b'ONSTART' in b2, '| 含 HwAssetAgentBoot =', b'HwAssetAgentBoot' in b2)
