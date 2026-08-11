from __future__ import annotations

from collections import deque
import json
from pathlib import Path
import subprocess
import sys
import time

from PIL import Image

from scripts.frame_capture_worker import FrameCaptureService


class FakeCaptureBackend:
    source = "test"

    def __init__(self, colors: list[str] | None = None) -> None:
        self.colors = deque(colors or ["red"])
        self.capture_count = 0

    def capture(self, bbox_ltrb: tuple[int, int, int, int]) -> Image.Image:
        self.capture_count += 1
        color = self.colors.popleft() if self.colors else "black"
        return Image.new("RGB", (16, 12), color)


class SequenceClock:
    def __init__(self, values: list[float]) -> None:
        self.values = deque(values)

    def __call__(self) -> float:
        if not self.values:
            raise AssertionError("test clock exhausted")
        return self.values.popleft()


def _arm_params(epoch_id: str = "epoch-1") -> dict:
    return {
        "epochId": epoch_id,
        "targetWindow": {
            "hwnd": 42,
            "processId": 7,
            "processName": "demo.exe",
            "title": "Demo",
        },
        "surfaceBoundsPx": [0, 0, 640, 480],
        "displayId": "display-1",
        "scaleFactor": 1,
        "overlayExcluded": True,
    }


def _gesture() -> dict:
    return {
        "coordinateSpace": "physical_screen_pixels",
        "strokes": [{"points": [{"x": 10, "y": 20, "t": 0}]}],
    }


def _commit_params(epoch_id: str = "epoch-1", at_ms: float = 250.0) -> dict:
    return {"epochId": epoch_id, "committedAtMonotonicMs": at_ms, "gesture": _gesture()}


def test_commit_returns_latest_frame_at_or_before_pointerup(tmp_path: Path) -> None:
    backend = FakeCaptureBackend(colors=["red", "green", "blue"])
    worker = FrameCaptureService(
        backend=backend,
        output_root=tmp_path,
        clock=SequenceClock([100.0, 200.0, 300.0]),
        capture_interval_seconds=None,
    )
    try:
        worker.handle({"id": "1", "method": "arm", "params": _arm_params()})
        worker.capture_once_for_test()
        worker.capture_once_for_test()
        worker.capture_once_for_test()
        response = worker.handle({"id": "2", "method": "commit", "params": _commit_params()})

        lease = response["result"]
        assert lease["source"] == "test"
        assert lease["capturedAtMonotonicMs"] == 200.0
        assert lease["captureLatencyMs"] == 50.0
        assert lease["surfaceBoundsPx"] == [0, 0, 640, 480]
        artifact = Path(lease["localArtifact"]["path"])
        assert artifact.parent == tmp_path.resolve()
        assert Image.open(artifact).getpixel((0, 0)) == (0, 128, 0)
    finally:
        worker.close()


def test_cross_process_utc_deadline_excludes_a_frame_captured_after_pointerup(
    tmp_path: Path,
) -> None:
    worker = FrameCaptureService(
        backend=FakeCaptureBackend(colors=["red", "blue"]),
        output_root=tmp_path,
        clock=SequenceClock([100.0, 200.0]),
        wall_clock=SequenceClock([1000.0, 3000.0]),
        capture_interval_seconds=None,
    )
    try:
        worker.handle({"id": "1", "method": "arm", "params": _arm_params()})
        worker.capture_once_for_test()
        worker.capture_once_for_test()
        params = _commit_params(at_ms=99999.0)
        params["committedAtUtcMs"] = 2000.0
        response = worker.handle({"id": "2", "method": "commit", "params": params})

        artifact = Path(response["result"]["localArtifact"]["path"])
        assert Image.open(artifact).getpixel((0, 0)) == (255, 0, 0)
        assert response["result"]["capturedAtUtc"] == "1970-01-01T00:00:01.000Z"
    finally:
        worker.close()


def test_commit_before_arm_is_a_structured_error(tmp_path: Path) -> None:
    worker = FrameCaptureService(
        backend=FakeCaptureBackend(), output_root=tmp_path, capture_interval_seconds=None
    )
    try:
        response = worker.handle(
            {"id": "1", "method": "commit", "params": _commit_params()}
        )
        assert response["id"] == "1"
        assert response["error"]["code"] == "epoch_not_armed"
    finally:
        worker.close()


def test_stale_epoch_cannot_commit_the_active_epoch(tmp_path: Path) -> None:
    worker = FrameCaptureService(
        backend=FakeCaptureBackend(),
        output_root=tmp_path,
        clock=SequenceClock([100.0]),
        capture_interval_seconds=None,
    )
    try:
        worker.handle({"id": "1", "method": "arm", "params": _arm_params("current")})
        worker.capture_once_for_test()
        response = worker.handle(
            {"id": "2", "method": "commit", "params": _commit_params("stale")}
        )
        assert response["error"]["code"] == "stale_epoch"
        assert worker.active_epoch_id == "current"
        assert worker.buffered_frame_count == 1
    finally:
        worker.close()


