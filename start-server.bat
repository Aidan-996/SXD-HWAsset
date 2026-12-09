@echo off
setlocal EnableExtensions
title 硬件资产管理 - 服务端

cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo   未检测到 Node.js，请先安装 Node.js 18 或更高版本：
  echo   https://nodejs.org/
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo   首次运行，正在安装依赖...
  call npm install --no-audit --no-fund
)

node backend/src/index.js
pause
