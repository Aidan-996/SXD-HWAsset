# -*- coding: utf-8 -*-
"""重建 install.bat：修复 LF 换行导致的 cmd 解析错乱（rem 被当命令执行），并把 [7] 自检移到 [6/6] 之后。
输出：GBK 编码 + CRLF 换行。"""
import io

BAT = r"""@echo off
setlocal EnableExtensions EnableDelayedExpansion
title IT资产管理系统 - 采集端安装

rem ============================================================
rem  服务器地址、采集端密钥已内置（双击安装即可，不再询问 IP / 密钥）
rem  双击安装：自动弹出「使用人登记」窗口（部门下拉 / 姓名 / 位置 / 资产编号）
rem  静默安装（批量部署用）：
rem      install.bat " " " " 部门 姓名 [资产编号] [位置]
rem ============================================================
set "DEFAULT_SERVER=http://192.168.188.112:8899"
set "DEFAULT_TOKEN=da0e23b54e45662eae9e2d41a73c57c6"

set "SERVER=%~1"
set "TOKEN=%~2"
set "DEPT=%~3"
set "OWNER=%~4"
set "ASSETNO=%~5"
set "LOCATION=%~6"

if not defined SERVER set "SERVER=%DEFAULT_SERVER%"
if not defined TOKEN set "TOKEN=%DEFAULT_TOKEN%"

net session >nul 2>&1
if errorlevel 1 (
  echo.
  echo   [提示] 请右键此文件，选择「以管理员身份运行」。
  echo.
  pause
  exit /b 1
)

echo.
echo   ============================================
echo     IT资产管理系统 - 采集端安装
echo   ============================================
echo.
echo     服务器 : !SERVER!
echo     密钥   : 已内置（!TOKEN:~0,8!...）
echo.

set "HWSERVER=!SERVER!"
set "HWTOKEN=!TOKEN!"

set "DEST=%ProgramData%\HwAsset"
if not exist "!DEST!" mkdir "!DEST!" >nul 2>&1

echo   [-] 结束正在运行的旧采集端（避免双开）...
powershell -NoProfile -Command "$me=$PID; foreach($i in 1,2,3){ Get-CimInstance Win32_Process | ? { $_.Name -eq 'powershell.exe' -and $_.ProcessId -ne $me -and $_.CommandLine -like '*HwAssetAgent.ps1*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Seconds 1 }" 2>nul

copy /y "%~dp0HwAssetAgent.ps1" "!DEST!\HwAssetAgent.ps1" >nul
copy /y "%~dp0Register.ps1" "!DEST!\Register.ps1" >nul
if errorlevel 1 (
  echo   [错误] 复制文件失败，请检查权限。
  pause
  exit /b 1
)

powershell -NoProfile -Command "$v=(Select-String -LiteralPath '!DEST!\HwAssetAgent.ps1' -Pattern 'AgentVersion\s*=\s*''([^'']+)''').Matches[0].Groups[1].Value; Write-Host ('      已安装采集端版本: v' + $v)" 2>nul

echo   [1/6] 放行 PowerShell 本地脚本（当前用户级，解决「禁止运行脚本」报错）...
powershell -NoProfile -Command "try { Set-ExecutionPolicy -Scope CurrentUser RemoteSigned -Force -ErrorAction Stop; Write-Host '      已允许本机运行本地脚本' } catch { Write-Host '      [提示] 设置未成功，不影响本次安装（安装流程已内置绕过）' }" 2>nul

echo   [2/6] 添加到 Windows Defender 白名单（防止截屏脚本被误报拦截）...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Add-MpPreference -ExclusionPath '!DEST!' -ErrorAction Stop; Add-MpPreference -ExclusionPath (Join-Path $env:LOCALAPPDATA 'HwAsset') -ErrorAction Stop; Write-Host '      已加入 Defender 白名单' } catch { Write-Host '      [提示] 未能自动加白，如采集端被拦截请手动添加该目录' }" 2>nul

echo   [3/6] 登记使用人信息...
if defined OWNER (
  rem ---------- 静默安装：命令行已给部门 / 姓名 ----------
  echo         静默安装：部门=!DEPT!  使用人=!OWNER!
  powershell -NoProfile -ExecutionPolicy Bypass -File "!DEST!\Register.ps1" -Server "!SERVER!" -Token "!TOKEN!" -Owner "!OWNER!" -Department "!DEPT!" -AssetNo "!ASSETNO!" -Location "!LOCATION!" -Silent
) else (
  rem ---------- 交互安装：弹出图形登记窗口（部门下拉 / 姓名 / 位置 / 资产编号）----------
  echo         正在弹出「使用人登记」窗口，请在电脑前完成登记...
  powershell -NoProfile -ExecutionPolicy Bypass -File "!DEST!\Register.ps1" -Server "!SERVER!" -Token "!TOKEN!"
)

if not exist "!DEST!\agent.json" (
  echo   [错误] 未完成登记（agent.json 未生成），安装中止。
  pause
  exit /b 1
)

rem ---------- 从 agent.json 读取登记结果用于展示 ----------
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "$c = Get-Content '!DEST!\agent.json' -Raw -Encoding UTF8 | ConvertFrom-Json; Write-Host ($c.owner + '|' + $c.department)"`) do set "REGINFO=%%i"
for /f "tokens=1,2 delims=|" %%a in ("!REGINFO!") do (
  set "HWOWNER=%%a"
  set "HWDEPT=%%b"
)
echo         使用人=!HWOWNER!  部门=!HWDEPT!

echo   [4/6] 注册开机自启...
schtasks /Create /TN "HwAssetAgent" /TR "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"!DEST!\HwAssetAgent.ps1\"" /SC ONLOGON /RL HIGHEST /F >nul 2>&1
if errorlevel 1 (
  echo         [提示] 计划任务注册失败，可稍后手动重装。
) else (
  echo         已注册计划任务 HwAssetAgent
)

echo   [5/6] 正在采集一次硬件上报资产...
powershell -NoProfile -ExecutionPolicy Bypass -File "!DEST!\HwAssetAgent.ps1" -Once

echo   [6/6] 启动后台常驻采集端...
start "" /min powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "!DEST!\HwAssetAgent.ps1"

echo   [7] 自检：等待采集端启动并输出日志...
timeout /t 6 /nobreak >nul
powershell -NoProfile -Command "Write-Host '      ---- 采集端日志（最新 3 行）----'; Get-Content (Join-Path $env:LOCALAPPDATA 'HwAsset\agent.log') -Tail 3 | ForEach-Object { Write-Host ('      ' + $_) }" 2>nul

echo.
echo   安装完成！约 1 分钟后刷新管理页面即可看到这台电脑。
echo   如需修改使用人 / 部门信息，重新运行 Register.ps1 或在网页端修改。
echo   日志位置: %LOCALAPPDATA%\HwAsset\agent.log
echo.
pause
"""

# 统一 CRLF
bat = BAT.replace('\r\n', '\n').replace('\n', '\r\n')
data = bat.encode('gbk')
for p in (r'hwasset\agent\install.bat', r'dist\SXD-HWAsset\agent\install.bat'):
    with io.open(p, 'wb') as f:
        f.write(data)
    print('written', p, len(data), 'bytes')

# 校验
raw = io.open(r'hwasset\agent\install.bat', 'rb').read()
assert raw.count(b'\n') == raw.count(b'\r\n'), 'CRLF check failed'
assert '登记'.encode('gbk') in raw
print('CRLF OK, GBK OK, lines:', raw.count(b'\r\n'))
