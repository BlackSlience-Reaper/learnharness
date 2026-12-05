# desktop-local.ps1 — build this fork's Windows desktop app and update the
# installed copy in one go (npm run desktop:local; run with pwsh 7).
#
# It builds the checkout's current COMMIT (HEAD), never its working tree
# (owner, 2026-12-05): several agent sessions share this folder, and an
# install must not ship another session's unfinished edits. The build runs
# in one reused folder beside the repo, <repo>-desktop-build: a git worktree
# of this repository kept for this script only (anything edited there is
# discarded on the next run). Runs are serialized by <repo>-desktop-build.lock.
#
#   1. check that worktree out at HEAD and clean it (its node_modules, the
#      plugins' generated .sdk and the .next cache are kept)
#   2. install dependencies there (npm ci, then plugins:setup) on the first
#      run and whenever a package.json / package-lock.json changed
#   3. clear the old dist\ and .next\standalone so nothing stale is packaged
#   4. next build → curate the server payload → electron-builder, stamped
#      lhLocalBuild=true so the local build runs no auto-updater
#   5. close every running Lumen Study (forced: unsaved work in a session in
#      progress is lost) — only now, so a failed build leaves the app running
#   6. install silently over %LOCALAPPDATA%\Programs\lumen-study (the user's
#      real profile, even when the calling shell's environment points elsewhere)
#   7. confirm the installed copy carries the local-build stamp
#   8. delete dist\ (kept when any step fails, for inspection)
#   9. open the installed app, through Explorer (the user's normal environment)
#
# The app's data (%APPDATA%\Lumen Study) is never touched here. On its first
# launch the app copies an existing LearnHarness's data into it once
# (electron/inherit-data.cjs); %APPDATA%\LearnHarness itself is only read.

$ErrorActionPreference = 'Stop'
# git and npm print UTF-8; read them as such (a commit subject in Chinese
# otherwise comes out garbled in the console's legacy code page).
[Console]::OutputEncoding = [Text.UTF8Encoding]::new()
$repo = Split-Path -Parent $PSScriptRoot
$buildDir = "$repo-desktop-build"

# The user's real profile folders, asked of Windows itself rather than read
# from the environment. A caller whose APPDATA / LOCALAPPDATA / TEMP point
# somewhere else (an agent session that isolates them) must still install
# into the user's own profile; with the redirected values the installer
# exits with code 2.
$localAppData = [Environment]::GetFolderPath('LocalApplicationData')
$roamingAppData = [Environment]::GetFolderPath('ApplicationData')
$profileEnv = @{
	LOCALAPPDATA = $localAppData
	APPDATA = $roamingAppData
	TEMP = Join-Path $localAppData 'Temp'
	TMP = Join-Path $localAppData 'Temp'
}

$appName = 'Lumen Study'
$installDir = Join-Path $localAppData 'Programs\lumen-study'
$installedExe = Join-Path $installDir "$appName.exe"
$kept = "$buildDir\dist is kept for inspection."

function Step([string]$text) { Write-Host "`n==> $text" -ForegroundColor Cyan }

function Invoke-Checked([string]$label, [scriptblock]$command) {
	& $command
	if ($LASTEXITCODE -ne 0) { throw "$label failed (exit $LASTEXITCODE); $kept" }
}

