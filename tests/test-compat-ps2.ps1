$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Definition
. (Join-Path $root 'compat.ps1')
'compat loaded, funcs:'
(Get-Command -Name Invoke-HwaHttp, Read-HwaFileText, ConvertFrom-HwaJson, ConvertTo-HwaJson, Is-Blank, Now-UnixMs -ErrorAction SilentlyContinue).Count

$f = Join-Path $root 'agent.json'
'text = ' + ([bool](Read-HwaFileText $f))

$c = ConvertFrom-HwaJson (Read-HwaFileText $f)
'server = ' + $c.server
'token_len = ' + ([string]$c.token).Length
'owner = ' + $c.owner

$j = ConvertTo-HwaJson @{ a = '中文test'; b = @(1, 2.5, $true); c = @{ d = $null; e = 1234567890123; f = 3.14 } }
'json = ' + $j
$back = ConvertFrom-HwaJson $j
'roundtrip a=' + $back.a + ' b1=' + $back.b[1] + ' c.e=' + $back.c.e + ' c.f=' + $back.c.f
'IsBlank2 = ' + (Is-Blank '  ') + ' null=' + (Is-Blank $null)
'UnixMs = ' + (Now-UnixMs)
'ping = ' + [bool](Invoke-HwaHttp -Uri 'http://192.168.188.112:8899/api/ping' -Method GET -TimeoutSec 5)
