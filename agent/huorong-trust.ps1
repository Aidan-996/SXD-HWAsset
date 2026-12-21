# Adds HWAsset agent folders/files to Huorong TrustRegion_60 (best effort, no GUI needed).
# Used by install.bat (auto) right after files are copied. Safe to run repeatedly.
param(
    [string]$Dest = 'C:\ProgramData\HwAsset',
    [string]$Source = ''
)
$ErrorActionPreference = 'SilentlyContinue'
$db = Join-Path $env:ProgramData 'Huorong\Sysdiag\wlfile.db'
if (-not (Test-Path -LiteralPath $db)) { Write-Output 'no-huorong'; exit 0 }
$sqlite = 'C:\Program Files\Huorong\Sysdiag\bin\sqlite.dll'
if (-not (Test-Path -LiteralPath $sqlite)) { Write-Output 'no-sqlite-dll'; exit 0 }

$code = @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class HwHrTrust {
    [DllImport(@"C:\Program Files\Huorong\Sysdiag\bin\sqlite.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern int sqlite3_open_v2(byte[] filename, out IntPtr db, int flags, IntPtr zVfs);
    [DllImport(@"C:\Program Files\Huorong\Sysdiag\bin\sqlite.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern int sqlite3_busy_timeout(IntPtr db, int ms);
    [DllImport(@"C:\Program Files\Huorong\Sysdiag\bin\sqlite.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern int sqlite3_exec(IntPtr db, byte[] sql, IntPtr cb, IntPtr arg, out IntPtr err);
    [DllImport(@"C:\Program Files\Huorong\Sysdiag\bin\sqlite.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern void sqlite3_free(IntPtr p);
    [DllImport(@"C:\Program Files\Huorong\Sysdiag\bin\sqlite.dll", CallingConvention = CallingConvention.Cdecl)]
    static extern int sqlite3_close(IntPtr db);

    public static string Exec(string dbPath, string sql) {
        IntPtr db;
        if (sqlite3_open_v2(Encoding.UTF8.GetBytes(dbPath + "\0"), out db, 2, IntPtr.Zero) != 0) return "open-fail";
        try {
            sqlite3_busy_timeout(db, 5000);
            IntPtr err;
            int rc = sqlite3_exec(db, Encoding.UTF8.GetBytes(sql), IntPtr.Zero, IntPtr.Zero, out err);
            if (rc != 0) {
                string m = err != IntPtr.Zero ? Marshal.PtrToStringAnsi(err) : ("rc" + rc);
                if (err != IntPtr.Zero) sqlite3_free(err);
                return "exec-fail:" + m;
            }
            return "ok";
        } finally { sqlite3_close(db); }
    }
}
'@
try { Add-Type -TypeDefinition $code -ErrorAction Stop } catch { Write-Output ('addtype-fail:' + $_.Exception.Message); exit 0 }

$dirs = @()
$files = @()
foreach ($d in @($Dest, $Source)) {
    if ($d -and (Test-Path -LiteralPath $d)) {
        $full = (Get-Item -LiteralPath $d).FullName.TrimEnd('\')
        $dirs += $full
        Get-ChildItem -LiteralPath $full -File -ErrorAction SilentlyContinue | ForEach-Object { $files += $_.FullName }
    }
}
$sql = ''
foreach ($p in $dirs) { $sql += "INSERT OR IGNORE INTO TrustRegion_60(fn,hash,type,memo) VALUES('" + $p.Replace("'", "''") + "','',1,'');" + "`n" }
foreach ($p in $files) { $sql += "INSERT OR IGNORE INTO TrustRegion_60(fn,hash,type,memo) VALUES('" + $p.Replace("'", "''") + "','',0,'');" + "`n" }
if (-not $sql) { Write-Output 'nothing-to-add'; exit 0 }

$res = [HwHrTrust]::Exec($db, $sql)
for ($i = 0; $i -lt 4 -and $res -notmatch '^ok$'; $i++) {
    Start-Sleep -Milliseconds 900
    $res = [HwHrTrust]::Exec($db, $sql)
}
Write-Output ('trust:' + $res + ' dirs=' + $dirs.Count + ' files=' + $files.Count)

# Best effort: add HIPS auto-allow rules for hidden-powershell events (if hips.db exists).
$hips = Join-Path $env:ProgramData 'Huorong\Sysdiag\hips.db'
if ($res -eq 'ok' -and (Test-Path -LiteralPath $hips)) {
    $p1 = Join-Path $Dest 'HwAssetAgent.ps1'
    $p2 = Join-Path $Dest 'guard.cmd'
    $sql2 = ''
    foreach ($pn in @($p1, $p2)) {
        $e = $pn.Replace("'", "''")
        foreach ($rn in @('rp_name_execcreate_powershell_hidden','rp_name_execcreate_powershell_suspicious')) {
            $sql2 += "INSERT INTO HipsSysAuto_60(procname,clsname,recname,power,tm) SELECT '$e','risk_prot_v6','$rn',1,0 WHERE NOT EXISTS (SELECT 1 FROM HipsSysAuto_60 WHERE procname='$e' AND clsname='risk_prot_v6' AND recname='$rn');`n"
        }
    }
    if ($sql2) {
        $r2 = [HwHrTrust]::Exec($hips, $sql2)
        for ($i = 0; $i -lt 3 -and $r2 -notmatch '^ok$'; $i++) { Start-Sleep -Milliseconds 900; $r2 = [HwHrTrust]::Exec($hips, $sql2) }
        Write-Output ('hips:' + $r2)
    }
}
exit 0
