@echo off
setlocal EnableExtensions EnableDelayedExpansion
title IT资产管理系统 - 采集端安装
chcp 936 >nul

rem ============================================================
rem  服务器地址、采集端密钥已内置（双击安装即可，不再询问 IP / 密钥）
rem  双击安装：自动弹出「使用人登记」窗口（部门下拉 / 姓名 / 位置 / 资产编号）
rem  静默安装（批量部署用）：
rem      install.bat "" "" 部门 姓名 [资产编号] [位置]
rem      第 1、2 个参数留空即使用内置服务器与密钥
rem ============================================================
set "DEFAULT_SERVER=http://192.168.2.7:8899"
set "DEFAULT_TOKEN=2528617702f29d56c57ad0c81d3af069"

set "SERVER=%~1"
set "TOKEN=%~2"
set "DEPT=%~3"
set "OWNER=%~4"
set "ASSETNO=%~5"
set "LOCATION=%~6"

rem 空参数经 cmd 传递后可能变成一个空格，先去掉首尾空格再判断
for /f "tokens=* delims= " %%a in ("!SERVER!") do set "SERVER=%%a"
for /f "tokens=* delims= " %%a in ("!TOKEN!") do set "TOKEN=%%a"
if "!SERVER!"=="" set "SERVER=%DEFAULT_SERVER%"
if "!TOKEN!"=="" set "TOKEN=%DEFAULT_TOKEN%"

powershell -NoProfile -Command "exit 0" >nul 2>&1
if errorlevel 1 (
  echo.
  echo   [错误] 这台电脑没有安装 Windows PowerShell，无法运行采集端。
  echo          Windows XP 需先安装 .NET 3.5 与 PowerShell 2.0（装好后再运行本程序）。
  echo.
  pause
  exit /b 1
)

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
echo     密钥   : 已内置（****）
echo.

set "HWSERVER=!SERVER!"
set "HWTOKEN=!TOKEN!"

set "DEST=%ProgramData%\HwAsset"
if not defined ProgramData set "DEST=%ALLUSERSPROFILE%\HwAsset"
if not exist "!DEST!" (
  mkdir "!DEST!" >nul 2>&1
  if not exist "!DEST!" (
    echo   [错误] 无法创建目录 !DEST!，请检查权限或磁盘空间。
    pause
    exit /b 1
  )
)

echo   [-] 结束正在运行的旧采集端（避免旧版本占用文件）...
powershell -NoProfile -Command "$me=$PID; for($i=0;$i -lt 15;$i++){ $p=@(Get-WmiObject Win32_Process -ErrorAction SilentlyContinue | ? { $_.ProcessId -ne $me -and $_.CommandLine -like '*HwAssetAgent.ps1*' }); if($p.Count -eq 0){ exit 0 }; $p | %% { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Seconds 1 }; exit 1" 2>nul
if errorlevel 1 (
  echo   [错误] 旧采集端进程未能结束，请先在任务管理器结束 powershell.exe 后重试。
  pause
  exit /b 1
)

copy /y "%~dp0HwAssetAgent.ps1" "!DEST!\HwAssetAgent.ps1" >nul
if errorlevel 1 goto :copyfail
copy /y "%~dp0Register.ps1" "!DEST!\Register.ps1" >nul
if errorlevel 1 goto :copyfail
copy /y "%~dp0HwAssetAgent.lib.ps1" "!DEST!\HwAssetAgent.lib.ps1" >nul
if errorlevel 1 goto :copyfail
copy /y "%~dp0HwAssetAgent.collect.ps1" "!DEST!\HwAssetAgent.collect.ps1" >nul
if errorlevel 1 goto :copyfail
fc /b "%~dp0HwAssetAgent.ps1" "!DEST!\HwAssetAgent.ps1" >nul 2>&1
if errorlevel 1 goto :copyfail
fc /b "%~dp0Register.ps1" "!DEST!\Register.ps1" >nul 2>&1
if errorlevel 1 goto :copyfail
fc /b "%~dp0HwAssetAgent.lib.ps1" "!DEST!\HwAssetAgent.lib.ps1" >nul 2>&1
if errorlevel 1 goto :copyfail
fc /b "%~dp0HwAssetAgent.collect.ps1" "!DEST!\HwAssetAgent.collect.ps1" >nul 2>&1
if errorlevel 1 goto :copyfail

powershell -NoProfile -Command "$v=(Select-String -LiteralPath '!DEST!\HwAssetAgent.ps1' -Pattern 'AgentVersion\s*=\s*''([^'']+)''').Matches[0].Groups[1].Value; if($v){ Write-Host ('      已安装采集端版本: v' + $v) } else { Write-Host '      [警告] 未能读取采集端版本号' }" 2>nul

echo   [1/6] 放行 PowerShell 本地脚本（当前用户级，解决「禁止运行脚本」报错）...
powershell -NoProfile -Command "try { Set-ExecutionPolicy -Scope CurrentUser RemoteSigned -Force -ErrorAction Stop; Write-Host '      已允许本机运行本地脚本' } catch { Write-Host '      [提示] 设置未成功，不影响本次安装（安装流程已内置绕过）' }" 2>nul

