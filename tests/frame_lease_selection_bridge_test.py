from __future__ import annotations

import hashlib
from pathlib import Path

from PIL import Image

from scripts.selection_snapshot_bridge import capture_snapshot


class RecordingClock:
    def __init__(self) -> None:
        self.phases: list[str] = []

    def mark(self, phase: str, **_fields) -> None:
        self.phases.append(phase)


def _lease(path: Path) -> dict:
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    return {
        "schemaVersion": 1,
        "frameLeaseId": "frame-before-pointerup",
        "epochId": "epoch-1",
        "capturedAtMonotonicMs": 100,
        "capturedAtUtc": "2026-08-11T00:00:00.000Z",
        "source": "gdi-fallback",
        "targetWindow": {
            "hwnd": 42,
            "processId": 7,
            "processName": "demo.exe",
            "title": "Demo",
        },
        "surfaceBoundsPx": [0, 0, 40, 30],
        "displayId": "display-1",
        "scaleFactor": 1,
        "gesture": {
            "coordinateSpace": "physical_screen_pixels",
            "strokes": [
                {"points": [{"x": 5, "y": 5, "t": 0}, {"x": 25, "y": 20, "t": 10}]}
            ],
        },
        "localArtifact": {
            "path": str(path.resolve()),
            "mimeType": "image/png",
            "width": 40,
            "height": 30,
        },
        "contentHash": f"sha256:{digest}",
        "overlayExcluded": True,
        "captureLatencyMs": 4,
    }


def test_bridge_uses_frozen_surface_before_structured_read_and_never_recaptures(
    tmp_path: Path,
) -> None:
    frozen = tmp_path / "frozen.png"
    Image.new("RGB", (40, 30), "red").save(frozen)
    calls = []
    clock = RecordingClock()

    def late_capture(*_args, **_kwargs):
        calls.append("late-capture")
        return Image.new("RGB", (40, 30), "blue")

    lease = _lease(frozen)
    result = capture_snapshot(
        windows=[],
        gesture=lease["gesture"],
        frame_lease=lease,
        visual_capture=late_capture,
        allow_visual_fallback=True,
        clock=clock,
    )

    assert result["ok"] is True
    snapshot = result["selectionSnapshot"]
    assert snapshot["capture_path"] == str(frozen.resolve())
    assert snapshot["capture_bbox"] == [0, 0, 40, 30]
    assert snapshot["selection_bbox"] == [5, 5, 20, 15]
    assert snapshot["selection_bbox"] != snapshot["capture_bbox"]
    assert snapshot["frame_lease"]["frameLeaseId"] == "frame-before-pointerup"
    assert snapshot["model_view_path"] is None
    assert snapshot["capture_attestation"]["usedBackend"] == "gdi-fallback"
    assert snapshot["capture_attestation"]["overlayExcluded"] is True
    assert calls == []
    assert clock.phases.index("pixels_frozen") < clock.phases.index("structured_read")


def test_invalid_frame_lease_fails_closed_without_late_capture(tmp_path: Path) -> None:
    frozen = tmp_path / "frozen.png"
    Image.new("RGB", (40, 30), "red").save(frozen)
    lease = _lease(frozen)
    lease["contentHash"] = "sha256:not-the-file"
    calls = []

    result = capture_snapshot(
        windows=[],
        gesture=lease["gesture"],
        frame_lease=lease,
        visual_capture=lambda *_args, **_kwargs: calls.append("late-capture"),
    )

    assert result["ok"] is False
    assert result["error"] == "invalid_frame_lease"
    assert calls == []


