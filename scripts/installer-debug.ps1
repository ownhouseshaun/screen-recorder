# Runs an installer under the Windows debugger with page heap on, and prints where the first memory complaint comes from.
param([string]$Setup)
$cdb = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\Debuggers\x86\cdb.exe', 'C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\cdb.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
Write-Host "DEBUG cdb: $cdb"
$exe = Join-Path (Split-Path $Setup) 'check-debug.exe'
Copy-Item $Setup $exe -Force
$ifeo = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options\check-debug.exe'
New-Item $ifeo -Force | Out-Null
New-ItemProperty $ifeo -Name GlobalFlag -Value 0x02000000 -PropertyType DWord | Out-Null
New-ItemProperty $ifeo -Name PageHeapFlags -Value 3 -PropertyType DWord | Out-Null
if ($cdb) {
  # first complaint: which one, the call stack, the modules
  & $cdb -g -G -c '.echo DEBUG-STOP;.lastevent;kb 40;lm;.exr -1;q' $exe /S /currentuser '/D=C:\SnapDebug' 2>&1 | Select-Object -Last 160 | ForEach-Object { Write-Host "DEBUG $_" }
} else {
  $p = Start-Process $exe -ArgumentList '/S', '/currentuser', '/D=C:\SnapDebug' -PassThru -Wait
  Write-Host ('DEBUG exit 0x{0:X8}' -f $p.ExitCode)
}
Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'Application Error', 'Windows Error Reporting', 'Application Verifier' } -MaxEvents 12 -ErrorAction SilentlyContinue |
  ForEach-Object { Write-Host "EVENT $($_.ProviderName): $(($_.Message -replace '\s+', ' ').Substring(0, [Math]::Min(600, ($_.Message -replace '\s+', ' ').Length)))" }
