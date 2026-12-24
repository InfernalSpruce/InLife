param([string]$Sdk = (Join-Path $env:TEMP 'inlife-webview2-1.0.4370.26'))
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$work = Join-Path $env:TEMP ('inlife-widget-native-' + [guid]::NewGuid().ToString('N'))
$site = Join-Path $work 'site'
$profile = Join-Path $work 'profile'
New-Item -ItemType Directory -Force -Path $site | Out-Null
$libs = Join-Path $Sdk 'lib/net462'
if (!(Test-Path -LiteralPath (Join-Path $libs 'Microsoft.Web.WebView2.Core.dll'))) {
  throw 'Build the normal Windows preview first, or pass its WebView2 SDK path.'
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'fixtures/html-widget-native.html') -Destination (Join-Path $site 'index.html')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'fixtures/html-widget-native.js') -Destination (Join-Path $site 'widget-native-probe.js')
Copy-Item -LiteralPath (Join-Path $root 'public/html-widget-frame.html') -Destination $site
node (Join-Path $root 'scripts/prepare-desktop-bundle.mjs') $site
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Copy-Item -LiteralPath (Join-Path $libs 'Microsoft.Web.WebView2.Core.dll'),(Join-Path $libs 'Microsoft.Web.WebView2.WinForms.dll'),(Join-Path $Sdk 'runtimes/win-x64/native/WebView2Loader.dll') -Destination $work
$exe = Join-Path $work 'WidgetBridgeFixture.exe'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
& $compiler /nologo /target:exe /platform:x64 "/out:$exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "/reference:$libs/Microsoft.Web.WebView2.Core.dll" "/reference:$libs/Microsoft.Web.WebView2.WinForms.dll" (Join-Path $PSScriptRoot 'html-widget-native.cs')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$stdout = Join-Path $work 'result.txt'
$stderr = Join-Path $work 'errors.txt'
$process = Start-Process -FilePath $exe -ArgumentList @(('"' + $site + '"'),('"' + $profile + '"')) -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput $stdout -RedirectStandardError $stderr
Get-Content -LiteralPath $stdout
Get-Content -LiteralPath $stderr
exit $process.ExitCode
