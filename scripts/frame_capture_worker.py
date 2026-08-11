"""Idle resident frame capture worker with a bounded JSONL protocol."""

from __future__ import annotations

import argparse
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import sys
import threading
import time
from typing import Any, Callable, Protocol, TextIO
from uuid import uuid4

from PIL import Image, ImageGrab

try:
    from scripts.frame_lease import FrameLeaseError, normalize_frame_lease
except ModuleNotFoundError:  # Direct script execution places scripts/ on sys.path.
    from frame_lease import FrameLeaseError, normalize_frame_lease


MAX_LINE_CHARS = 64 * 1024


class CaptureBackend(Protocol):
    source: str

    def capture(self, bbox_ltrb: tuple[int, int, int, int]) -> Image.Image: ...


class CaptureWorkerError(RuntimeError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class PillowDisplayCaptureBackend:
    """Swappable first backend; intentionally reported as a GDI fallback."""

    source = "gdi-fallback"

    def capture(self, bbox_ltrb: tuple[int, int, int, int]) -> Image.Image:
        return ImageGrab.grab(bbox=bbox_ltrb, all_screens=True).convert("RGB")


class TestCaptureBackend:
    source = "test"

    def __init__(self) -> None:
        self._counter = 0

    def capture(self, bbox_ltrb: tuple[int, int, int, int]) -> Image.Image:
        self._counter += 1
        width = max(1, min(64, bbox_ltrb[2] - bbox_ltrb[0]))
        height = max(1, min(64, bbox_ltrb[3] - bbox_ltrb[1]))
        color = (self._counter % 256, 20, 40)
        return Image.new("RGB", (width, height), color)


@dataclass
class _BufferedFrame:
    captured_at_monotonic_ms: float
    captured_at_utc_ms: float
    image: Image.Image


@dataclass(frozen=True)
class _ArmedEpoch:
    epoch_id: str
    target_window: dict[str, Any]
    surface_bounds_px: tuple[int, int, int, int]
    display_id: str
    scale_factor: float
    overlay_excluded_requested: bool


class FrameCaptureService:
    """Owns at most one short capture epoch and stays inert while unarmed."""

    def __init__(
        self,
        *,
        backend: CaptureBackend,
        output_root: Path,
        clock: Callable[[], float] | None = None,
        wall_clock: Callable[[], float] | None = None,
        capture_interval_seconds: float | None = 1 / 60,
        ring_size: int = 4,
    ) -> None:
        if ring_size < 1:
            raise ValueError("ring_size must be >= 1")
        if capture_interval_seconds is not None and capture_interval_seconds <= 0:
            raise ValueError("capture_interval_seconds must be positive or None")
        self.backend = backend
        self.output_root = Path(output_root).resolve()
        self.clock = clock or (lambda: time.monotonic() * 1000)
        self.wall_clock = wall_clock or (lambda: time.time() * 1000)
        self.capture_interval_seconds = capture_interval_seconds
        self.ring_size = ring_size
        self._lock = threading.RLock()
        self._frames: deque[_BufferedFrame] = deque()
        self._active: _ArmedEpoch | None = None
        self._capture_stop = threading.Event()
        self._capture_thread: threading.Thread | None = None
        self._closed = False

    @property
    def active_epoch_id(self) -> str | None:
        with self._lock:
            return self._active.epoch_id if self._active else None

    @property
    def buffered_frame_count(self) -> int:
        with self._lock:
            return len(self._frames)

    def handle(self, request: dict[str, Any]) -> dict[str, Any]:
        request_id = request.get("id") if isinstance(request, dict) else None
        try:
            if not isinstance(request, dict):
                raise CaptureWorkerError("invalid_request", "request must be an object")
            method = request.get("method")
            params = request.get("params", {})
            if not isinstance(params, dict):
                raise CaptureWorkerError("invalid_params", "params must be an object")
            if method == "ping":
                result: Any = {"ok": True, "source": self.backend.source}
            elif method == "arm":
                result = self._arm(params)
            elif method == "commit":
                result = self._commit(params)
            elif method == "cancel":
                result = self._cancel(params)
            elif method == "shutdown":
                self.close()
                result = {"shutdown": True}
            else:
                raise CaptureWorkerError("method_not_found", f"unsupported method: {method}")
            return {"id": request_id, "result": result}
        except CaptureWorkerError as exc:
            return {"id": request_id, "error": {"code": exc.code, "message": str(exc)}}
        except FrameLeaseError as exc:
            return {
                "id": request_id,
                "error": {"code": "invalid_frame_lease", "message": str(exc)},
            }
        except Exception as exc:
            return {
                "id": request_id,
                "error": {"code": "internal_error", "message": f"{type(exc).__name__}: {exc}"},
            }

    def _arm(self, params: dict[str, Any]) -> dict[str, Any]:
        epoch = _normalize_arm_params(params)
        old_thread: threading.Thread | None
        with self._lock:
            self._ensure_open()
            old_thread = self._stop_active_locked()
            self._active = epoch
            self._capture_stop = threading.Event()
            if self.capture_interval_seconds is None:
                self._capture_thread = None
            else:
                self._capture_thread = threading.Thread(
                    target=self._capture_loop,
                    args=(epoch.epoch_id, self._capture_stop),
                    name="magic-pointer-frame-capture",
                    daemon=True,
                )
                self._capture_thread.start()
        self._join_if_needed(old_thread)
        return {"armed": True, "epochId": epoch.epoch_id, "source": self.backend.source}

    def _commit(self, params: dict[str, Any]) -> dict[str, Any]:
        epoch_id = _required_string(params.get("epochId"), "epochId")
        commit_at = _finite_number(
            params.get("committedAtMonotonicMs"), "committedAtMonotonicMs", minimum=0
        )
        commit_at_utc = params.get("committedAtUtcMs")
        if commit_at_utc is not None:
            commit_at_utc = _finite_number(commit_at_utc, "committedAtUtcMs", minimum=0)
        gesture = params.get("gesture")
        selected: _BufferedFrame | None = None
        old_thread: threading.Thread | None
        with self._lock:
            self._ensure_open()
            if self._active is None:
                raise CaptureWorkerError("epoch_not_armed", "no capture epoch is armed")
            if self._active.epoch_id != epoch_id:
                raise CaptureWorkerError(
                    "stale_epoch", f"active epoch is {self._active.epoch_id}, not {epoch_id}"
                )
            epoch = self._active
            eligible = [
                frame
                for frame in self._frames
                if (
                    frame.captured_at_utc_ms <= commit_at_utc
                    if commit_at_utc is not None
                    else frame.captured_at_monotonic_ms <= commit_at
                )
            ]
            if not eligible:
                raise CaptureWorkerError(
                    "frame_unavailable", "no buffered frame exists at or before pointerup"
                )
            selected = max(eligible, key=lambda frame: frame.captured_at_monotonic_ms)
            self._frames.remove(selected)
            old_thread = self._stop_active_locked()
        self._join_if_needed(old_thread)

        try:
            return self._persist_lease(epoch, selected, gesture, commit_at, commit_at_utc)
        finally:
            selected.image.close()

    def _cancel(self, params: dict[str, Any]) -> dict[str, Any]:
        epoch_id = _required_string(params.get("epochId"), "epochId")
        old_thread: threading.Thread | None
        with self._lock:
            self._ensure_open()
            if self._active is None:
                raise CaptureWorkerError("epoch_not_armed", "no capture epoch is armed")
            if self._active.epoch_id != epoch_id:
                raise CaptureWorkerError(
                    "stale_epoch", f"active epoch is {self._active.epoch_id}, not {epoch_id}"
                )
            old_thread = self._stop_active_locked()
        self._join_if_needed(old_thread)
        return {"cancelled": True, "epochId": epoch_id}

    def capture_once_for_test(self) -> None:
        with self._lock:
            self._ensure_open()
            epoch = self._active
        if epoch is None:
            return
        image = self.backend.capture(epoch.surface_bounds_px)
        captured_at = float(self.clock())
        captured_at_utc = float(self.wall_clock())
        with self._lock:
            if self._active is None or self._active.epoch_id != epoch.epoch_id:
                image.close()
                return
            while len(self._frames) >= self.ring_size:
                self._frames.popleft().image.close()
            self._frames.append(_BufferedFrame(captured_at, captured_at_utc, image))

    def _capture_loop(self, epoch_id: str, stop: threading.Event) -> None:
        while not stop.is_set():
            with self._lock:
                if self._active is None or self._active.epoch_id != epoch_id:
                    return
            try:
                self.capture_once_for_test()
            except Exception:
                # Capture failure is reflected as frame_unavailable at commit; stdout stays protocol-only.
                pass
            if stop.wait(self.capture_interval_seconds or 0):
                return

    def _persist_lease(
        self,
        epoch: _ArmedEpoch,
        frame: _BufferedFrame,
        gesture: Any,
        commit_at: float,
        commit_at_utc: float | None,
    ) -> dict[str, Any]:
        self.output_root.mkdir(parents=True, exist_ok=True)
        lease_id = f"frame-{uuid4().hex}"
        target = self.output_root / f"{lease_id}.png"
        temporary = self.output_root / f".{lease_id}.{uuid4().hex}.tmp"
        try:
            frame.image.save(temporary, format="PNG")
            os.replace(temporary, target)
        finally:
            try:
                temporary.unlink(missing_ok=True)
            except OSError:
                pass
        digest = hashlib.sha256(target.read_bytes()).hexdigest()
        overlay_excluded = bool(
            epoch.overlay_excluded_requested and os.name == "nt"
        )
        captured_at_utc = datetime.fromtimestamp(
            frame.captured_at_utc_ms / 1000, timezone.utc
        ).isoformat(timespec="milliseconds").replace(
            "+00:00", "Z"
        )
        return normalize_frame_lease(
            {
                "schemaVersion": 1,
                "frameLeaseId": lease_id,
                "epochId": epoch.epoch_id,
                "capturedAtMonotonicMs": frame.captured_at_monotonic_ms,
                "capturedAtUtc": captured_at_utc,
                "source": self.backend.source,
                "targetWindow": epoch.target_window,
                "surfaceBoundsPx": list(epoch.surface_bounds_px),
                "displayId": epoch.display_id,
                "scaleFactor": epoch.scale_factor,
                "gesture": gesture,
                "localArtifact": {
                    "path": str(target),
                    "mimeType": "image/png",
                    "width": frame.image.width,
                    "height": frame.image.height,
                },
                "contentHash": f"sha256:{digest}",
                "overlayExcluded": overlay_excluded,
                "captureLatencyMs": max(
                    0,
                    (commit_at_utc - frame.captured_at_utc_ms)
                    if commit_at_utc is not None
                    else (commit_at - frame.captured_at_monotonic_ms),
                ),
            }
        )

    def _stop_active_locked(self) -> threading.Thread | None:
        self._capture_stop.set()
        thread = self._capture_thread
        self._capture_thread = None
        self._active = None
        while self._frames:
            self._frames.popleft().image.close()
        return thread

    @staticmethod
    def _join_if_needed(thread: threading.Thread | None) -> None:
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=1)

    def _ensure_open(self) -> None:
        if self._closed:
            raise CaptureWorkerError("worker_closed", "capture worker is closed")

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return
            thread = self._stop_active_locked()
            self._closed = True
        self._join_if_needed(thread)


