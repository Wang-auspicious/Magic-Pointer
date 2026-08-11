"""Headless freeze-latency gate for the native host's test backend.

Runs the host's in-process freeze benchmark (real clocks, deterministic test
backend) and asserts the plan's p95 <= 5 ms gate. Skipped when the host
binary is missing (the toolchain contract test owns the build gate).
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]
HOST_EXE = ROOT / "build" / "windows-host" / "MagicPointer.WindowsHost.exe"


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_test_backend_freeze_p95_stays_under_5ms(tmp_path: Path) -> None:
    result = subprocess.run(
        [str(HOST_EXE), "--freeze-bench", "200", "--artifact-root", str(tmp_path / "leases")],
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=60,
        check=True,
    )
    report = json.loads(result.stdout.strip().splitlines()[-1])
    assert report["roundsRequested"] == 200
    assert report["roundsCompleted"] == 200
    assert report["error"] is None
    freeze = report["freezeLatencyMs"]
    assert freeze["p95"] <= 5.0, f"freeze p95 {freeze['p95']}ms exceeds the 5ms gate"
    assert freeze["max"] <= 50.0, f"freeze max {freeze['max']}ms is suspicious"
