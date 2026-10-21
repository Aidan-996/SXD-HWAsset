@echo off
setlocal EnableExtensions
title 硬件资产管理 - 卸载采集端
chcp 936 >nul

net session >nul 2>&1
if errorlevel 1 (
  echo   请以管理员身份运行本脚本
  pause
  exit /b 1
)

echo   正在停止采集端...
schtasks /End /TN "HwAssetAgent" >nul 2>&1
rem 采集端是以隐藏窗口方式运行的，窗口标题不等于脚本名，必须按命令行匹配进程
powershell -NoProfile -Command "$me=$PID; for($i=0;$i -lt 10;$i++){ $p=@(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessId -ne $me -and $_.CommandLine -like '*HwAssetAgent.ps1*' }); if($p.Count -eq 0){ exit 0 }; $p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Seconds 1 }; exit 1" 2>nul
if errorlevel 1 (
  echo   [警告] 仍有采集端进程未能结束，请手动在任务管理器结束 powershell.exe。
)

echo   正在删除开机自启任务...
schtasks /Delete /TN "HwAssetAgent" /F >nul 2>&1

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
