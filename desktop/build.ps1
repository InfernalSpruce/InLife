param(
  [string]$Output = (Join-Path $PSScriptRoot 'release'),
  [string]$SiteUrl = 'https://inlife-notes.vercel.app/',
  [string]$WebDist = '',
  [switch]$Preview
)

$ErrorActionPreference = 'Stop'
if ($Preview -and !$WebDist) { throw 'Preview builds require bundled web files.' }
$defines = @()
if ($Preview) { $defines += '/define:INLIFE_LOCAL_PREVIEW' }
. (Join-Path $PSScriptRoot '../scripts/site-origin.ps1')
$origin = Get-InLifeSiteOrigin $SiteUrl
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
$sourceFile = Join-Path $env:TEMP ('inlife-source-' + [guid]::NewGuid().ToString('N') + '.cs')
$appVersion = (Get-Content (Join-Path $PSScriptRoot '../package.json') -Raw | ConvertFrom-Json).version
if ($appVersion -notmatch '^\d{1,5}\.\d{1,5}\.\d{1,5}$') { throw 'Invalid version in package.json.' }
try {
  $source = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'InLife.cs'))
  $source = $source.Replace('[assembly: System.Runtime.Versioning.TargetFramework', "[assembly: System.Reflection.AssemblyVersion(`"$appVersion.0`")]`r`n[assembly: System.Reflection.AssemblyFileVersion(`"$appVersion.0`")]`r`n[assembly: System.Runtime.Versioning.TargetFramework")
  [IO.File]::WriteAllText($sourceFile, $source.Replace('https://inlife-notes.vercel.app/', $origin))
  & $compiler @defines /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ "/out:$exe" "/win32icon:$PSScriptRoot/InLife.ico" "/win32manifest:$PSScriptRoot/InLife.manifest" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.Net.Http.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll /reference:System.Web.Extensions.dll /reference:System.Security.dll "/reference:$libs/Microsoft.Web.WebView2.Core.dll" "/reference:$libs/Microsoft.Web.WebView2.WinForms.dll" $sourceFile (Join-Path $PSScriptRoot 'PortableUpdate.cs') (Join-Path $PSScriptRoot 'BuildinConnection.cs') (Join-Path $PSScriptRoot 'ChatGPTConnection.cs')
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Remove-Item -LiteralPath $sourceFile -ErrorAction SilentlyContinue
}
Copy-Item -LiteralPath (Join-Path $libs 'Microsoft.Web.WebView2.Core.dll'),(Join-Path $libs 'Microsoft.Web.WebView2.WinForms.dll'),(Join-Path $package 'runtimes/win-x64/native/WebView2Loader.dll') -Destination $Output
$license = Get-ChildItem -LiteralPath $package -File | Where-Object { $_.Name -match '^license' } | Select-Object -First 1
if ($license) { Copy-Item -LiteralPath $license.FullName -Destination (Join-Path $Output 'WebView2-LICENSE.txt') }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.txt'),(Join-Path $PSScriptRoot 'InLife.exe.config') -Destination $Output
if ($WebDist) {
  $bundle = Join-Path $Output 'site'
  if (Test-Path -LiteralPath $bundle) { throw 'Choose a new output directory for the portable build.' }
  if (!(Test-Path -LiteralPath (Join-Path $WebDist 'cloud-setup.sql'))) { throw 'Run npm run build before packaging.' }
  Copy-Item -LiteralPath $WebDist -Destination $bundle -Recurse
  node (Join-Path $PSScriptRoot '../scripts/prepare-desktop-bundle.mjs') $bundle
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
$probe = Start-Process -FilePath $exe -ArgumentList '--check-runtime' -WindowStyle Hidden -PassThru -Wait
if ($probe.ExitCode -ne 0) { throw 'Microsoft Edge WebView2 Runtime is missing.' }
