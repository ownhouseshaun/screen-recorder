# Runs Microsoft's own test (the Windows App Certification Kit) on a Store package, and prints what it says about each part. Usage: store-certify.ps1 -Package <file.appx>
param([string]$Package, [string]$Report = 'test-results\store-certify.xml')
$ErrorActionPreference = 'Stop'
$kit = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\App Certification Kit\appcert.exe'
if (-not (Test-Path $kit)) { throw "the certification kit is not on this computer: $kit" }
New-Item -ItemType Directory -Force (Split-Path $Report) | Out-Null
$Report = Join-Path (Get-Location) $Report
Remove-Item $Report -ErrorAction SilentlyContinue
& $kit reset | Out-Null
& $kit test -appxpackagepath (Resolve-Path $Package).Path -reportoutputpath $Report
Write-Host "appcert ended with $LASTEXITCODE"
if (-not (Test-Path $Report)) { throw 'no report was made' }
[xml]$x = Get-Content $Report
Write-Host "OVERALL: $($x.REPORT.OVERALL_RESULT)"
foreach ($r in $x.REPORT.REQUIREMENTS.REQUIREMENT) {
  foreach ($t in $r.TEST) {
    $res = if ($t.RESULT.InnerText) { $t.RESULT.InnerText } else { "$($t.RESULT)" }
    Write-Host ("{0,-8} {1}{2} / {3}" -f $res, $(if ($t.OPTIONAL -eq 'TRUE') { '(optional) ' } else { '' }), $r.TITLE, $t.NAME)
    if ($res -ne 'PASS') { foreach ($m in @($t.MESSAGES.MESSAGE) | Where-Object { $_ } | Select-Object -First 12) { Write-Host "           - $($m.TEXT)" } }
  }
}
