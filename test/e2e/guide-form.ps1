# A small program to click on: a button, a box with something in it, a password box, a tick box and a list. Says where they are (physical pixels),
# and turns green a moment after its button is pressed. It stays until the input is closed.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][D]::SetProcessDPIAware()
$first = New-Object System.Windows.Forms.Form; $first.Show(); $first.Close() # (the first window of a hidden program is hidden)
$f = New-Object System.Windows.Forms.Form
$f.Text = 'Snap test, guide'; $f.TopMost = $true; $f.StartPosition = 'Manual'; $f.Bounds = New-Object System.Drawing.Rectangle 150, 90, 640, 460; $f.BackColor = 'White'
function Add($type, $text, $x, $y, $w, $h) { $c = New-Object "System.Windows.Forms.$type"; $c.Text = $text; $c.SetBounds($x, $y, $w, $h); $f.Controls.Add($c); $c }
$save = Add Button 'Save report' 40 40 160 44
[void](Add Label 'Customer' 40 120 160 22)
$box = Add TextBox 'TOPSECRETVALUE' 40 146 240 26
[void](Add Label 'Pass' 40 200 160 22)
$pass = Add TextBox 'HUNTER2SECRET' 40 226 240 26; $pass.UseSystemPasswordChar = $true
$tick = Add CheckBox 'Send a copy' 340 40 200 30
$save.Add_Click({ $script:timer = New-Object System.Windows.Forms.Timer; $script:timer.Interval = 150; $script:timer.Add_Tick({ $f.BackColor = 'Lime'; $script:timer.Stop() }); $script:timer.Start() })
$f.Show(); $f.Activate(); [System.Windows.Forms.Application]::DoEvents()
$at = foreach ($c in $save, $box, $pass, $tick) { $p = $c.PointToScreen((New-Object System.Drawing.Point 24, ([int]($c.Height / 2)))); "$($p.X),$($p.Y)" }
[Console]::Out.WriteLine('at ' + ($at -join ' ')); [Console]::Out.Flush()
$end = [Console]::OpenStandardInput().ReadAsync((New-Object byte[] 8), 0, 8)
while (-not $end.IsCompleted) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 10 }
