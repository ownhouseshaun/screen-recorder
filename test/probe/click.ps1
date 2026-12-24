$ErrorActionPreference = 'Continue'
$csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$d = "$env:RUNNER_TEMP\probe"; mkdir $d -Force | Out-Null
& $csc /nologo /target:winexe /r:System.Windows.Forms.dll "/out:$d\probe.exe" test/probe/Probe.cs
node -e "require('./scripts/build-helper.cjs')()"
icacls $d /grant 'Users:(OI)(CI)F' /T | Out-Null
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class M { [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int g,bool r);
 public static string Front(){ var s=new StringBuilder(200); GetWindowText(GetForegroundWindow(), s, 200); return s.ToString(); }
 public static void Click(int x,int y){ SetCursorPos(x,y); System.Threading.Thread.Sleep(80); mouse_event(2,0,0,0,UIntPtr.Zero); System.Threading.Thread.Sleep(60); mouse_event(4,0,0,0,UIntPtr.Zero); } }
'@
"runner is: $(whoami) / $((whoami /groups | Select-String 'Mandatory Label') -replace '\s+',' ')"
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'; "chrome there: $(Test-Path $chrome)"
Start-Process "$d\probe.exe" -ArgumentList "$d\high.txt",'75'
runas /trustlevel:0x20000 "$d\probe.exe $d\basic.txt 75" | Out-Null
$h = New-Object System.Diagnostics.Process; $h.StartInfo.FileName = "$pwd\resources\win\snap-helper.exe"; $h.StartInfo.Arguments = 'mouse'; $h.StartInfo.UseShellExecute = $false; $h.StartInfo.RedirectStandardInput = $true; $h.StartInfo.RedirectStandardOutput = $true
[void]$h.Start(); $read = $h.StandardOutput.ReadToEndAsync()
Start-Sleep 3
$n = 0
function Go($what) { foreach ($i in 1..3) { [M]::Click(300 + 40 * $i, 400); Start-Sleep -Milliseconds 900; $script:n++ }; "{0:HH:mm:ss.fff} {1}: 3 clicks, in front: {2}" -f (Get-Date), $what, [M]::Front() }
Go 'desktop'
Start-Process notepad; Start-Sleep 3; [M]::MoveWindow([M]::GetForegroundWindow(), 50, 50, 900, 650, $true) | Out-Null; Go 'notepad (as administrator)'
'<h1>hello click here please, some words to click on</h1><p>words words words words words</p>' * 12 | Set-Content "$d\p.html"
Start-Process $chrome -ArgumentList '--no-first-run','--no-default-browser-check',"--user-data-dir=$d\c1",'--start-maximized',"$d\p.html"; Start-Sleep 8; Go 'chrome'
Start-Sleep 12; Go 'chrome, much later'
Get-Process chrome -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2
runas /trustlevel:0x20000 "`"$chrome`" --no-first-run --no-default-browser-check --user-data-dir=$d\c2 --start-maximized $d\p.html" | Out-Null; Start-Sleep 8; Go 'chrome (ordinary user)'
Start-Sleep 2; $h.StandardInput.Close(); [void]$h.WaitForExit(3000)
Start-Sleep 25
foreach ($f in 'high','basic') { "== $f"; if (Test-Path "$d\$f.txt") { $g = Get-Content "$d\$f.txt"; foreach ($w in 'raw','hook','poll') { "{0}: {1} of {2}" -f $w, @($g | Where-Object { $_ -like "$w *" }).Count, $n } } else { 'did not run' } }
"== the app's helper: $(@($read.Result -split "`n" | Where-Object { $_ -like 'down *' }).Count) of $n"
