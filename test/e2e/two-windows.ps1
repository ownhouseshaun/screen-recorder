# Two windows of another program: "Snap test, behind" (red) partly under "Snap test, in front" (green). They stay until the input is closed.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][D]::SetProcessDPIAware()
function Win($title, $color, $x, $y, $w, $h) {
  $f = New-Object System.Windows.Forms.Form
  $f.Text = $title; $f.BackColor = $color; $f.StartPosition = 'Manual'; $f.Bounds = New-Object System.Drawing.Rectangle $x, $y, $w, $h
  $f.Show(); $f
}
# (this program was started hidden, and Windows then hides the first window it shows, whatever it asks for: so the first one is not one that counts)
(Win 'Snap test, first' 'Gray' 0 0 100 100).Close()
$back = Win 'Snap test, behind' 'Red' 60 60 640 460
$front = Win 'Snap test, in front' 'Lime' 380 260 560 420
# above everything else that is open (a console, on the test computers), but not kept there: the app has to bring one to the front itself
foreach ($w in $back, $front) { $w.TopMost = $true; $w.TopMost = $false }
[System.Windows.Forms.Application]::DoEvents()
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
# (not [Console]::In.ReadLineAsync(): that waits there and then, and the windows would hang)
$end = [Console]::OpenStandardInput().ReadAsync((New-Object byte[] 8), 0, 8)
while (-not $end.IsCompleted) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 15 }
