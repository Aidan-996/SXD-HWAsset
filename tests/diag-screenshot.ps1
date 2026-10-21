# Diagnostic: capture screen and upload, pinpoint Send-ScreenShot failure
$ErrorActionPreference = 'Continue'
$cfgPath = 'C:\ProgramData\HwAsset\agent.json'
$cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
$Server = $cfg.server
$Token = $cfg.token
$machineId = '14fcebd6-b666-438a-9db2-f2e2b0800e6d'
Write-Host "server=$Server"

try {
  Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
  Add-Type -AssemblyName System.Drawing -ErrorAction Stop
  Write-Host "[OK] assemblies loaded"
} catch { Write-Host "[FAIL] assemblies: $($_.Exception.Message)" }

try {
  $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
  Write-Host "[OK] VirtualScreen ${($vs.Width)}x${($vs.Height)} at ${($vs.X)},${($vs.Y)}"
} catch { Write-Host "[FAIL] VirtualScreen: $($_.Exception.Message)" }

$tmp = Join-Path $env:TEMP ('hwdiag-' + [guid]::NewGuid().ToString('N') + '.jpg')
$w = 0; $h = 0
try {
  $bmp = New-Object System.Drawing.Bitmap -ArgumentList ([int]$vs.Width), ([int]$vs.Height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($vs.X, $vs.Y, 0, 0, $bmp.Size)
  $maxW = 3840
  $scale = 1.0
  if ($bmp.Width -gt $maxW) { $scale = [double]$maxW / [double]$bmp.Width }
  $w = [int]($bmp.Width * $scale)
  $h = [int]($bmp.Height * $scale)
  $small = New-Object System.Drawing.Bitmap -ArgumentList $w, $h
  $g2 = [System.Drawing.Graphics]::FromImage($small)
  $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g2.DrawImage($bmp, 0, 0, $w, $h)
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
  $ep = New-Object System.Drawing.Imaging.EncoderParameters -ArgumentList 1
  $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter -ArgumentList ([System.Drawing.Imaging.Encoder]::Quality), ([long]90)
  $small.Save($tmp, $codec, $ep)
  $g.Dispose(); $g2.Dispose(); $bmp.Dispose(); $small.Dispose(); $ep.Dispose()
  Write-Host "[OK] captured ${w}x${h}, size=$((Get-Item $tmp).Length) bytes"
} catch { Write-Host "[FAIL] capture: $($_.Exception.Message)" }

if (Test-Path $tmp) {
  $url = $Server + '/api/agent/screen?id=' + [uri]::EscapeDataString($machineId) + '&w=' + $w + '&h=' + $h
  Write-Host "POST $url"
  try {
    $wc = New-Object System.Net.WebClient
    $wc.Headers.Add('X-Agent-Token', $Token)
    $wc.Headers.Add('Content-Type', 'image/jpeg')
    $resp = $wc.UploadData($url, 'POST', [System.IO.File]::ReadAllBytes($tmp))
    Write-Host "[OK] upload response: $([System.Text.Encoding]::UTF8.GetString($resp))"
  } catch { Write-Host "[FAIL] upload: $($_.Exception.Message)" }
  Remove-Item $tmp -Force -ErrorAction SilentlyContinue
}
