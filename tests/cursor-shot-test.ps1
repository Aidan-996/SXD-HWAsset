# 光标绘制实测：截屏 + 画鼠标指针，验证无异常且指针已绘入
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap ([int]$vs.Width), ([int]$vs.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($vs.X, $vs.Y, 0, 0, $bmp.Size)
try {
    $cur = [System.Windows.Forms.Cursor]::Current
    $cp  = [System.Windows.Forms.Cursor]::Position
    $rect = New-Object System.Drawing.Rectangle -ArgumentList `
        ($cp.X - $cur.HotSpot.X - $vs.X), ($cp.Y - $cur.HotSpot.Y - $vs.Y), `
        $cur.Size.Width, $cur.Size.Height
    $cur.Draw($g, $rect)
    Write-Output ('cursor drawn at ' + $cp.X + ',' + $cp.Y + ' size ' + $cur.Size.Width + 'x' + $cur.Size.Height)
} catch {
    Write-Output ('cursor draw FAILED: ' + $_.Exception.Message)
}
$tmp = Join-Path $env:TEMP 'cursor-test.jpg'
$bmp.Save($tmp, [System.Drawing.Imaging.ImageFormat]::Jpeg)
$g.Dispose(); $bmp.Dispose()
Write-Output ('jpeg bytes=' + (Get-Item $tmp).Length)
Remove-Item $tmp -Force -ErrorAction SilentlyContinue
