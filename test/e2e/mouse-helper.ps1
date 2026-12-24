# Does "snap-helper mouse" go on hearing clicks while the mouse is moved about for a long time? Prints "<heard> of <made> clicks".
# It once went deaf: .NET threw away its window as rubbish. That happens after a certain amount of rubbish, which on a computer with a big
# cache, like the ones these tests run on, is never reached: so the amount is set to 64 KB here.
param([string]$helper)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class M {
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  public static void Click(int x, int y) { SetCursorPos(x, y); Thread.Sleep(80); mouse_event(2, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(60); mouse_event(4, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(200); }
  public static void Move(int n) { for (int i = 0; i < n; i++) { int s = (i / 50) % 2 == 0 ? 3 : -3; mouse_event(1, s, s, 0, UIntPtr.Zero); if (i % 4 == 0) Thread.Sleep(1); } }
}
'@
$h = New-Object System.Diagnostics.Process
$h.StartInfo.FileName = $helper; $h.StartInfo.Arguments = 'mouse'; $h.StartInfo.UseShellExecute = $false
$h.StartInfo.RedirectStandardInput = $true; $h.StartInfo.RedirectStandardOutput = $true
$h.StartInfo.EnvironmentVariables['COMPlus_GCgen0size'] = '10000'
[void]$h.Start(); $read = $h.StandardOutput.ReadToEndAsync(); Start-Sleep 1
$w = [System.Diagnostics.Stopwatch]::StartNew()
foreach ($round in 0..3) { if ($round) { [M]::Move(5000) }; [M]::Click(300, 300); [M]::Click(500, 400) }
Start-Sleep -Milliseconds 500; $h.StandardInput.Close(); [void]$h.WaitForExit(3000)
"$(@($read.Result -split "`n" | Where-Object { $_ -like 'down *' }).Count) of 8 clicks ($([int]$w.Elapsed.TotalSeconds) s)"
