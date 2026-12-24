# What does the helper pass on of a real keyboard? Types a password, capitals, AltGr characters and Alt codes between a few shortcuts, and prints
# what came out: with "mouse keys" only the shortcuts may, and with "mouse" nothing at all.
param([string]$helper)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class K {
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  static void Key(int vk, bool up) { keybd_event((byte)vk, 0, (uint)((up ? 2 : 0) | (vk == 0xA5 ? 1 : 0)), UIntPtr.Zero); Thread.Sleep(25); }
  // all but the last are held while the last is pressed
  public static void Press(params int[] vks) { foreach (int k in vks) Key(k, false); for (int i = vks.Length - 1; i >= 0; i--) Key(vks[i], true); }
}
'@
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
  Start-Sleep -Milliseconds 400; $h.StandardInput.Close(); [void]$h.WaitForExit(3000)
  "$how`: " + ((@($read.Result -split "`n" | Where-Object { $_ -like 'key *' }) | ForEach-Object { ($_.Trim() -split ' ')[2..3] -join '/' }) -join ' ')
}
