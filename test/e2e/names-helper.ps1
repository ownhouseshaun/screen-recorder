# Does the helper say what was clicked, also when the click comes right after it was started, and when the computer is busy? Clicks with a real mouse
# on a small program of its own (guide-form.ps1), and prints for every program that is given: how often the name came, and how long it took (ms).
param([string]$helpers, [int]$times = 2, [int[]]$waits = @(500, 900, 1500))
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System -TypeDefinition @'
using System; using System.Diagnostics; using System.Runtime.InteropServices; using System.Threading; using System.Collections.Generic;
public static class N {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  static volatile bool busy;
  // the last thing that was said about a click, to see what is wrong when it isn't what was expected
  public static string Last = "";
  public static void Busy(bool on) {
    busy = on;
    if (on) for (int i = 0; i < Environment.ProcessorCount * 2; i++) { Thread t = new Thread(() => { while (busy) { } }); t.IsBackground = true; t.Start(); }
  }
  // starts the helper, waits, clicks, and returns after how many ms its name came (-1: never)
  public static long Try(string helper, int wait, int x, int y, string expect) {
    ProcessStartInfo i = new ProcessStartInfo(helper, "mouse names"); i.UseShellExecute = false; i.RedirectStandardInput = true; i.RedirectStandardOutput = true;
    Last = ""; long came = -1; Stopwatch w = new Stopwatch(); ManualResetEvent got = new ManualResetEvent(false), hears = new ManualResetEvent(false);
    SetCursorPos(x - 60, y + 90);
    using (Process p = Process.Start(i)) {
      p.OutputDataReceived += (s, e) => { if (e.Data == null) return; hears.Set(); Last += " / " + e.Data; if (e.Data.StartsWith("what ") && e.Data.EndsWith(expect)) { came = w.ElapsedMilliseconds; got.Set(); } };
      p.BeginOutputReadLine();
      Thread.Sleep(wait);
      SetCursorPos(x, y); Thread.Sleep(20); w.Start();
      mouse_event(2, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(30); mouse_event(4, 0, 0, 0, UIntPtr.Zero);
      bool ok = got.WaitOne(3500);
      if (!ok && !hears.WaitOne(0)) came = -2; // (it wasn't listening yet, and did not hear the click at all)
      p.StandardInput.Close(); if (!p.WaitForExit(3000)) p.Kill();
    }
    return came;
  }
}
'@
[void][N]::SetProcessDPIAware()
$f = New-Object System.Diagnostics.Process
$f.StartInfo.FileName = 'powershell.exe'; $f.StartInfo.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + (Join-Path $PSScriptRoot 'guide-form.ps1') + '"'
$f.StartInfo.UseShellExecute = $false; $f.StartInfo.RedirectStandardInput = $true; $f.StartInfo.RedirectStandardOutput = $true; $f.StartInfo.CreateNoWindow = $true
[void]$f.Start(); $at = $f.StandardOutput.ReadLine().Trim().Split(' ')[2].Split(',')
try {
  foreach ($busy in $false, $true) {
    [N]::Busy($busy)
    foreach ($h in $helpers.Split(';')) {
      $all = foreach ($wait in $waits) { for ($i = 0; $i -lt $times; $i++) { "$wait>" + [N]::Try($h, $wait, [int]$at[0], [int]$at[1], 'edit Customer') } }
      $heard = @($all | Where-Object { $_ -notmatch '>-2$' }); $named = @($heard | Where-Object { $_ -notmatch '>-1$' })
      "$([IO.Path]::GetFileName($h))$(if ($busy) { ', busy computer' }): $($named.Count) of $($heard.Count) named | $($all -join ' ') | last: $([N]::Last)"
    }
  }
} finally { [N]::Busy($false); $f.StandardInput.WriteLine(); $f.StandardInput.Close(); if (-not $f.WaitForExit(3000)) { $f.Kill() } }
