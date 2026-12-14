@echo off
setlocal EnableExtensions
title 硬件资产管理 - 卸载采集端（IT 专用）
chcp 936 >nul

rem ============================================================
rem  IT 专用卸载脚本：需要 管理员权限 + IT 解锁码
rem  用法：右键以管理员身份运行后输入解锁码；或命令行 uninstall.bat 解锁码
rem ============================================================

net session >nul 2>&1
if errorlevel 1 (
  echo   请以管理员身份运行本脚本
  pause
  exit /b 1
)

set "UNLOCK_HASH=7d40b4cf4f7066fedb0aadc99b9cf324f6166d794d97b871454d023eb9a390a5"
set "CODE=%~1"
if not defined CODE set /p "CODE=  请输入 IT 解锁码（联系 IT 管理员获取）: "

set /a TRY=1
:checkcode
powershell -NoProfile -Command "exit ([int](-not ([System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash([System.Text.Encoding]::UTF8.GetBytes('%CODE%'))).Replace('-','').ToLower() -eq '%UNLOCK_HASH%')))" >nul 2>&1
if errorlevel 1 (
  set /a TRY+=1
  if %TRY% gtr 3 (
    echo.
    echo   [拒绝] 解锁码错误，已取消卸载。如确需卸载请联系 IT 管理员。
    pause
    exit /b 1
  )
  echo   解锁码错误（第 %TRY% 次，共 3 次机会）。
  set /p "CODE=  请重新输入 IT 解锁码: "
  goto checkcode
)

echo   解锁成功，开始卸载...

echo   正在移除守护任务...
schtasks /Delete /TN "HwAssetAgentGuard" /F >nul 2>&1

echo   正在停止采集端...
schtasks /End /TN "HwAssetAgent" >nul 2>&1
rem 采集端是以隐藏窗口方式运行的，必须按命令行匹配进程
powershell -NoProfile -Command "$me=$PID; for($i=0;$i -lt 10;$i++){ $p=@(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessId -ne $me -and $_.CommandLine -like '*HwAssetAgent.ps1*' }); if($p.Count -eq 0){ exit 0 }; $p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Seconds 1 }; exit 1" 2>nul
if errorlevel 1 (
  echo   [警告] 仍有采集端进程未能结束，请手动在任务管理器结束 powershell.exe。
)

echo   正在删除开机自启任务...
schtasks /Delete /TN "HwAssetAgent" /F >nul 2>&1
schtasks /Delete /TN "HwAssetAgentBoot" /F >nul 2>&1

echo   正在删除登录启动项...
powershell -NoProfile -Command "Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath('Startup')) 'HwAssetAgent.lnk') -Force -ErrorAction SilentlyContinue" 2>nul

echo   正在清理程序文件...
if exist "%ProgramData%\HwAsset" rmdir /s /q "%ProgramData%\HwAsset" >nul 2>&1

echo   正在清理日志与屏幕监控缓存...
if exist "%LOCALAPPDATA%\HwAsset" rmdir /s /q "%LOCALAPPDATA%\HwAsset" >nul 2>&1

echo   正在移除 Defender 排除项...
powershell -NoProfile -Command "try { Remove-MpPreference -ExclusionPath '%ProgramData%\HwAsset' -ErrorAction SilentlyContinue; Remove-MpPreference -ExclusionPath (Join-Path $env:LOCALAPPDATA 'HwAsset') -ErrorAction SilentlyContinue } catch { }" 2>nul

echo.
echo   卸载完成（服务端仍保留该设备的历史记录）。
if exist "%ProgramData%\HwAsset" echo   [提示] 程序目录仍存在，可能被占用，请重启后手动删除。
echo.
pause
exit /b 0

