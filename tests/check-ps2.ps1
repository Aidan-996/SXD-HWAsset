param([string]$File)
$errs = $null
$null = [System.Management.Automation.PSParser]::Tokenize([System.IO.File]::ReadAllText($File, [System.Text.Encoding]::UTF8), [ref]$errs)
if ($errs.Count -gt 0) {
    $errs | Select-Object -First 8 | ForEach-Object { 'ERR L' + $_.Token.StartLine + ': ' + $_.Message }
    exit 1
}
'PS2-SYNTAX-OK  PSVersion=' + $PSVersionTable.PSVersion
