# Click and Z = zoom in there: does the helper notice it, with the place of the click, and is no "z" typed? And is a Z an ordinary letter at any other
# time? Types with a real mouse and keyboard into a window of its own (never into any other), and prints what the helper said and what was typed.
param([string]$helper)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class K {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static IntPtr Mine;
  public static void Click(int x, int y) { SetCursorPos(x, y); Thread.Sleep(60); mouse_event(2, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(40); mouse_event(4, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(120); }
  static void Sure() { if (GetForegroundWindow() != Mine) throw new Exception("another window is in front: no keys are pressed"); }
  public static void Key(int vk, bool up) { keybd_event((byte)vk, 0, (uint)(up ? 2 : 0), UIntPtr.Zero); Thread.Sleep(30); }
  public static void Press(params int[] vks) { Sure(); foreach (int k in vks) Key(k, false); for (int i = vks.Length - 1; i >= 0; i--) Key(vks[i], true); Thread.Sleep(60); }
  // held down, as the keyboard does it: the key goes down again and again
  public static void Hold(int vk, int times) { Sure(); for (int i = 0; i < times; i++) Key(vk, false); Key(vk, true); Thread.Sleep(60); }
}
'@
[void][K]::SetProcessDPIAware()
$first = New-Object System.Windows.Forms.Form; $first.Show(); $first.Close() # (the first window of a program that is started hidden is hidden, and can't be clicked)
$f = New-Object System.Windows.Forms.Form
$f.Text = 'Snap test, zoom'; $f.TopMost = $true; $f.StartPosition = 'Manual'; $f.Bounds = New-Object System.Drawing.Rectangle 200, 200, 500, 360
$t = New-Object System.Windows.Forms.TextBox; $t.Multiline = $true; $t.Dock = 'Fill'; $f.Controls.Add($t)
$f.Show(); [K]::Mine = $f.Handle
function Now { for ($i = 0; $i -lt 6; $i++) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 25 } }
for ($i = 0; $i -lt 20 -and [K]::GetForegroundWindow() -ne $f.Handle; $i++) { [K]::Click(500, 450); Now }
$h = New-Object System.Diagnostics.Process
$h.StartInfo.FileName = $helper; $h.StartInfo.Arguments = 'mouse zoom'; $h.StartInfo.UseShellExecute = $false
$h.StartInfo.RedirectStandardInput = $true; $h.StartInfo.RedirectStandardOutput = $true
[void]$h.Start(); $read = $h.StandardOutput.ReadToEndAsync(); Start-Sleep 1
$Z = 0x5A; $A = 0x41
function Step([string]$name, [scriptblock]$what) { $t.Clear(); & $what; Now; "$name`: [$($t.Text)]" }
Step 'click, Z' { [K]::Click(500, 450); Now; [K]::Press($Z) }
Step 'click, Z, and then zz' { [K]::Click(501, 450); Now; [K]::Press($Z); Now; [K]::Press($Z); [K]::Press($Z) }
Step 'click, az' { [K]::Click(502, 450); Now; [K]::Press($A); [K]::Press($Z) }
Step 'click, a while, z' { [K]::Click(503, 450); Now; Start-Sleep -Milliseconds 2300; [K]::Press($Z) }
Step 'click, Z held down' { [K]::Click(504, 450); Now; [K]::Hold($Z, 25) }
Step 'click, capital Z' { [K]::Click(505, 450); Now; [K]::Press(0x10, $Z) }
Step 'click, paused, z' { [K]::Click(509, 450); Now; $h.StandardInput.Write('0'); $h.StandardInput.Flush(); Start-Sleep -Milliseconds 300; [K]::Press($Z) }
Step 'paused: click, z' { [K]::Click(506, 450); Now; [K]::Press($Z) }
$h.StandardInput.Write('1'); $h.StandardInput.Flush(); Start-Sleep -Milliseconds 300
Step 'going on: click, Z' { [K]::Click(507, 450); Now; [K]::Press($Z) }
$h.StandardInput.Close(); [void]$h.WaitForExit(3000)
Step 'helper gone: click, z' { [K]::Click(508, 450); Now; [K]::Press($Z) }
$h.StartInfo.Arguments = "mouse zoom $($f.Handle.ToInt64())"; [void]$h.Start(); $own = $h.StandardOutput.ReadToEndAsync(); Start-Sleep 1
Step 'on the bar: click, z' { [K]::Click(500, 450); Now; [K]::Press($Z) }
$h.StandardInput.Close(); [void]$h.WaitForExit(3000)
"zoomed on the bar: " + @($own.Result -split "`n" | Where-Object { $_ -like 'zoom *' }).Count
"zoomed at: " + ((@($read.Result -split "`n" | Where-Object { $_ -like 'zoom *' }) | ForEach-Object { ($_.Trim() -split ' ')[2..3] -join ',' }) -join ' ')
"anything else said: " + ((@($read.Result -split "`n" | Where-Object { $_.Trim() -and $_ -notmatch '^(zoom|down|up|ready)' }) | ForEach-Object { $_.Trim() }) -join ' | ')
$f.Close()