def _required_string(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise CaptureWorkerError("invalid_params", f"{field} must be a non-empty string")
    return value


def _finite_number(value: Any, field: str, *, minimum: float | None = None) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise CaptureWorkerError("invalid_params", f"{field} must be a finite number")
    number = float(value)
    if not (number == number and number not in (float("inf"), float("-inf"))):
        raise CaptureWorkerError("invalid_params", f"{field} must be a finite number")
    if minimum is not None and number < minimum:
        raise CaptureWorkerError("invalid_params", f"{field} must be >= {minimum}")
    return number


def _normalize_arm_params(params: dict[str, Any]) -> _ArmedEpoch:
    epoch_id = _required_string(params.get("epochId"), "epochId")
    target_window = params.get("targetWindow")
    if not isinstance(target_window, dict):
        raise CaptureWorkerError("invalid_params", "targetWindow must be an object")
    required_window_fields = ("hwnd", "processId", "processName", "title")
    if any(field not in target_window for field in required_window_fields):
        raise CaptureWorkerError("invalid_params", "targetWindow identity is incomplete")
    bounds = params.get("surfaceBoundsPx")
    if not isinstance(bounds, list) or len(bounds) != 4:
        raise CaptureWorkerError("invalid_params", "surfaceBoundsPx must have four coordinates")
    normalized_bounds = tuple(int(_finite_number(item, "surfaceBoundsPx")) for item in bounds)
    if normalized_bounds[2] <= normalized_bounds[0] or normalized_bounds[3] <= normalized_bounds[1]:
        raise CaptureWorkerError("invalid_params", "surfaceBoundsPx must have positive area")
    scale_factor = _finite_number(params.get("scaleFactor"), "scaleFactor", minimum=0)
    if scale_factor <= 0:
        raise CaptureWorkerError("invalid_params", "scaleFactor must be > 0")
    overlay_requested = params.get("overlayExcluded", False)
    if not isinstance(overlay_requested, bool):
        raise CaptureWorkerError("invalid_params", "overlayExcluded must be a boolean")
    return _ArmedEpoch(
        epoch_id=epoch_id,
        target_window=dict(target_window),
        surface_bounds_px=normalized_bounds,
        display_id=_required_string(params.get("displayId"), "displayId"),
        scale_factor=scale_factor,
        overlay_excluded_requested=overlay_requested,
    )


def _write_response(stream: TextIO, response: dict[str, Any]) -> None:
    stream.write(json.dumps(response, ensure_ascii=False, separators=(",", ":")) + "\n")
    stream.flush()


def serve_jsonl(service: FrameCaptureService, stdin: TextIO, stdout: TextIO) -> None:
    while True:
        line = stdin.readline(MAX_LINE_CHARS + 2)
        if line == "":
            break
        if len(line) > MAX_LINE_CHARS or not line.endswith("\n"):
            while line and not line.endswith("\n"):
                line = stdin.readline(MAX_LINE_CHARS + 2)
            _write_response(
                stdout,
                {"id": None, "error": {"code": "line_too_large", "message": "request exceeds 64KiB"}},
            )
            continue
        try:
            request = json.loads(line)
        except json.JSONDecodeError as exc:
            _write_response(
                stdout,
                {"id": None, "error": {"code": "invalid_json", "message": str(exc)}},
            )
            continue
        response = service.handle(request)
        _write_response(stdout, response)
        if isinstance(request, dict) and request.get("method") == "shutdown" and "result" in response:
            break


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backend", choices=("gdi", "test"), default="gdi")
    parser.add_argument(
        "--output-root", default=str(Path("data/runtime/frame-leases").resolve())
    )
    parser.add_argument("--capture-interval-ms", type=float, default=16.0)
    parser.add_argument("--ring-size", type=int, default=4)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    backend: CaptureBackend = TestCaptureBackend() if args.backend == "test" else PillowDisplayCaptureBackend()
    service = FrameCaptureService(
        backend=backend,
        output_root=Path(args.output_root),
        capture_interval_seconds=args.capture_interval_ms / 1000,
        ring_size=args.ring_size,
    )
    try:
        serve_jsonl(service, sys.stdin, sys.stdout)
    finally:
        service.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
