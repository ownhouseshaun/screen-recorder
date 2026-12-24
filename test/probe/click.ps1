# The helper as it is now and with its fix, at the same time, with a mouse that is really moved about between the clicks.
$ErrorActionPreference = 'Stop'
# (rubbish is collected as soon as there is 256 KB of it, as on a computer with a small cache; the test computers' is so big that it never happens)
"cache: $((Get-CimInstance Win32_Processor | Select-Object -First 1).L3CacheSize) KB"
$csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$d = "$env:RUNNER_TEMP\probe"; New-Item -ItemType Directory $d -Force | Out-Null
Copy-Item "$pwd\test\probe\OldHelper.cs.txt" "$d\Old.cs"; Copy-Item "$pwd\native\win\SnapHelper.cs" "$d\New.cs"
foreach ($n in 'Old','New') { & $csc /nologo /target:winexe /optimize+ /codepage:65001 "/win32manifest:$pwd\native\win\snap-helper.manifest" /r:System.Windows.Forms.dll /r:System.Drawing.dll "/out:$d\$n.exe" "$d\$n.cs"; "$n built: $(Test-Path "$d\$n.exe")" }
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class M { [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] static extern void mouse_event(uint f,int x,int y,uint d,UIntPtr e);
 public static void Click(int x,int y){ SetCursorPos(x,y); Thread.Sleep(80); mouse_event(2,0,0,0,UIntPtr.Zero); Thread.Sleep(60); mouse_event(4,0,0,0,UIntPtr.Zero); Thread.Sleep(200); }
 public static void Move(int n){ for (int i = 0; i < n; i++) { int s = (i / 50) % 2 == 0 ? 3 : -3; mouse_event(1, s, s, 0, UIntPtr.Zero); if (i % 4 == 0) Thread.Sleep(1); } } }
'@
$ps = foreach ($n in 'Old','New') { $h = New-Object System.Diagnostics.Process; $h.StartInfo.FileName = "$d\$n.exe"; $h.StartInfo.Arguments = 'mouse'; $h.StartInfo.UseShellExecute = $false; $h.StartInfo.RedirectStandardInput = $true; $h.StartInfo.RedirectStandardOutput = $true; $h.StartInfo.EnvironmentVariables['COMPlus_GCgen0size'] = '40000'; [void]$h.Start(); @{ name = $n; p = $h; read = $h.StandardOutput.ReadToEndAsync() } }
Start-Sleep 2
$marks = @()
foreach ($round in 0..12) {
  if ($round) { [M]::Move(5000) }
  $marks += [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  [M]::Click(300, 300); [M]::Click(500, 400)
}
Start-Sleep 1
$alive = $ps | ForEach-Object { "$($_.name) still running: $(-not $_.p.HasExited)" }; $alive
foreach ($h in $ps) { $h.p.StandardInput.Close(); [void]$h.p.WaitForExit(3000)
  $at = @($h.read.Result -split "`n" | Where-Object { $_ -like 'down *' } | ForEach-Object { [long]($_ -split ' ')[1] })
  $per = foreach ($i in 0..12) { $to = if ($i -lt 12) { $marks[$i + 1] } else { [long]::MaxValue }; @($at | Where-Object { $_ -ge $marks[$i] -and $_ -lt $to }).Count }
  "== $($h.name): $($at.Count) of 26 clicks; after 0, 5000, 10000... moves: $($per -join ' ')" }
