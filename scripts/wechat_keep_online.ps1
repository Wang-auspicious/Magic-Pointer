# Run once per trigger in the owner's interactive Windows session. The desktop
# process owns the iLink cursor, credentials, inbox, and all model calls.
[CmdletBinding(SupportsShouldProcess)]
param()

$ErrorActionPreference = 'Stop'
$desktop = Join-Path $env:LOCALAPPDATA 'Programs\Learning harness\Learning harness.exe'
$profileDir = Join-Path $env:LOCALAPPDATA 'Magic Pointer'
$sessionId = (Get-Process -Id $PID).SessionId
$instances = Get-CimInstance Win32_Process -Filter "Name = 'Learning harness.exe' AND SessionId = $sessionId"
if ($instances | Where-Object {
    $_.ExecutablePath -eq $desktop -and $_.CommandLine -notmatch '--type=|\.[cm]?js(["\s]|$)'
}) { return }

if (-not (Test-Path -LiteralPath $desktop -PathType Leaf)) { return }
$bindingPath = Join-Path $profileDir 'wechat-ilink-state.json'
$settingsPath = Join-Path $profileDir 'fabric-settings.json'
if (!(Test-Path -LiteralPath $bindingPath) -or !(Test-Path -LiteralPath $settingsPath)) { return }
$binding = Get-Content -Raw -Encoding UTF8 -LiteralPath $bindingPath | ConvertFrom-Json
$settings = Get-Content -Raw -Encoding UTF8 -LiteralPath $settingsPath | ConvertFrom-Json
if ($binding.connected -ne $true -or $settings.general.keep_running -eq $false) { return }

# Local sync deliberately takes the app offline while replacing its binaries.
$shells = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe'"
if ($shells | Where-Object { $_.CommandLine -match '(?i)-File\s+"?[^"]*?sync_install\.ps1(?:["\s]|$)' }) { return }
if ($PSCmdlet.ShouldProcess($desktop, 'Resume the bound WeChat inbox in the tray')) {
    Start-Process -FilePath $desktop -ArgumentList '--background' -WindowStyle Hidden
}