def test_cancel_releases_buffered_images(tmp_path: Path) -> None:
    worker = FrameCaptureService(
        backend=FakeCaptureBackend(colors=["red", "green"]),
        output_root=tmp_path,
        clock=SequenceClock([100.0, 200.0]),
        capture_interval_seconds=None,
    )
    try:
        worker.handle({"id": "1", "method": "arm", "params": _arm_params()})
        worker.capture_once_for_test()
        worker.capture_once_for_test()
        response = worker.handle(
            {"id": "2", "method": "cancel", "params": {"epochId": "epoch-1"}}
        )
        assert response["result"]["cancelled"] is True
        assert worker.active_epoch_id is None
        assert worker.buffered_frame_count == 0
        assert list(tmp_path.glob("*.png")) == []
    finally:
        worker.close()


def test_ring_is_bounded_and_commit_persists_exactly_one_frame(tmp_path: Path) -> None:
    worker = FrameCaptureService(
        backend=FakeCaptureBackend(colors=["red", "green", "blue", "yellow"]),
        output_root=tmp_path,
        clock=SequenceClock([100.0, 200.0, 300.0, 400.0]),
        capture_interval_seconds=None,
        ring_size=2,
    )
    try:
        worker.handle({"id": "1", "method": "arm", "params": _arm_params()})
        for _ in range(4):
            worker.capture_once_for_test()
        assert worker.buffered_frame_count == 2

        response = worker.handle(
            {"id": "2", "method": "commit", "params": _commit_params(at_ms=450.0)}
        )
        assert "result" in response
        assert worker.buffered_frame_count == 0
        assert len(list(tmp_path.glob("*.png"))) == 1
    finally:
        worker.close()


def test_idle_worker_never_captures(tmp_path: Path) -> None:
    backend = FakeCaptureBackend()
    worker = FrameCaptureService(
        backend=backend, output_root=tmp_path, capture_interval_seconds=0.005
    )
    try:
        time.sleep(0.03)
        assert backend.capture_count == 0
    finally:
        worker.close()


def _rpc(process: subprocess.Popen[str], request: dict) -> dict:
    assert process.stdin is not None
    assert process.stdout is not None
    process.stdin.write(json.dumps(request) + "\n")
    process.stdin.flush()
    line = process.stdout.readline()
    assert line, process.stderr.read() if process.stderr else "worker exited"
    return json.loads(line)


def test_jsonl_subprocess_reuses_one_worker_and_writes_json_only(tmp_path: Path) -> None:
    process = subprocess.Popen(
        [
            sys.executable,
            "scripts/frame_capture_worker.py",
            "--backend",
            "test",
            "--output-root",
            str(tmp_path),
            "--capture-interval-ms",
            "2",
        ],
        cwd=Path.cwd(),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    try:
        assert _rpc(process, {"id": "ping-1", "method": "ping", "params": {}}) == {
            "id": "ping-1",
            "result": {"ok": True, "source": "test"},
        }
        arm = _rpc(process, {"id": "arm-1", "method": "arm", "params": _arm_params()})
        assert arm["id"] == "arm-1"
        time.sleep(0.04)
        commit = _rpc(
            process,
            {
                "id": "commit-1",
                "method": "commit",
                "params": _commit_params(at_ms=time.monotonic() * 1000 + 1000),
            },
        )
        assert commit["id"] == "commit-1"
        assert commit["result"]["source"] == "test"
        assert Path(commit["result"]["localArtifact"]["path"]).is_file()
        shutdown = _rpc(process, {"id": "bye", "method": "shutdown", "params": {}})
        assert shutdown == {"id": "bye", "result": {"shutdown": True}}
        assert process.wait(timeout=3) == 0
        assert process.stdout.read() == ""
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=3)


def test_jsonl_transport_rejects_an_oversized_line_and_recovers(tmp_path: Path) -> None:
    process = subprocess.Popen(
        [
            sys.executable,
            "scripts/frame_capture_worker.py",
            "--backend",
            "test",
            "--output-root",
            str(tmp_path),
        ],
        cwd=Path.cwd(),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    try:
        assert process.stdin is not None
        assert process.stdout is not None
        process.stdin.write("x" * (64 * 1024 + 1) + "\n")
        process.stdin.flush()
        error = json.loads(process.stdout.readline())
        assert error["error"]["code"] == "line_too_large"
        assert _rpc(process, {"id": "still-alive", "method": "ping", "params": {}})[
            "id"
        ] == "still-alive"
        _rpc(process, {"id": "bye", "method": "shutdown", "params": {}})
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=3)
