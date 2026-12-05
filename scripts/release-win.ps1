# release-win.ps1 — build the Lumen Study Windows release installer
# (npm run desktop:release:win; run with pwsh 7).
#
# Unlike desktop-local.ps1 this build keeps auto-update ON: the installed app
# reads its updates from the GitHub Releases of BlackSlience-Reaper/learnharness
# (electron-builder.yml `publish`). It installs nothing and uploads nothing.
# Afterwards dist\ holds what a release needs:
#   Lumen Study-<version>-x64-setup.exe  the installer
#   ...setup.exe.blockmap                 lets updates download only changes
#   latest.yml                            the update feed the app reads
# Upload all three to a GitHub release tagged v<version> to publish it.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step([string]$text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Invoke-Checked([string]$label, [scriptblock]$command) {
	& $command
	if ($LASTEXITCODE -ne 0) { throw "$label failed (exit $LASTEXITCODE)." }
}

Step 'Clearing old build output'
foreach ($path in @('dist', '.next\standalone')) {
	if (Test-Path $path) { Remove-Item -Recurse -Force $path }
}

Step 'Building the app'
Invoke-Checked 'next build' { npm run build }

Step 'Curating the server payload'
Invoke-Checked 'build-server' { node scripts/build-server.mjs }

Step 'Packaging the release installer (auto-update on)'
Invoke-Checked 'electron-builder' { npx electron-builder --win --x64 --publish never }

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
Step "Release files for v$version"
Get-ChildItem dist -File | Where-Object { $_.Name -like '*setup.exe*' -or $_.Name -eq 'latest.yml' } | ForEach-Object {
	Write-Host ("{0,-48} {1,8:N1} MB" -f $_.Name, ($_.Length / 1MB))
}
Write-Host "`nDone." -ForegroundColor Green
