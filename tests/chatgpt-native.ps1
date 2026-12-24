$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$exe=Join-Path $env:TEMP ('inlife-chatgpt-test-'+[guid]::NewGuid().ToString('N')+'.exe')
& $compiler /nologo /target:exe /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll /reference:System.Security.dll "/out:$exe" (Join-Path $root 'desktop/ChatGPTConnection.cs') (Join-Path $PSScriptRoot 'chatgpt-native.cs')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $exe
exit $LASTEXITCODE