echo   [2/6] 添加到 Windows Defender 白名单（防止截屏脚本被误报拦截）...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Add-MpPreference -ExclusionPath '!DEST!' -ErrorAction Stop; Add-MpPreference -ExclusionPath (Join-Path $env:LOCALAPPDATA 'HwAsset') -ErrorAction Stop; Write-Host '      已加入 Defender 白名单' } catch { Write-Host '      [提示] 未能自动加白，如采集端被拦截请手动添加该目录' }" 2>nul

echo   [3/6] 登记使用人信息...
rem 备份旧配置：登记失败时恢复，避免出现「重装后还是上一任使用人」
if exist "!DEST!\agent.json" copy /y "!DEST!\agent.json" "!DEST!\agent.json.bak" >nul 2>&1

if defined OWNER (
  rem ---------- 静默安装：命令行已给部门 / 姓名 ----------
  echo         静默安装：部门=!DEPT!  使用人=!OWNER!
  powershell -NoProfile -ExecutionPolicy Bypass -File "!DEST!\Register.ps1" -Server "!SERVER!" -Token "!TOKEN!" -Owner "!OWNER!" -Department "!DEPT!" -AssetNo "!ASSETNO!" -Location "!LOCATION!" -Silent
  if errorlevel 1 (
    echo   [错误] 静默登记失败（需要管理员权限，或参数不完整）。
    if exist "!DEST!\agent.json.bak" copy /y "!DEST!\agent.json.bak" "!DEST!\agent.json" >nul 2>&1
    pause
    exit /b 1
  )
) else (
  rem ---------- 交互安装：弹出图形登记窗口（部门下拉 / 姓名 / 位置 / 资产编号）----------
  echo         正在弹出「使用人登记」窗口，请在电脑前完成登记...
  powershell -NoProfile -ExecutionPolicy Bypass -File "!DEST!\Register.ps1" -Server "!SERVER!" -Token "!TOKEN!"
)

if not exist "!DEST!\agent.json" (
  echo   [错误] 未完成登记（agent.json 未生成），安装中止。
  if exist "!DEST!\agent.json.bak" copy /y "!DEST!\agent.json.bak" "!DEST!\agent.json" >nul 2>&1
  pause
  exit /b 1
)

