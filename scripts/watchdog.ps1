# Service watchdog: restart the asset server if its port is not listening.
# Registered as scheduled task (SYSTEM, every 5 minutes). Self-locating: works in any install dir.
$ErrorActionPreference = 'SilentlyContinue'

$root = Split-Path -Parent $PSScriptRoot
$port = 8899
$logsDir = Join-Path $root 'logs'
$cfgPath = Join-Path $root 'config.json'
if (Test-Path $cfgPath) {
  try {
    $cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($cfg.port) { $port = [int]$cfg.port }
    if ($cfg.storage -and $cfg.storage.logsDir) {
      $p = [string]$cfg.storage.logsDir
      if ($p -match '^[a-zA-Z]:[\\/]' -or $p.StartsWith('\\')) { $logsDir = $p } else { $logsDir = Join-Path $root $p }
    }
  } catch { }
}
if (-not (Test-Path $logsDir)) { New-Item -ItemType Directory -Force -Path $logsDir | Out-Null }
$log = Join-Path $logsDir 'watchdog.log'
$stamp = Get-Date -Format 'yyyy/MM/dd HH:mm:ss'

$listen = Get-NetTCPConnection -LocalPort $port -State Listen
if (-not $listen) {
  $task = 'HWAssetServer'
  if (-not (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue)) { $task = 'SXD-HWAsset-Server' }
  if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
    Start-ScheduledTask -TaskName $task
    Add-Content -Path $log -Value "[$stamp] port $port not listening, restarted $task" -Encoding UTF8
  } else {
    Add-Content -Path $log -Value "[$stamp] port $port not listening and no service task found" -Encoding UTF8
  }
} elseif ((Test-Path $log) -and ((Get-Item $log).Length -gt 200000)) {
  $tail = Get-Content $log -Tail 200
  Set-Content -Path $log -Value $tail -Encoding UTF8
}

# 守护采集端：检查采集端写的心跳标记（ProgramData\HwAsset\agent.last），
# 超过 15 分钟没有更新则通过计划任务拉回（计划任务在用户会话中运行，截屏/远程控制可用）
$agentFile = Join-Path $env:ProgramData 'HwAsset\HwAssetAgent.ps1'
$agentMark = Join-Path $env:ProgramData 'HwAsset\agent.last'
$needAgent = $true
try {
  if (Test-Path $agentMark) {
    $t = [int64](Get-Content $agentMark -Raw -ErrorAction Stop)
    if (([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $t) -lt 900000) { $needAgent = $false }
  }
} catch { }
if ($needAgent -and (Test-Path $agentFile)) {
  $hasTask = Get-ScheduledTask -TaskName 'HwAssetAgent' -ErrorAction SilentlyContinue
  if ($hasTask) {
    Start-ScheduledTask -TaskName 'HwAssetAgent'
    # 双保险：schtasks 直接触发一次（SYSTEM 下两种方式都可用）
    Start-Process -FilePath 'schtasks.exe' -ArgumentList '/Run', '/TN', 'HwAssetAgent' -WindowStyle Hidden
    Add-Content -Path $log -Value "[$stamp] agent heartbeat stale, restarted HwAssetAgent task" -Encoding UTF8
  } else {
    Add-Content -Path $log -Value "[$stamp] agent heartbeat stale but HwAssetAgent task not found" -Encoding UTF8
  }
}