def _lease_v2(ready_path: Path, frozen_id: str = "frozen-2") -> tuple[dict, dict]:
    digest = hashlib.sha256(ready_path.read_bytes()).hexdigest()
    lease = {
        "schemaVersion": 2,
        "frameLeaseId": "frame-v2",
        "epochId": "epoch-2",
        "frozenArtifact": {
            "frozenArtifactId": frozen_id,
            "storage": "native-host",
            "pixelFormat": "bgra8",
            "width": 40,
            "height": 30,
            "rowPitch": 160,
            "hostInstanceId": "host-1",
            "hostGeneration": 2,
        },
        "capturedAtMonotonicMs": 100,
        "capturedAtUtc": "2026-08-11T00:00:00.000Z",
        "frozenAtMonotonicMs": 101,
        "source": "test",
        "targetWindow": {
            "hwnd": 42,
            "processId": 7,
            "processName": "demo.exe",
            "title": "Demo",
        },
        "surfaceBoundsPx": [0, 0, 40, 30],
        "displayId": "display-1",
        "scaleFactor": 1,
        "gesture": {
            "coordinateSpace": "physical_screen_pixels",
            "strokes": [
                {"points": [{"x": 5, "y": 5, "t": 0}, {"x": 25, "y": 20, "t": 10}]}
            ],
        },
        "overlayExcluded": False,
        "freezeLatencyMs": 1,
    }
    ready = {
        "schemaVersion": 1,
        "frameLeaseId": "frame-v2",
        "frozenArtifactId": frozen_id,
        "artifact": {
            "path": str(ready_path.resolve()),
            "mimeType": "image/png",
            "width": 40,
            "height": 30,
        },
        "contentHash": f"sha256:{digest}",
        "materializedAtUtc": "2026-08-11T00:00:00.050Z",
        "materializationLatencyMs": 46,
    }
    return lease, ready


def test_bridge_consumes_v2_lease_with_artifact_ready_and_never_recaptures(
    tmp_path: Path,
) -> None:
    ready = tmp_path / "ready.png"
    Image.new("RGB", (40, 30), "green").save(ready)
    lease, artifact_ready = _lease_v2(ready)
    calls = []
    clock = RecordingClock()

    result = capture_snapshot(
        windows=[],
        gesture=lease["gesture"],
        frame_lease=lease,
        frame_artifact_ready=artifact_ready,
        visual_capture=lambda *_args, **_kwargs: calls.append("late-capture"),
        allow_visual_fallback=True,
        clock=clock,
    )

    assert result["ok"] is True
    snapshot = result["selectionSnapshot"]
    assert snapshot["capture_path"] == str(ready.resolve())
    assert snapshot["capture_bbox"] == [0, 0, 40, 30]
    assert snapshot["frame_lease"]["schemaVersion"] == 2
    assert snapshot["capture_attestation"]["usedBackend"] == "test"
    assert calls == []
    assert clock.phases.index("pixels_frozen") < clock.phases.index("structured_read")


def test_v2_lease_without_artifact_ready_fails_closed(tmp_path: Path) -> None:
    ready = tmp_path / "ready.png"
    Image.new("RGB", (40, 30), "green").save(ready)
    lease, _ = _lease_v2(ready)
    calls = []

    result = capture_snapshot(
        windows=[],
        gesture=lease["gesture"],
        frame_lease=lease,
        visual_capture=lambda *_args, **_kwargs: calls.append("late-capture"),
    )

    assert result["ok"] is False
    assert result["error"] == "invalid_frame_lease"
    assert calls == []


def test_v2_artifact_ready_hash_mismatch_fails_closed(tmp_path: Path) -> None:
    ready = tmp_path / "ready.png"
    Image.new("RGB", (40, 30), "green").save(ready)
    lease, artifact_ready = _lease_v2(ready)
    artifact_ready["contentHash"] = "sha256:" + "0" * 64
    calls = []

    result = capture_snapshot(
        windows=[],
        gesture=lease["gesture"],
        frame_lease=lease,
        frame_artifact_ready=artifact_ready,
        visual_capture=lambda *_args, **_kwargs: calls.append("late-capture"),
    )

    assert result["ok"] is False
    assert result["error"] == "invalid_frame_lease"
    assert calls == []
