$root = Split-Path -Parent $MyInvocation.MyCommand.Definition
. (Join-Path $root 'compat.ps1')
$wh = New-Object -ComObject WinHttp.WinHttpRequest.5.1
'创建 = ' + ($wh -ne $null)
try { [void]$wh.SetProxy(0, '', ''); 'SetProxy(0,..) OK' } catch { 'SetProxy(0,..) 失败: ' + $_.Exception.Message; try { [void]$wh.SetProxy(0); 'SetProxy(0) OK' } catch { 'SetProxy(0) 失败: ' + $_.Exception.Message } }
$wh.Open('GET', 'http://192.168.188.112:8899/api/ping', $false)
$wh.Send()
$wh.WaitForResponse(5)
'ping status = ' + $wh.Status
$pt = $wh.ResponseText
'ping len = ' + $pt.Length
'ping head = ' + $pt.Substring(0, [Math]::Min(120, $pt.Length))
$wh2 = New-Object -ComObject WinHttp.WinHttpRequest.5.1
try { [void]$wh2.SetProxy(0, '', '') } catch { }
$wh2.Open('GET', 'http://192.168.188.112:8899/api/agent/departments', $false)
$wh2.SetRequestHeader('X-Agent-Token', 'da0e23b54e45662eae9e2d41a73c57c6')
$wh2.Send()
$wh2.WaitForResponse(5)
'dept status = ' + $wh2.Status
$dt = $wh2.ResponseText
'dept len = ' + $dt.Length
'dept head = ' + $dt.Substring(0, [Math]::Min(200, $dt.Length))
