@echo off
rem ============================================================
rem  SXD HWAsset Server launcher (used by Windows Scheduled Task)
rem  - waits for port 8899 to be free (max 60s)
rem  - writes console output to logs\server.log
rem ============================================================
setlocal
cd /d "%~dp0"
if not exist "logs" mkdir "logs"

set NODE_EXE=C:\Users\Administrator\.workbuddy\binaries\node\versions\22.22.2-6\node.exe
if not exist "%NODE_EXE%" set NODE_EXE=node

rem 等待 8899 端口释放（最多 60 秒）
set /a tries=0
:waitport
netstat -ano | findstr /r /c:":8899 .*LISTENING" >nul 2>&1
if errorlevel 1 goto run
set /a tries+=1
if %tries% geq 30 (
  echo [%date% %time%] port 8899 still busy, giving up >> "logs\server.log"
  exit /b 2
)
timeout /t 2 /nobreak >nul
goto waitport

:run
echo. >> "logs\server.log"
echo [%date% %time%] starting server >> "logs\server.log"
"%NODE_EXE%" backend\src\index.js >> "logs\server.log" 2>&1
echo [%date% %time%] server exited with code %errorlevel% >> "logs\server.log"
exit /b %errorlevel%