# A repository's shared .git folder, as an absolute path (null: not a git folder).
function Get-GitCommonDir([string]$path) {
	$dir = git -C $path rev-parse --path-format=absolute --git-common-dir 2>$null
	if ($LASTEXITCODE -ne 0 -or -not $dir) { return $null }
	return [IO.Path]::GetFullPath($dir.Trim()).TrimEnd('\', '/')
}

# One run at a time: two runs would reset the same build folder under each
# other and race to install. The handle is held until this process exits.
$lockPath = "$buildDir.lock"
try { $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None') }
catch { throw "Another desktop:local run is in progress ($lockPath is held); wait for it to finish." }

$commit = (git -C $repo rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw "Could not read HEAD in $repo." }
$short = $commit.Substring(0, 8)
$subject = (git -C $repo log -1 --format=%s $commit).Trim()
if (git -C $repo status --porcelain --untracked-files=no) {
	Write-Host "note: uncommitted changes in $repo are not part of this build" -ForegroundColor Yellow
}

Step "Preparing $buildDir at $short $subject"
if (-not (Test-Path $buildDir)) {
	Invoke-Checked 'git worktree add' { git -C $repo worktree add --detach $buildDir $commit }
} else {
	# Only ever reset a folder that is this repository's own worktree.
	if ((Get-GitCommonDir $buildDir) -ne (Get-GitCommonDir $repo)) {
		throw "$buildDir exists but is not a worktree of $repo; move it away and run again."
	}
	Invoke-Checked 'git checkout' { git -C $buildDir checkout --detach --force $commit }
	Invoke-Checked 'git clean' { git -C $buildDir clean -ffdx -e node_modules -e .sdk -e .next -e .desktop-deps }
}
Set-Location $buildDir

# Dependencies follow the package manifests and lockfiles: installed again
# only when one of them changed since the last install here (.desktop-deps
# holds their hashes).
$manifests = @('package.json', 'package-lock.json') + @(Get-ChildItem plugins -Directory | ForEach-Object {
	"plugins/$($_.Name)/package.json"
	"plugins/$($_.Name)/package-lock.json"
} | Where-Object { Test-Path $_ })
$depsKey = ($manifests | ForEach-Object { "$_ $((Get-FileHash $_ -Algorithm SHA256).Hash)" }) -join "`n"
$depsStamp = '.desktop-deps'
$depsCurrent = (Test-Path node_modules) -and (Test-Path $depsStamp) -and ((Get-Content $depsStamp -Raw) -eq $depsKey)
if ($depsCurrent) {
	Write-Host 'dependencies up to date'
} else {
	Step 'Installing dependencies (first run, or a package manifest changed)'
	if (Test-Path $depsStamp) { Remove-Item $depsStamp }
	Invoke-Checked 'npm ci' { npm ci }
	Invoke-Checked 'plugins:setup' { npm run plugins:setup }
	Set-Content $depsStamp $depsKey -NoNewline
}

Step 'Clearing old build output'
foreach ($path in @('dist', '.next\standalone')) {
	if (Test-Path $path) { Remove-Item -Recurse -Force $path }
}

Step 'Building the app'
Invoke-Checked 'next build' { npm run build }

Step 'Curating the server payload'
Invoke-Checked 'build-server' { node scripts/build-server.mjs }

Step 'Packaging (local build: auto-update off)'
Invoke-Checked 'electron-builder' { npx electron-builder --win --x64 --publish never '-c.extraMetadata.lhLocalBuild=true' }

$installer = Get-ChildItem dist -Filter "$appName-*-x64-setup.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $installer) { throw "No installer found in $buildDir\dist; it is kept for inspection." }

# Closed only now: everything that can fail in a build has passed.
Step "Closing running $appName"
$running = Get-Process -Name $appName -ErrorAction SilentlyContinue
if ($running) {
	$running | Stop-Process -Force
	$deadline = (Get-Date).AddSeconds(30)
	while ((Get-Process -Name $appName -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
	if (Get-Process -Name $appName -ErrorAction SilentlyContinue) { throw "$appName did not exit within 30s." }
	Write-Host "closed $($running.Count) process(es)"
} else {
	Write-Host 'not running'
}

Step "Installing $($installer.Name) silently"
# The installer runs with the real profile's folders, whatever this shell has.
$callerEnv = @{}
foreach ($name in $profileEnv.Keys) {
	$callerEnv[$name] = [Environment]::GetEnvironmentVariable($name)
	[Environment]::SetEnvironmentVariable($name, $profileEnv[$name])
}
try {
	$install = Start-Process -FilePath $installer.FullName -ArgumentList '/S' -Wait -PassThru
} finally {
	foreach ($name in $callerEnv.Keys) { [Environment]::SetEnvironmentVariable($name, $callerEnv[$name]) }
}
if ($install.ExitCode -ne 0) { throw "Installer exited with $($install.ExitCode); $kept" }
if (-not (Test-Path $installedExe)) { throw "Installed app not found at $installedExe; $kept" }

Step 'Checking the installed copy'
$asar = Join-Path $installDir 'resources\app.asar'
$stamp = node -e "const a=require('@electron/asar');const p=JSON.parse(a.extractFile(process.argv[1],'package.json').toString());console.log(p.version+' '+(p.lhLocalBuild===true||p.lhLocalBuild==='true'))" $asar
if ($LASTEXITCODE -ne 0) { throw "Could not read the installed app.asar; $kept" }
$version, $isLocal = $stamp -split ' '
if ($isLocal -ne 'true') { throw "Installed $version is missing the local-build stamp; $kept" }
Write-Host "installed $version (local build of $short $subject) at $installDir"

Step 'Deleting dist\'
Remove-Item -Recurse -Force dist

Step "Opening $appName"
# Through Explorer, so the app starts with the user's normal environment and
# not this shell's: a redirected APPDATA would give it an empty data
# directory, and an agent session's own variables would leak into it.
Start-Process -FilePath explorer.exe -ArgumentList "`"$installedExe`""
Write-Host "`nDone." -ForegroundColor Green
