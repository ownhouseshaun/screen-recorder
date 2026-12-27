# Moves the real mouse and clicks, one line of input ("x y") at a time, in physical pixels. "move 6000" moves it about for 6 seconds.
# A small window of its own in the bottom left corner turns from black to white (and back) at the very moment of each click, so a video of
# the screen shows when that was. It answers with "done <pressed> <shown>", in ms since 1970.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class M {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern void DisableProcessWindowsGhosting();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, System.UIntPtr e);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint f, System.UIntPtr e);
  [DllImport("user32.dll")] static extern System.IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(System.IntPtr h, System.Text.StringBuilder s, int most);
  public static string Front() { var s = new System.Text.StringBuilder(200); GetWindowText(GetForegroundWindow(), s, 200); return s.ToString(); }
  public static void Press(int[] vks) {
    foreach (int k in vks) { keybd_event((byte)k, 0, 0, System.UIntPtr.Zero); System.Threading.Thread.Sleep(30); }
    for (int i = vks.Length - 1; i >= 0; i--) { keybd_event((byte)vks[i], 0, 2, System.UIntPtr.Zero); System.Threading.Thread.Sleep(30); }
  }
  [DllImport("gdi32.dll")] public static extern bool GdiFlush();
  [DllImport("dwmapi.dll")] public static extern int DwmFlush();
  [DllImport("kernel32.dll")] static extern void GetSystemTimePreciseAsFileTime(out long t);
  // one at a time, a thousand a second, like a good mouse: a program that hears them has to wake up for each
  public static void Move(int n) {
    var w = System.Diagnostics.Stopwatch.StartNew();
    for (int i = 0; i < n; i++) {
      uint s = (i / 25) % 2 == 0 ? 3u : unchecked((uint)-3);
      mouse_event(1, s, s, 0, System.UIntPtr.Zero);
      while (w.ElapsedMilliseconds <= i) System.Threading.Thread.SpinWait(50);
    }
  }
  public static void B(uint f) { mouse_event(f, 0, 0, 0, System.UIntPtr.Zero); }
  public static long Now() { long t; GetSystemTimePreciseAsFileTime(out t); return t / 10000 - 11644473600000L; }
}
'@
[void][M]::SetProcessDPIAware()
[M]::DisableProcessWindowsGhosting()
$s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$f = New-Object System.Windows.Forms.Form
$f.FormBorderStyle = 'None'; $f.ShowInTaskbar = $false; $f.TopMost = $true; $f.StartPosition = 'Manual'; $f.BackColor = 'Black'
$f.Bounds = New-Object System.Drawing.Rectangle ([int]($s.Width * 0.03)), ([int]($s.Height * 0.87)), ([int]($s.Width * 0.09)), ([int]($s.Height * 0.1))
$f.Show(); $f.Refresh(); [System.Windows.Forms.Application]::DoEvents()
$white = $false
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $p = $line.Trim().Split(' ')
  if ($p.Length -lt 2) { continue }
  # "press 17 67": all but the last are held while the last is pressed (Ctrl + C)
  # (only into the test's own windows "light" and "clicks": anywhere else a Ctrl + C can end the tests themselves)
  if ($p[0] -eq 'press' -and [M]::Front() -notin 'light', 'clicks') { [Console]::Out.WriteLine('refused, in front is: ' + [M]::Front()); [Console]::Out.Flush(); continue }
  if ($p[0] -eq 'press') { [M]::Press([int[]]$p[1..($p.Length - 1)]); [Console]::Out.WriteLine('pressed'); [Console]::Out.Flush(); continue }
  if ($p[0] -eq 'move') { [M]::Move([int]$p[1]); [Console]::Out.WriteLine('moved'); [Console]::Out.Flush(); continue }
  [System.Windows.Forms.Application]::DoEvents()
  $f.TopMost = $false; $f.TopMost = $true
  [void][M]::SetCursorPos([int]$p[0], [int]$p[1]); Start-Sleep -Milliseconds 120
  $white = -not $white
  $down = [M]::Now()
  [M]::B(2)
  if ($white) { $f.BackColor = 'White' } else { $f.BackColor = 'Black' }
  $f.Refresh(); [void][M]::GdiFlush(); [void][M]::DwmFlush()
  $shown = [M]::Now()
  Start-Sleep -Milliseconds 50
  [M]::B(4)
  [Console]::Out.WriteLine("done $down $shown"); [Console]::Out.Flush()
}
