# Reproduce agent Get-Metrics memory block + pure-PS JSON serializer, find why mem=0
$ErrorActionPreference = 'Stop'

# 1) WMI values
$os = Get-WmiObject Win32_OperatingSystem
$totalKB = [double]$os.TotalVisibleMemorySize
$freeKB = [double]$os.FreePhysicalMemory
$usedKB = $totalKB - $freeKB
$m = @{}
$m.memTotal = [int64]($totalKB * 1024)
$m.memUsed = [int64]($usedKB * 1024)
$m.memUsedPct = if ($totalKB -gt 0) { [math]::Round(($usedKB / $totalKB) * 100, 1) } else { 0 }
Write-Host "WMI: memTotal=$($m.memTotal) memUsed=$($m.memUsed) memUsedPct=$($m.memUsedPct)"

# 2) load agent's ConvertTo-HwaJson (pure PS serializer) and serialize
$src = Get-Content 'C:\ProgramData\HwAsset\HwAssetAgent.ps1' -Raw -Encoding UTF8
# extract the function definition block
$start = $src.IndexOf('function ConvertTo-HwaJson')
$depth = 0; $end = -1
for ($i = $start; $i -lt $src.Length; $i++) {
  $c = $src[$i]
  if ($c -eq '{') { $depth++ }
  elseif ($c -eq '}') { $depth--; if ($depth -eq 0) { $end = $i; break } }
}
$fnSrc = $src.Substring($start, $end - $start + 1)
Invoke-Expression $fnSrc
Write-Host "serializer loaded: $(($fnSrc -split "`n").Count) lines"

try {
  $json = ConvertTo-HwaJson $m
  Write-Host "JSON: $json"
} catch {
  Write-Host "SERIALIZE FAIL: $($_.Exception.GetType().Name): $($_.Exception.Message)"
}
