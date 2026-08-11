"""Protocol-level tests for the native Windows host's bounded JSONL interface.

These tests spawn the real published host executable with the deterministic
``test`` backend. They never capture the real desktop. If the executable is
missing, the tests are skipped with a clear message (the toolchain contract
test owns the build gate).
"""

from __future__ import annotations

import json
from pathlib import Path
import re
import subprocess
import time

import pytest
from PIL import Image

from scripts.frame_lease import normalize_frame_artifact_ready, normalize_frame_lease


ROOT = Path(__file__).resolve().parents[1]
HOST_EXE = ROOT / "build" / "windows-host" / "MagicPointer.WindowsHost.exe"

MAX_LINE_CHARS = 64 * 1024


def _now_utc_ms() -> int:
    return int(time.time() * 1000)


def _arm_params(epoch_id: str = "epoch-1", **overrides: object) -> dict[str, object]:
    params: dict[str, object] = {
        "epochId": epoch_id,
        "targetWindow": {
            "hwnd": 42,
            "processId": 7,
            "processName": "demo.exe",
            "title": "Demo",
        },
        "surfaceBoundsPx": [0, 0, 320, 200],
        "displayId": "display-1",
        "scaleFactor": 1.0,
        "overlayExcluded": True,
        "captureIntervalMs": 10,
        "leaseTtlMs": 60000,
    }
    params.update(overrides)
    return params


def _gesture() -> dict[str, object]:
    return {
        "coordinateSpace": "physical_screen_pixels",
        "strokes": [
            {
                "points": [
                    {"x": 10, "y": 12, "t": 0},
                    {"x": 60, "y": 40, "t": 90},
                ]
            }
        ],
    }


