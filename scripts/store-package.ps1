# Finishes the Microsoft Store package that electron-builder made: declares the microphone and the camera, which it has no setting for, and packs it again.
# Usage: store-package.ps1 [-Dir dist] [-Try]. With -Try it is signed with a certificate made on the spot, which this computer then trusts, so that it can be installed
# here to be tested. (The package for the Store is not signed: Microsoft does that.)
param([string]$Dir = 'dist', [switch]$Try)
$ErrorActionPreference = 'Stop'
$pkg = Get-ChildItem $Dir -Filter *.appx | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $pkg) { throw "no .appx in $Dir" }
$tool = { param($name) (Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin" -Recurse -Filter $name | Where-Object FullName -like '*\x64\*' | Sort-Object FullName -Descending | Select-Object -First 1).FullName }
$makeappx = & $tool 'makeappx.exe'
$tmp = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$work = Join-Path $tmp "appx-$PID"
& $makeappx unpack /p $pkg.FullName /d $work /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'makeappx unpack failed' }
# makeappx makes these again and refuses to pack them; brackets need -LiteralPath.
foreach ($f in 'AppxBlockMap.xml', '[Content_Types].xml', 'AppxSignature.p7x') { Remove-Item -LiteralPath (Join-Path $work $f) -ErrorAction SilentlyContinue }
$manifest = Join-Path $work 'AppxManifest.xml'
$xml = Get-Content $manifest -Raw
foreach ($cap in 'microphone', 'webcam') {
  if ($xml -notmatch "DeviceCapability Name=`"$cap`"") { $xml = $xml -replace '</Capabilities>', "  <DeviceCapability Name=`"$cap`"/></Capabilities>" }
}
[IO.File]::WriteAllText($manifest, $xml, (New-Object Text.UTF8Encoding $false))
& $makeappx pack /d $work /p $pkg.FullName /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'makeappx pack failed' }
Get-Content $manifest
Remove-Item $work -Recurse -Force

if ($Try) {
  $publisher = ([xml]$xml).Package.Identity.Publisher
  $cert = New-SelfSignedCertificate -Type Custom -Subject $publisher -KeyUsage DigitalSignature -FriendlyName 'Screen Snap Store test' -CertStoreLocation 'Cert:\CurrentUser\My' -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
  $cer = Join-Path $tmp 'store-test.cer'
  Export-Certificate -Cert $cert -FilePath $cer | Out-Null
  Import-Certificate -FilePath $cer -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
  & (& $tool 'signtool.exe') sign /fd SHA256 /sha1 $cert.Thumbprint $pkg.FullName
  if ($LASTEXITCODE -ne 0) { throw 'signtool failed' }
}
