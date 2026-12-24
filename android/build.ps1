param(
  [Parameter(Mandatory)][string]$BuildTools,
  [Parameter(Mandatory)][string]$Platform,
  [string]$WebDist = (Join-Path $PSScriptRoot '../dist'),
  [string]$SiteUrl = 'https://inlife-notes.vercel.app/',
  [string]$Output = (Join-Path $PSScriptRoot 'release/InLife-Android.apk'),
  [switch]$PreferBundled
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../scripts/site-origin.ps1')
$origin = Get-InLifeSiteOrigin $SiteUrl
$PSNativeCommandUseErrorActionPreference = $true
$stage = Join-Path $env:TEMP ('inlife-apk-' + [guid]::NewGuid().ToString('N'))
$classes = Join-Path $stage 'classes'
$dex = Join-Path $stage 'dex'
New-Item -ItemType Directory -Force -Path $classes,$dex | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'res') -Destination $stage -Recurse
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'AndroidManifest.xml'),(Join-Path $PSScriptRoot 'MainActivity.java'),(Join-Path $PSScriptRoot 'UpdateProvider.java') -Destination $stage
$activityFile = Join-Path $stage 'MainActivity.java'
$activity = [IO.File]::ReadAllText($activityFile)
if ($PreferBundled) { $activity = $activity.Replace('PREFER_BUNDLED_SITE = false', 'PREFER_BUNDLED_SITE = true') }
$webVersion = [IO.File]::ReadAllText((Join-Path $WebDist 'inlife-version.txt')).Trim()
if ($webVersion -notmatch '^[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}$') { throw 'Invalid bundled InLife version.' }
$activity = $activity.Replace('INLIFE_BUNDLED_VERSION', $webVersion)
[IO.File]::WriteAllText($activityFile, $activity.Replace('inlife-notes.vercel.app', ([Uri]$origin).IdnHost))
$assets = Join-Path $stage 'assets'
$site = Join-Path $assets 'site'
New-Item -ItemType Directory -Force -Path $site | Out-Null
foreach ($name in @('index.html', 'html-widget-frame.html', 'cloud-setup.sql', 'inlife-startup.css', 'assets', 'twemoji', 'twemoji-license.txt', 'guide-examples', 'inlife-mark.svg', 'google-drive.webp', 'google-calendar.webp', 'figma-brand.svg', 'spotify-brand.svg', 'onedrive-brand.svg')) {
  Copy-Item -LiteralPath (Join-Path $WebDist $name) -Destination $site -Recurse
}
node (Join-Path $PSScriptRoot '../scripts/android-security-headers.mjs') (Join-Path $site 'security-headers.txt')
$androidJar = Join-Path $Platform 'android.jar'
$resources = Join-Path $stage 'resources.zip'
$unsigned = Join-Path $stage 'unsigned.apk'
$aligned = Join-Path $stage 'aligned.apk'
$signed = Join-Path $stage 'InLife-Android.apk'
$aapt2 = Join-Path $BuildTools 'aapt2.exe'

& $aapt2 compile --dir (Join-Path $stage 'res') -o $resources
& $aapt2 link -I $androidJar --manifest (Join-Path $stage 'AndroidManifest.xml') -o $unsigned $resources
& javac -encoding UTF-8 --release 8 -classpath $androidJar -d $classes (Join-Path $stage 'MainActivity.java') (Join-Path $stage 'UpdateProvider.java')
$bytecode = @(Get-ChildItem -LiteralPath $classes -Recurse -Filter '*.class' | Select-Object -ExpandProperty FullName)
& (Join-Path $BuildTools 'd8.bat') --min-api 26 --lib $androidJar --output $dex @bytecode
Add-Type -AssemblyName System.IO.Compression.FileSystem
$apk = [IO.Compression.ZipFile]::Open($unsigned, [IO.Compression.ZipArchiveMode]::Update)
try {
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
    $apk, (Join-Path $dex 'classes.dex'), 'classes.dex', [IO.Compression.CompressionLevel]::NoCompression
  ) | Out-Null
  foreach ($file in (Get-ChildItem -LiteralPath $site -Recurse -File)) {
    $relative = [IO.Path]::GetRelativePath($assets, $file.FullName).Replace('\', '/')
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $apk, $file.FullName, 'assets/' + $relative, [IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
  }
  if (!$apk.GetEntry('assets/site/index.html')) { throw 'The bundled site is missing from the APK.' }
} finally { $apk.Dispose() }
& (Join-Path $BuildTools 'zipalign.exe') -f -P 16 4 $unsigned $aligned

$signing = Join-Path $env:LOCALAPPDATA 'InLife/AndroidSigning'
New-Item -ItemType Directory -Force -Path $signing | Out-Null
$keystore = Join-Path $signing 'InLife.p12'
$passwordFile = Join-Path $signing 'password.dpapi'
if ((Test-Path -LiteralPath $keystore) -ne (Test-Path -LiteralPath $passwordFile)) {
  throw 'Restore the matching InLife signing key and password before rebuilding.'
}
$newKey = !(Test-Path -LiteralPath $keystore)
if ($newKey) {
  $bytes = [byte[]]::new(32)
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $password = ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
} else {
  $password = Get-Content -LiteralPath $passwordFile -Raw | ConvertTo-SecureString
}
$env:INLIFE_ANDROID_SIGNING_PASSWORD = [Net.NetworkCredential]::new('', $password).Password
try {
  if ($newKey) {
    & keytool -genkeypair -keystore $keystore -storetype PKCS12 -alias inlife -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=InLife' -storepass:env INLIFE_ANDROID_SIGNING_PASSWORD
    ConvertFrom-SecureString $password | Set-Content -LiteralPath $passwordFile -NoNewline
  }
  $signer = Join-Path $BuildTools 'apksigner.bat'
  & $signer sign --ks $keystore --ks-key-alias inlife --ks-pass env:INLIFE_ANDROID_SIGNING_PASSWORD --out $signed $aligned
  & $signer verify --verbose --print-certs $signed
} finally {
  Remove-Item Env:INLIFE_ANDROID_SIGNING_PASSWORD -ErrorAction SilentlyContinue
}

$outputPath = [IO.Path]::GetFullPath($Output)
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $outputPath) | Out-Null
Copy-Item -LiteralPath $signed -Destination $outputPath -Force
Write-Output $outputPath
