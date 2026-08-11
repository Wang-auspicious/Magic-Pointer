from __future__ import annotations

import json
from pathlib import Path
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
SDK_VERSION = "8.0.423"
SDK_SHA512 = (
    "063fcc35c136277e6fd767c66579f3b92db22a078a7f0c7177b6af1edb2c9afa"
    "e1613f6cfdc01acf7421773d9ac77f0ef73a7fd8b37f469e7e3505e5c1361ba0"
)


def _read(relative: str) -> str:
    return (ROOT / relative).read_text(encoding="utf-8")


def test_windows_host_uses_one_exact_repository_local_sdk() -> None:
    config = json.loads(_read("global.json"))

    assert config["sdk"]["version"] == SDK_VERSION
    assert config["sdk"]["rollForward"] == "disable"
    assert "/.tooling/" in _read(".gitignore")

    prepare = _read("scripts/prepare_windows_host.ps1")
    assert SDK_VERSION in prepare
    assert SDK_SHA512 in prepare.lower()
    assert "Get-FileHash" in prepare and "SHA512" in prepare
    assert ".tooling" in prepare and "dotnet.exe" in prepare
    assert "windows_host_sdk_missing" in prepare


def test_windows_host_project_is_strict_and_has_no_unreviewed_packages() -> None:
    project_path = ROOT / "native/windows-host/MagicPointer.WindowsHost.csproj"
    tree = ET.parse(project_path)
    root = tree.getroot()
    values = {child.tag: (child.text or "") for group in root.findall("PropertyGroup") for child in group}

    assert values["TargetFramework"] == "net8.0-windows10.0.19041.0"
    assert values["OutputType"] == "Exe"
    assert values["Nullable"] == "enable"
    assert values["TreatWarningsAsErrors"] == "true"
    assert values["PlatformTarget"] == "x64"
    assert values["SelfContained"] == "true"
    assert values["PublishSingleFile"] == "false"
    assert root.findall(".//PackageReference") == []
    assert (ROOT / "native/windows-host/THIRD_PARTY_NOTICES.md").is_file()
    nuget = ET.parse(ROOT / "native/windows-host/NuGet.Config").getroot()
    assert nuget.find("fallbackPackageFolders/clear") is not None
    assert nuget.find("packageSources/clear") is not None


def test_windows_package_cannot_omit_the_verified_native_host() -> None:
    package = json.loads(_read("package.json"))
    builder = _read("electron-builder.yml")
    prepare = _read("scripts/prepare_windows_host.ps1")

    assert "build:windows-host" in package["scripts"]
    assert "build:windows-host" in package["scripts"]["pack:win"]
    assert "build:windows-host" in package["scripts"]["dist:win"]
    assert "build/windows-host" in builder
    assert "MagicPointer.WindowsHost.exe" in prepare
    assert "Get-FileHash" in prepare
    assert "--configfile" in prepare and "--no-restore" in prepare
    assert "windows-host.stage" in prepare
    assert "Move-Item -LiteralPath $stagingOutput -Destination $output" in prepare
