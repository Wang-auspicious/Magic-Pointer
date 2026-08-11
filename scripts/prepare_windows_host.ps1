[CmdletBinding()]
param(
    [switch]$InstallSdk,
    [switch]$Build
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = '1'
$env:DOTNET_NOLOGO = '1'

$sdkVersion = '8.0.423'
$sdkUrl = 'https://dotnetcli.azureedge.net/dotnet/Sdk/8.0.423/dotnet-sdk-8.0.423-win-x64.zip'
$sdkSha512 = '063fcc35c136277e6fd767c66579f3b92db22a078a7f0c7177b6af1edb2c9afae1613f6cfdc01acf7421773d9ac77f0ef73a7fd8b37f469e7e3505e5c1361ba0'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$toolingRoot = Join-Path $repoRoot '.tooling'
$dotnetRoot = Join-Path $toolingRoot 'dotnet'
$dotnetExe = Join-Path $dotnetRoot 'dotnet.exe'
$downloadRoot = Join-Path $toolingRoot 'downloads'
$sdkArchive = Join-Path $downloadRoot "dotnet-sdk-$sdkVersion-win-x64.zip"

function Assert-SdkArchive {
    param([Parameter(Mandatory = $true)][string]$Path)

    $actualHash = (Get-FileHash -LiteralPath $Path -Algorithm SHA512).Hash.ToLowerInvariant()
    if ($actualHash -ne $sdkSha512) {
        throw "windows_host_sdk_hash_mismatch: expected $sdkSha512 but received $actualHash"
    }
}

function Assert-GeneratedBuildPath {
    param([Parameter(Mandatory = $true)][string]$Path)

    $buildRoot = [System.IO.Path]::GetFullPath((Join-Path $repoRoot 'build'))
    $resolved = [System.IO.Path]::GetFullPath($Path)
    $allowed = @(
        [System.IO.Path]::GetFullPath((Join-Path $buildRoot 'windows-host')),
        [System.IO.Path]::GetFullPath((Join-Path $buildRoot 'windows-host.stage'))
    )
    if ($resolved -notin $allowed) {
        throw "windows_host_unsafe_build_path: '$resolved' is outside the exact generated targets"
    }
}

function Install-RepositorySdk {
    if (Test-Path -LiteralPath $dotnetExe -PathType Leaf) {
        return
    }
    if (Test-Path -LiteralPath $dotnetRoot) {
        throw "windows_host_sdk_partial_install: remove only '$dotnetRoot' and retry"
    }

    New-Item -ItemType Directory -Path $downloadRoot -Force | Out-Null
    if (-not (Test-Path -LiteralPath $sdkArchive -PathType Leaf)) {
        $partialArchive = "$sdkArchive.part"
        & curl.exe --fail --location --silent --show-error $sdkUrl --output $partialArchive
        if ($LASTEXITCODE -ne 0) {
            throw "windows_host_sdk_download_failed: curl exited with $LASTEXITCODE"
        }
        Assert-SdkArchive -Path $partialArchive
        Move-Item -LiteralPath $partialArchive -Destination $sdkArchive
    }
    Assert-SdkArchive -Path $sdkArchive

    $stagingRoot = Join-Path $toolingRoot "dotnet-stage-tar-$sdkVersion"
    if (Test-Path -LiteralPath $stagingRoot) {
        throw "windows_host_sdk_partial_install: remove only '$stagingRoot' and retry"
    }
    New-Item -ItemType Directory -Path $stagingRoot | Out-Null
    & tar.exe -xf $sdkArchive -C $stagingRoot
    if ($LASTEXITCODE -ne 0) {
        throw "windows_host_sdk_extract_failed: tar exited with $LASTEXITCODE"
    }
    Move-Item -LiteralPath $stagingRoot -Destination $dotnetRoot
}

if ($InstallSdk) {
    Install-RepositorySdk
}

if (-not (Test-Path -LiteralPath $dotnetExe -PathType Leaf)) {
    throw "windows_host_sdk_missing: run scripts/prepare_windows_host.ps1 -InstallSdk"
}

$actualVersion = (& $dotnetExe --version).Trim()
if ($LASTEXITCODE -ne 0 -or $actualVersion -ne $sdkVersion) {
    throw "windows_host_sdk_version_mismatch: expected $sdkVersion but received $actualVersion"
}

if ($Build) {
    $project = Join-Path $repoRoot 'native\windows-host\MagicPointer.WindowsHost.csproj'
    $nugetConfig = Join-Path $repoRoot 'native\windows-host\NuGet.Config'
    $output = Join-Path $repoRoot 'build\windows-host'
    $stagingOutput = Join-Path $repoRoot 'build\windows-host.stage'
    Assert-GeneratedBuildPath -Path $output
    Assert-GeneratedBuildPath -Path $stagingOutput
    $env:NUGET_PACKAGES = Join-Path $toolingRoot 'nuget-packages'
    & $dotnetExe restore $project `
        --configfile $nugetConfig `
        --runtime win-x64
    if ($LASTEXITCODE -ne 0) {
        throw "windows_host_restore_failed: dotnet restore exited with $LASTEXITCODE"
    }
    if (Test-Path -LiteralPath $stagingOutput) {
        Remove-Item -LiteralPath $stagingOutput -Recurse -Force
    }
    & $dotnetExe publish $project `
        --no-restore `
        --configuration Release `
        --runtime win-x64 `
        --self-contained true `
        --output $stagingOutput `
        -p:UseAppHost=true
    if ($LASTEXITCODE -ne 0) {
        throw "windows_host_build_failed: dotnet publish exited with $LASTEXITCODE"
    }

    $hostExe = Join-Path $stagingOutput 'MagicPointer.WindowsHost.exe'
    if (-not (Test-Path -LiteralPath $hostExe -PathType Leaf)) {
        throw "windows_host_build_missing: MagicPointer.WindowsHost.exe was not produced"
    }
    $manifest = [ordered]@{
        schemaVersion = 1
        hostVersion = '0.2.0'
        sdkVersion = $sdkVersion
        runtimeIdentifier = 'win-x64'
        selfContained = $true
        executable = 'MagicPointer.WindowsHost.exe'
        executableSha256 = (Get-FileHash -LiteralPath $hostExe -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    $manifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stagingOutput 'manifest.json') -Encoding UTF8
    if (Test-Path -LiteralPath $output) {
        Remove-Item -LiteralPath $output -Recurse -Force
    }
    Move-Item -LiteralPath $stagingOutput -Destination $output
}

[ordered]@{
    sdkVersion = $actualVersion
    dotnetRoot = $dotnetRoot
    buildRequested = [bool]$Build
} | ConvertTo-Json -Compress
