# What a person has on the screen: every window that is shown, once a second for `seconds`, and at the end a small picture of the screen (as text, so that it is in the log).
param([int]$seconds = 1, [string]$program = 'Screen Snap', [switch]$picture)
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class W {
  delegate bool F(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] struct R { public int L, T, Rr, B; }
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
  public static void Aware() { SetProcessDPIAware(); }
  public static string All(string program) {
    var o = new StringBuilder();
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid); string n; try { n = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { return true; }
      if (program != "" && n != program) return true;
      var t = new StringBuilder(200); GetWindowText(h, t, 200); var c = new StringBuilder(200); GetClassName(h, c, 200);
      int k = 0; DwmGetWindowAttribute(h, 14, out k, 4); R r; GetWindowRect(h, out r);
      o.Append("{" + n + "|" + c + "|" + t + "|" + (r.Rr - r.L) + "x" + (r.B - r.T) + "|" + (k == 0 ? "seen" : "hidden by Windows") + "} ");
      return true; }, IntPtr.Zero);
    return o.ToString();
  }
}
'@
[W]::Aware()
$t0 = Get-Date
for ($i = 0; $i -lt $seconds; $i++) { "{0:0.0}s {1}" -f ((Get-Date) - $t0).TotalSeconds, [W]::All($program); if ($i -lt $seconds - 1) { Start-Sleep -Milliseconds 900 } }
if ($picture) {
  "everything: $([W]::All(''))"
  Add-Type -AssemblyName System.Drawing, System.Windows.Forms
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $full = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($full); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $small = New-Object System.Drawing.Bitmap $full, 640, ([int](640 * $b.Height / $b.Width))
  $m = New-Object IO.MemoryStream; $small.Save($m, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  "PICTURE $([Convert]::ToBase64String($m.ToArray()))"
}
