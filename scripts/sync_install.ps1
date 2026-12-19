# 本机同步更新：验证 -> 构建 -> 打包安装器 -> 静默安装 -> 重启应用。
# 用法：npm run sync（或直接 powershell -File scripts/sync_install.ps1）
# 之后用户从快捷方式/托盘照常使用，不需要终端。
param([switch]$SkipVerification, [switch]$NoRelaunch)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

$packageVersion = (Get-Content 'package.json' | ConvertFrom-Json).version
$syncStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$syncOutput = Join-Path (Get-Location) "release\sync-$($packageVersion)-$syncStamp-$PID"

if (-not $SkipVerification) {
    Write-Host "== verify =="
    npm run verify
    if ($LASTEXITCODE -ne 0) { throw 'verification failed' }
} else {
    Write-Host 'Using the targeted verification completed for this source batch.'
}

Write-Host "== build installer =="
npm run build:electron
if ($LASTEXITCODE -ne 0) { throw 'electron build failed' }
npx --no-install tsx scripts/run-electron-builder.ts --config electron-builder.yml --win nsis "-c.directories.output=$syncOutput"
if ($LASTEXITCODE -ne 0) { throw 'installer build failed' }

$installer = Get-ChildItem $syncOutput -Filter "Learning-harness-*-x64.exe" |
    Where-Object { $_.Name -notlike '*__uninstaller*' } |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $installer) { throw "installer not found in $syncOutput" }
$unpackedDir = Join-Path $syncOutput 'win-unpacked'
if (-not (Test-Path $unpackedDir)) { throw "win-unpacked not found in $syncOutput" }

# Keep the release installer/update metadata at their conventional paths while
# installing from this run's isolated unpacked tree.
Get-ChildItem $syncOutput -File |
    Where-Object { $_.Name -notlike '*__uninstaller*' } |
    Copy-Item -Destination 'release' -Force

# 本机同步用 win-unpacked 直接覆盖安装目录（比 NSIS 静默安装快且稳）。
# NSIS 安装器保留给最终用户（GitHub 发布）。
$installedDir = "$env:LOCALAPPDATA\Programs\Learning harness"
Write-Host "== sync install ($unpackedDir -> $installedDir) =="
Get-Process "Learning harness","Magic Pointer" -ErrorAction SilentlyContinue |
    Stop-Process -Force -ErrorAction SilentlyContinue
$stopDeadline = (Get-Date).AddSeconds(20)
while (Get-Process "Learning harness","Magic Pointer" -ErrorAction SilentlyContinue) {
    if ((Get-Date) -ge $stopDeadline) { throw 'Learning harness did not exit before sync install' }
    Start-Sleep -Milliseconds 250
}
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'migrate_workspace.ps1') -InstalledRoot $installedDir -UserDataDir "$env:LOCALAPPDATA\Magic Pointer"
if ($LASTEXITCODE -ne 0) { throw 'Workspace migration failed' }
# Electron archives can retain identical timestamps and lengths across versions.
# Copy those files too: an old V8 snapshot with a new executable cannot start.
& robocopy.exe $unpackedDir $installedDir /E /IS /IM /COPY:DAT /DCOPY:DAT /R:2 /W:1 /NFL /NDL /NJH /NJS /NP
$copyExitCode = $LASTEXITCODE
if ($copyExitCode -ge 8) { throw "robocopy sync failed with exit code $copyExitCode" }
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'sync_owned_runtime.ps1') -SourceRoot $unpackedDir -InstalledRoot $installedDir
if ($LASTEXITCODE -ne 0) { throw 'Owned runtime cleanup failed' }
Start-Sleep 1

$installedPackage = "$installedDir\resources\app\package.json"
if (Test-Path $installedPackage) {
    $installedVersion = (Get-Content $installedPackage | ConvertFrom-Json).version
    if ($installedVersion -ne $packageVersion) { throw "Installed version $installedVersion differs from $packageVersion" }
    Write-Host "installed version: $installedVersion"
} else {
    throw "Installed version file missing: $installedPackage"
}

# 本机 secrets（gitignored、不进安装包）：拷到用户数据目录，安装版模型 key 从那里读。
if (Test-Path "secrets") {
    $userSecrets = "$env:LOCALAPPDATA\Magic Pointer\secrets"
    New-Item -ItemType Directory -Path $userSecrets -Force | Out-Null
    Copy-Item "secrets\*.txt" -Destination $userSecrets -Force -ErrorAction SilentlyContinue
    Write-Host "secrets synced to $userSecrets"
}

if (-not $NoRelaunch) {
    Write-Host "== relaunch =="
    Start-Process -FilePath "$env:LOCALAPPDATA\Programs\Learning harness\Learning harness.exe" -ArgumentList '--show' -WindowStyle Normal
}
Write-Host "== prune old local releases =="
& (Join-Path $PSScriptRoot 'prune_local_releases.ps1') -KeepInstaller (Join-Path (Join-Path (Get-Location) 'release') $installer.Name)
Write-Host "sync done"
