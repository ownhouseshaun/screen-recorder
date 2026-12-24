# Moves the real mouse and clicks, one line of input ("x y") at a time, in physical pixels. "x y X Y" = a drag.
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class M {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, System.UIntPtr e);
  public static void B(uint f) { mouse_event(f, 0, 0, 0, System.UIntPtr.Zero); }
}
'@
[void][M]::SetProcessDPIAware()
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $p = $line.Trim().Split(' ')
  if ($p.Length -lt 2) { continue }
  [void][M]::SetCursorPos([int]$p[0], [int]$p[1]); Start-Sleep -Milliseconds 120
  [M]::B(2); Start-Sleep -Milliseconds 50
  if ($p.Length -ge 4) { [void][M]::SetCursorPos([int]$p[2], [int]$p[3]); Start-Sleep -Milliseconds 300 }
  [M]::B(4)
  [Console]::Out.WriteLine('done'); [Console]::Out.Flush()
}
