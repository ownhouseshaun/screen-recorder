# What does the helper pass on of a real keyboard? Types a password, capitals, AltGr characters and Alt codes between a few shortcuts, and prints
# what came out: with "mouse keys" only the shortcuts may, and with "mouse" nothing at all.
# The keys go to a window of its own, which it first clicks, and never to any other: on the test computers the window in front can be the console
# of the program that runs the tests, and a Ctrl + C there ends everything without a word.
param([string]$helper)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class K {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder t, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  public static IntPtr Mine;
  public static void Click(int x, int y) { SetCursorPos(x, y); Thread.Sleep(60); mouse_event(2, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(40); mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  static void Key(int vk, bool up) { keybd_event((byte)vk, 0, (uint)((up ? 2 : 0) | (vk == 0xA5 ? 1 : 0)), UIntPtr.Zero); Thread.Sleep(25); }
  // all but the last are held while the last is pressed
  public static void Press(params int[] vks) { if (GetForegroundWindow() != Mine) { var t = new System.Text.StringBuilder(200); GetWindowText(GetForegroundWindow(), t, 200); throw new Exception("another window is in front: no keys are pressed (" + t + "; mine can be seen: " + IsWindowVisible(Mine) + ")"); } foreach (int k in vks) Key(k, false); for (int i = vks.Length - 1; i >= 0; i--) Key(vks[i], true); }
}
'@
$first = New-Object System.Windows.Forms.Form; $first.Show(); $first.Close() # (the first window of a program that is started hidden is hidden, and can't be clicked)
$f = New-Object System.Windows.Forms.Form
$f.Text = 'Snap test, keys'; $f.TopMost = $true; $f.StartPosition = 'Manual'; $f.Bounds = New-Object System.Drawing.Rectangle 200, 200, 400, 300
$f.Show(); [K]::Mine = $f.Handle
for ($i = 0; $i -lt 20 -and [K]::GetForegroundWindow() -ne $f.Handle; $i++) { [K]::Click(400, 380); [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 150 }
foreach ($how in 'mouse keys', 'mouse') {
  $h = New-Object System.Diagnostics.Process
  $h.StartInfo.FileName = $helper; $h.StartInfo.Arguments = $how; $h.StartInfo.UseShellExecute = $false
  $h.StartInfo.RedirectStandardInput = $true; $h.StartInfo.RedirectStandardOutput = $true
  [void]$h.Start(); $read = $h.StandardOutput.ReadToEndAsync(); Start-Sleep 1
  foreach ($c in 'HUNTER2SECRET'.ToCharArray()) { [K]::Press([int]$c) }
  [K]::Press(0x11, 0x43)                       # Ctrl + C
  foreach ($c in 'ABC'.ToCharArray()) { [K]::Press(0x10, [int]$c) }
  [K]::Press(0x11, 0x10, 0x59)                 # Ctrl + Shift + Y
  [K]::Press(0xA5, 0x45)                       # AltGr + E
  [K]::Press(0x12, 0x60, 0x66, 0x65)           # Alt + a code on the number pad
  [K]::Press(0x7C)                             # F13
  [K]::Press(0x0D); [K]::Press(0x09); [K]::Press(0x08)
  [K]::Press(0x12, 0x7D)                       # Alt + F14
  foreach ($c in 'AFTER'.ToCharArray()) { [K]::Press([int]$c) }
  [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 400; $h.StandardInput.Close(); [void]$h.WaitForExit(3000)
  "$how`: " + ((@($read.Result -split "`n" | Where-Object { $_ -like 'key *' }) | ForEach-Object { ($_.Trim() -split ' ')[2..3] -join '/' }) -join ' ')
}
