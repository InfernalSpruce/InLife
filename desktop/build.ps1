param([string]$Output = (Join-Path $PSScriptRoot 'release'))

$ErrorActionPreference = 'Stop'
$version = '1.0.4370.26'
$package = Join-Path $env:TEMP ('inlife-webview2-' + $version)
if (!(Test-Path -LiteralPath (Join-Path $package 'lib/net462/Microsoft.Web.WebView2.Core.dll'))) {
  $archive = Join-Path $env:TEMP ('webview2-' + $version + '.zip')
  Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $archive
  Expand-Archive -LiteralPath $archive -DestinationPath $package -Force
}
$libs = Join-Path $package 'lib/net462'
if (!(Test-Path -LiteralPath $libs)) { $libs = Join-Path $package 'lib/net45' }
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
New-Item -ItemType Directory -Force -Path $Output | Out-Null
$exe = Join-Path $Output 'InLife.exe'
& $compiler /nologo /target:winexe /platform:x64 /optimize+ "/out:$exe" "/win32icon:$PSScriptRoot/InLife.ico" "/win32manifest:$PSScriptRoot/InLife.manifest" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Net.Http.dll "/reference:$libs/Microsoft.Web.WebView2.Core.dll" "/reference:$libs/Microsoft.Web.WebView2.WinForms.dll" (Join-Path $PSScriptRoot 'InLife.cs')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Copy-Item -LiteralPath (Join-Path $libs 'Microsoft.Web.WebView2.Core.dll'),(Join-Path $libs 'Microsoft.Web.WebView2.WinForms.dll'),(Join-Path $package 'runtimes/win-x64/native/WebView2Loader.dll') -Destination $Output
$license = Get-ChildItem -LiteralPath $package -File | Where-Object { $_.Name -match '^license' } | Select-Object -First 1
if ($license) { Copy-Item -LiteralPath $license.FullName -Destination (Join-Path $Output 'WebView2-LICENSE.txt') }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.txt'),(Join-Path $PSScriptRoot 'InLife.exe.config') -Destination $Output
$probe = Start-Process -FilePath $exe -ArgumentList '--check-runtime' -WindowStyle Hidden -PassThru -Wait
if ($probe.ExitCode -ne 0) { throw 'Microsoft Edge WebView2 Runtime is missing.' }