class HostProcess:
    """One host subprocess with a bounded JSONL conversation helper."""

    def __init__(self, artifact_root: Path) -> None:
        self.artifact_root = artifact_root
        self.process = subprocess.Popen(
            [
                str(HOST_EXE),
                "--backend",
                "test",
                "--artifact-root",
                str(artifact_root),
                "--capture-interval-ms",
                "10",
                "--lease-ttl-ms",
                "60000",
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        assert self.process.stdin is not None
        assert self.process.stdout is not None
        self.stdin = self.process.stdin
        self.stdout = self.process.stdout

    def request(self, method: str, params: dict[str, object] | None = None) -> dict[str, object]:
        payload = {"method": method, "id": method, "params": params or {}}
        self.stdin.write(json.dumps(payload, separators=(",", ":")) + "\n")
        self.stdin.flush()
        response = json.loads(self.stdout.readline())
        assert response.get("id") == method, f"response id mismatch: {response}"
        return response

    def request_ok(self, method: str, params: dict[str, object] | None = None) -> dict[str, object]:
        response = self.request(method, params)
        assert "error" not in response, f"{method} failed: {response}"
        return response["result"]  # type: ignore[no-any-return]

    def request_error(self, method: str, params: dict[str, object] | None = None) -> dict[str, object]:
        response = self.request(method, params)
        assert "error" in response, f"{method} unexpectedly succeeded: {response}"
        return response["error"]  # type: ignore[no-any-return]

    def close(self) -> None:
        try:
            self.request_ok("shutdown")
        except Exception:
            pass
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=5)


@pytest.fixture()
def host(tmp_path: Path) -> HostProcess:
    process = HostProcess(tmp_path / "leases")
    yield process
    process.close()


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_ping_reports_protocol_ready_and_host_identity(host: HostProcess) -> None:
    result = host.request_ok("ping")
    assert result["protocolReady"] is True
    assert isinstance(result["hostInstanceId"], str) and result["hostInstanceId"]
    assert isinstance(result["hostGeneration"], int) and result["hostGeneration"] >= 1
    assert result["version"] == "0.2.0"
    assert "test" in result["backends"]
    assert result["wgcSupport"] == {"available": False, "reason": "wgc_not_verified_on_this_os"}


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_commit_before_arm_fails_with_epoch_not_armed(host: HostProcess) -> None:
    error = host.request_error("commit", {"epochId": "epoch-x", "committedAtUtcMs": _now_utc_ms()})
    assert error["code"] == "epoch_not_armed"


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_arm_commit_materialize_round_trip_returns_valid_v2_lease_and_png(host: HostProcess) -> None:
    ping = host.request_ok("ping")
    host.request_ok("arm", _arm_params())
    time.sleep(0.08)
    lease = host.request_ok(
        "commit", {"epochId": "epoch-1", "committedAtUtcMs": _now_utc_ms() + 5000, "gesture": _gesture()}
    )

    normalized = normalize_frame_lease(lease)
    assert normalized["schemaVersion"] == 2
    assert normalized["source"] == "test"
    assert normalized["frozenArtifact"]["storage"] == "native-host"
    assert normalized["frozenArtifact"]["pixelFormat"] == "bgra8"
    assert normalized["frozenArtifact"]["width"] == 320
    assert normalized["frozenArtifact"]["height"] == 200
    assert normalized["frozenArtifact"]["rowPitch"] == 320 * 4
    assert normalized["frozenArtifact"]["hostInstanceId"] == ping["hostInstanceId"]
    assert normalized["frozenArtifact"]["hostGeneration"] >= 1
    assert normalized["freezeLatencyMs"] >= 0
    assert normalized["frozenAtMonotonicMs"] >= normalized["capturedAtMonotonicMs"]
    assert normalized["overlayExcluded"] is True
    assert "localArtifact" not in normalized
    assert "contentHash" not in normalized

    ready = host.request_ok(
        "materialize",
        {
            "frameLeaseId": normalized["frameLeaseId"],
            "frozenArtifactId": normalized["frozenArtifact"]["frozenArtifactId"],
            "hostInstanceId": ping["hostInstanceId"],
        },
    )
    record = normalize_frame_artifact_ready(
        ready,
        artifact_root=host.artifact_root,
        expected={
            "frameLeaseId": normalized["frameLeaseId"],
            "frozenArtifactId": normalized["frozenArtifact"]["frozenArtifactId"],
        },
    )
    assert record["artifact"]["width"] == 320
    assert record["artifact"]["height"] == 200
    assert record["artifact"]["mimeType"] == "image/png"
    assert re.fullmatch(r"sha256:[0-9a-f]{64}", record["contentHash"])

    path = Path(record["artifact"]["path"])
    assert path.is_file()
    assert path.resolve().is_relative_to(host.artifact_root.resolve())
    with Image.open(path) as image:
        assert image.size == (320, 200)
        assert image.mode == "RGBA"


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_materialize_is_idempotent(host: HostProcess) -> None:
    ping = host.request_ok("ping")
    host.request_ok("arm", _arm_params())
    time.sleep(0.08)
    lease = host.request_ok(
        "commit", {"epochId": "epoch-1", "committedAtUtcMs": _now_utc_ms() + 5000, "gesture": _gesture()}
    )
    params = {
        "frameLeaseId": lease["frameLeaseId"],
        "frozenArtifactId": lease["frozenArtifact"]["frozenArtifactId"],
        "hostInstanceId": ping["hostInstanceId"],
    }
    first = host.request_ok("materialize", params)
    second = host.request_ok("materialize", params)
    assert second["artifact"]["path"] == first["artifact"]["path"]
    assert second["contentHash"] == first["contentHash"]
    assert second["frozenArtifactId"] == first["frozenArtifactId"]


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_stale_epoch_cannot_commit(host: HostProcess) -> None:
    host.request_ok("arm", _arm_params(epoch_id="epoch-a"))
    host.request_ok("cancel", {"epochId": "epoch-a"})
    error = host.request_error("commit", {"epochId": "epoch-a", "committedAtUtcMs": _now_utc_ms()})
    assert error["code"] in ("stale_epoch", "epoch_not_armed")


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_release_prevents_materialize(host: HostProcess) -> None:
    ping = host.request_ok("ping")
    host.request_ok("arm", _arm_params())
    time.sleep(0.08)
    lease = host.request_ok(
        "commit", {"epochId": "epoch-1", "committedAtUtcMs": _now_utc_ms() + 5000, "gesture": _gesture()}
    )
    host.request_ok("release", {"frameLeaseId": lease["frameLeaseId"]})
    error = host.request_error(
        "materialize",
        {
            "frameLeaseId": lease["frameLeaseId"],
            "frozenArtifactId": lease["frozenArtifact"]["frozenArtifactId"],
            "hostInstanceId": ping["hostInstanceId"],
        },
    )
    assert error["code"] == "artifact_released"


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_restart_invalidates_old_artifacts(tmp_path: Path) -> None:
    first = HostProcess(tmp_path / "leases-a")
    try:
        ping_a = first.request_ok("ping")
        first.request_ok("arm", _arm_params())
        time.sleep(0.08)
        lease = first.request_ok(
            "commit",
            {"epochId": "epoch-1", "committedAtUtcMs": _now_utc_ms() + 5000, "gesture": _gesture()},
        )
    finally:
        first.close()

    second = HostProcess(tmp_path / "leases-b")
    try:
        error = second.request_error(
            "materialize",
            {
                "frameLeaseId": lease["frameLeaseId"],
                "frozenArtifactId": lease["frozenArtifact"]["frozenArtifactId"],
                "hostInstanceId": ping_a["hostInstanceId"],
            },
        )
        assert error["code"] == "artifact_host_generation_expired"
    finally:
        second.close()


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_line_too_large_rejected_and_connection_survives(host: HostProcess) -> None:
    payload = {"method": "ping", "id": "huge", "params": {"pad": "x" * (MAX_LINE_CHARS + 8)}}
    host.stdin.write(json.dumps(payload) + "\n")
    host.stdin.flush()
    response = json.loads(host.stdout.readline())
    assert response["id"] is None
    assert response["error"]["code"] == "line_too_large"
    host.request_ok("ping")


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_invalid_json_rejected_and_connection_survives(host: HostProcess) -> None:
    host.stdin.write("{not json\n")
    host.stdin.flush()
    response = json.loads(host.stdout.readline())
    assert response["id"] is None
    assert response["error"]["code"] == "invalid_json"
    host.request_ok("ping")


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_shutdown_exits_cleanly(tmp_path: Path) -> None:
    process = HostProcess(tmp_path / "leases")
    process.request_ok("shutdown")
    process.process.wait(timeout=5)
    assert process.process.returncode == 0


@pytest.mark.skipif(not HOST_EXE.is_file(), reason="host binary missing; run build:windows-host first")
def test_ttl_expiry_prevents_materialize(tmp_path: Path) -> None:
    process = HostProcess(tmp_path / "leases")
    try:
        ping = process.request_ok("ping")
        process.request_ok("arm", _arm_params(epoch_id="epoch-ttl", leaseTtlMs=30))
        time.sleep(0.08)
        lease = process.request_ok(
            "commit",
            {
                "epochId": "epoch-ttl",
                "committedAtUtcMs": _now_utc_ms() + 5000,
                "gesture": _gesture(),
            },
        )
        time.sleep(0.1)
        error = process.request_error(
            "materialize",
            {
                "frameLeaseId": lease["frameLeaseId"],
                "frozenArtifactId": lease["frozenArtifact"]["frozenArtifactId"],
                "hostInstanceId": ping["hostInstanceId"],
            },
        )
        assert error["code"] == "lease_expired"
    finally:
        process.close()