rem ---------- 从 agent.json 读取登记结果用于展示 ----------
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "$t=[System.IO.File]::ReadAllText('!DEST!\agent.json'); $o='';$d='';$l=''; if($t -match 'owner'){ $o=[System.Text.RegularExpressions.Regex]::Match($t,'owner\x22\s*:\s*\x22([^\x22]*)\x22').Groups[1].Value }; if($t -match 'department'){ $d=[System.Text.RegularExpressions.Regex]::Match($t,'department\x22\s*:\s*\x22([^\x22]*)\x22').Groups[1].Value }; if($t -match 'location'){ $l=[System.Text.RegularExpressions.Regex]::Match($t,'location\x22\s*:\s*\x22([^\x22]*)\x22').Groups[1].Value }; Write-Host ($o + '|' + $d + '|' + $l)"`) do set "REGINFO=%%i"
for /f "tokens=1,2,3 delims=|" %%a in ("!REGINFO!") do (
  set "HWOWNER=%%a"
  set "HWDEPT=%%b"
  set "HWLOC=%%c"
)
echo         使用人=!HWOWNER!  部门=!HWDEPT!  位置=!HWLOC!

echo   [4/6] 注册开机自启（三层保障）...
rem ---- 保障 1：用户登录即启动（ONLOGON）—— 截屏/行为采集必须在交互会话里才能拿到画面 ----
schtasks /Create /TN "HwAssetAgent" /TR "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"!DEST!\HwAssetAgent.ps1\"" /SC ONLOGON /RL HIGHEST /F >nul 2>&1
if errorlevel 1 (
  echo         [警告] 计划任务 HwAssetAgent 注册失败。
) else (
  echo         已注册计划任务 HwAssetAgent
)

rem ---- 保障 2：开机即启动（ONSTART + SYSTEM），不依赖是否有人登录 ----
rem 用于远程重启 / 无人值守时立刻恢复资产上报；SYSTEM 会话截不到桌面，只做上报与心跳
schtasks /Create /TN "HwAssetAgentBoot" /TR "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"!DEST!\HwAssetAgent.ps1\"" /SC ONSTART /RU SYSTEM /RL HIGHEST /F >nul 2>&1
if errorlevel 1 (
  echo         [提示] 开机启动任务未注册（部分精简系统不支持 SYSTEM 任务，不影响登录启动）。
) else (
  echo         已注册开机启动任务 HwAssetAgentBoot
)

rem ---- 保障 3：启动文件夹快捷方式，兜底计划任务被安全软件拦截的情况 ----
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $s=New-Object -ComObject WScript.Shell; $k=$s.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'HwAssetAgent.lnk')); $k.TargetPath='powershell.exe'; $k.Arguments='-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"!DEST!\HwAssetAgent.ps1\"'; $k.WorkingDirectory='!DEST!'; $k.WindowStyle=7; $k.Save(); Write-Host '         已创建登录启动项（启动文件夹兜底）' } catch { Write-Host '         [提示] 启动文件夹兜底项创建失败，不影响前两层自启' }" 2>nul

rem ---- 保障 4：守护任务（SYSTEM 每分钟自检，采集端被结束则自动拉起，防普通用户关闭）----
> "!DEST!\guard.cmd" echo @powershell -NoProfile -WindowStyle Hidden -EncodedCommand aQBmACgALQBuAG8AdAAgACgARwBlAHQALQBDAGkAbQBJAG4AcwB0AGEAbgBjAGUAIABXAGkAbgAzADIAXwBQAHIAbwBjAGUAcwBzACAALQBFAHIAcgBvAHIAQQBjAHQAaQBvAG4AIABTAGkAbABlAG4AdABsAHkAQwBvAG4AdABpAG4AdQBlACAAfAAgAFcAaABlAHIAZQAtAE8AYgBqAGUAYwB0ACAAewAgACQAXwAuAEMAbwBtAG0AYQBuAGQATABpAG4AZQAgAC0AbABpAGsAZQAgACcAKgBIAHcAQQBzAHMAZQB0AEEAZwBlAG4AdAAuAHAAcwAxACoAJwAgAH0AKQApAHsAIABzAGMAaAB0AGEAcwBrAHMAIAAvAHIAdQBuACAALwB0AG4AIABIAHcAQQBzAHMAZQB0AEEAZwBlAG4AdAAgADIAPgAkAG4AdQBsAGwAOwAgAHMAYwBoAHQAYQBzAGsAcwAgAC8AcgB1AG4AIAAvAHQAbgAgAEgAdwBBAHMAcwBlAHQAQQBnAGUAbgB0AEIAbwBvAHQAIAAyAD4AJABuAHUAbABsACAAfQA=
schtasks /Create /TN "HwAssetAgentGuard" /TR "\"!DEST!\guard.cmd\"" /SC MINUTE /MO 1 /RU SYSTEM /RL HIGHEST /F >nul 2>&1
if not "!errorlevel!"=="0" (
  echo         [提示] 守护任务未注册（不影响正常自启与上报）。
) else (
  echo         已注册守护任务 HwAssetAgentGuard（每分钟自检，被结束自动拉起）
)

rem ---- 加固：程序目录普通用户只读（防误删 / 篡改采集端文件）----
icacls "!DEST!" /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-32-545:(OI)(CI)RX" >nul 2>&1
if not "!errorlevel!"=="0" (
  echo         [提示] 目录加固未完成（不影响功能）。
) else (
  echo         已加固程序目录（普通用户只读，仅管理员可修改）
)
)

echo   [5/6] 正在采集一次硬件上报资产...
powershell -NoProfile -ExecutionPolicy Bypass -File "!DEST!\HwAssetAgent.ps1" -Once
if errorlevel 1 (
  echo         [警告] 首次上报失败，请检查服务器地址、采集密钥与网络；采集端会自动重试。
)

echo   [6/6] 启动后台常驻采集端...
start "" /min powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "!DEST!\HwAssetAgent.ps1"
timeout /t 4 /nobreak >nul
powershell -NoProfile -Command "$p=@(Get-WmiObject Win32_Process -ErrorAction SilentlyContinue | ? { $_.CommandLine -like '*HwAssetAgent.ps1*' }); if($p.Count -gt 0){ Write-Host ('      采集端已启动（进程 ' + $p.Count + ' 个）') } else { Write-Host '      [警告] 未检测到采集端进程，请查看日志' }" 2>nul

echo   [7] 自检：采集端日志（最新 5 行）...
powershell -NoProfile -Command "$f=Join-Path $env:LOCALAPPDATA 'HwAsset\agent.log'; if(Test-Path -LiteralPath $f){ $L=[System.IO.File]::ReadAllLines($f, [System.Text.Encoding]::UTF8); $n=$L.Length; $st=0; if($n -gt 5){ $st=$n-5 }; for($i=$st; $i -lt $n; $i++){ Write-Host ('      ' + $L[$i]) } } else { Write-Host '      [提示] 未找到日志文件' }" 2>nul

echo.
echo   安装完成！约 1 分钟后刷新管理页面即可看到这台电脑。
echo   如需修改使用人 / 部门 / 位置，重新运行 Register.ps1 即可（无需重启采集端，1 分钟内自动生效）。
echo   日志位置: %LOCALAPPDATA%\HwAsset\agent.log
echo.
pause
exit /b 0

:copyfail
echo   [错误] 复制采集端文件失败或校验不一致，请检查权限 / 杀毒软件拦截 / 磁盘空间。
pause
exit /b 1
