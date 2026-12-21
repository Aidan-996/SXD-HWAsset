@echo off
setlocal EnableExtensions
rem HwAssetAgent watchdog v3 (batch only; no PowerShell for checks/launch except minimized agent)
set "DEST=C:\ProgramData\HwAsset"
set "INTERACTIVE=0"
for /f "tokens=1,2" %%a in ('query user 2^>nul ^| findstr /i "console"') do set "INTERACTIVE=1"
set "AGENT_PID="
for /f "tokens=1,2 delims==" %%a in ('wmic process where "name='powershell.exe' and CommandLine like '%%HwAssetAgent.ps1%%'" get ProcessId /value 2^>nul') do if /i "%%a"=="ProcessId" set "AGENT_PID=%%b"
set "AGENT_SID="
for /f "tokens=1,2 delims==" %%a in ('wmic process where "name='powershell.exe' and CommandLine like '%%HwAssetAgent.ps1%%'" get SessionId /value 2^>nul') do if /i "%%a"=="SessionId" set "AGENT_SID=%%b"
if defined AGENT_PID (
  if "%INTERACTIVE%"=="1" if "%AGENT_SID%"=="0" (
    taskkill /f /pid %AGENT_PID% >nul 2>&1
    ping -n 2 127.0.0.1 >nul
    schtasks /run /tn HwAssetAgent >nul 2>&1
  )
  exit /b 0
)
if "%INTERACTIVE%"=="1" (
  schtasks /run /tn HwAssetAgent >nul 2>&1
  exit /b 0
)
start "" /min powershell.exe -NoProfile -WindowStyle Minimized -ExecutionPolicy Bypass -File "%DEST%\HwAssetAgent.ps1"
exit /b 0
