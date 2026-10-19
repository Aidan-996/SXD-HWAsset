$root = Split-Path -Parent $MyInvocation.MyCommand.Definition
. (Join-Path $root 'compat.ps1')
$raw = Invoke-HwaHttp -Uri ('http://192.168.188.112:8899/api/agent/departments') -Method GET -Headers @{ 'X-Agent-Token' = 'da0e23b54e45662eae9e2d41a73c57c6' } -TimeoutSec 5
'r aw len = ' + $raw.Length
$r = ConvertFrom-HwaJson $raw
'status = ' + $r.status
'depts = ' + (@($r.departments) -join ',')
'locs = ' + (@($r.locations) -join ',')
# 模拟登记界面把部门列表装进下拉
$cb = New-Object System.Collections.ArrayList
foreach ($d in @($r.departments)) { [void]$cb.Add([string]$d) }
'下拉项数 = ' + $cb.Count
