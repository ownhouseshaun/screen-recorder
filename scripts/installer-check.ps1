# Installs an installer over and over as on a computer that never had the app, and counts crashes. "Guarded" rounds put a guard page after every
# piece of memory ("page heap"), which turns reading past the end into a certain crash. (electron-builder 25's own StdUtils.dll always fails that
# mode with 0xC0000421 while the installer closes, after everything is installed, so it is only for looking into a problem.)
param([string]$Setup, [string]$Name, [int]$Plain = 10, [int]$Guarded = 0, [switch]$Over)
$dir = 'C:\SnapInstallCheck'
$exe = Join-Path (Split-Path $Setup) "check-$Name.exe"
Copy-Item $Setup $exe -Force
$ifeo = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options\check-$Name.exe"
function Forget {
  Get-ChildItem HKCU:\Software, HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall -ErrorAction SilentlyContinue |
    Where-Object { $p = Get-ItemProperty $_.PSPath; "$($p.InstallLocation) $($p.UninstallString)" -like "*SnapInstallCheck*" } | Remove-Item -Recurse -Force
  if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
}
$bad = @{ plain = 0; guarded = 0 }
foreach ($kind in @('plain') * $Plain + @('guarded') * $Guarded) {
  if ($kind -eq 'guarded' -and -not (Test-Path $ifeo)) {
    New-Item $ifeo -Force | Out-Null
    New-ItemProperty $ifeo -Name GlobalFlag -Value 0x02000000 -PropertyType DWord | Out-Null
    New-ItemProperty $ifeo -Name PageHeapFlags -Value 3 -PropertyType DWord | Out-Null
  }
  # -Over: every install after the first goes over the one that is there, like an update does
  if (-not $Over) { Forget }
  $p = Start-Process $exe -ArgumentList '/S', '/currentuser', "/D=$dir" -PassThru
  $null = $p.Handle
  if (-not $p.WaitForExit(120000)) { $p.Kill(); $code = 'timeout' } else { $code = '0x{0:X8}' -f $p.ExitCode }
  $there = Test-Path "$dir\Screen Snap.exe"
  if ($code -ne '0x00000000' -or -not $there) { $bad[$kind]++ }
  Write-Host "$Name ${kind}: exit $code, installed $there"
}
Forget
Write-Host "RESULT ${Name}: $($bad.plain) of $Plain ordinary installs failed, $($bad.guarded) of $Guarded guarded installs failed"
exit ($bad.plain + $bad.guarded)
