# Builds the portable version: release/Dev-Script-Runner-<version>-portable-x64.zip
# (the .exe with the front end inside, plus the license; no installer).
# Used by `npm run portable` and by the GitHub Actions workflow.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)

npx tauri build --no-bundle
if ($LASTEXITCODE -ne 0) { throw "tauri build failed ($LASTEXITCODE)" }

$version = (Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json).version
$name = "Dev-Script-Runner-$version-portable-x64"
$dir = "release/$name"
$zip = "release/$name.zip"
if (Test-Path $dir) { Remove-Item -Recurse -Force $dir }
if (Test-Path $zip) { Remove-Item -Force $zip }
New-Item -ItemType Directory -Force $dir | Out-Null
Copy-Item src-tauri/target/release/dev-script-runner.exe "$dir/Dev Script Runner.exe"
Copy-Item LICENSE $dir
Compress-Archive -Path "$dir/*" -DestinationPath $zip
Remove-Item -Recurse $dir
Write-Host "Portable zip: $zip"
