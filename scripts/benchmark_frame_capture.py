"""Headless benchmark for the current FrameLease capture backend."""

from __future__ import annotations

import argparse
from collections import Counter
import ctypes
import json
from pathlib import Path
import statistics
import time
from typing import Any
import sys

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.frame_capture_worker import FrameCaptureService, PillowDisplayCaptureBackend


def _percentile(values: list[float], quantile: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    position = (len(ordered) - 1) * quantile
    lower = int(position)
    upper = min(len(ordered) - 1, lower + 1)
    fraction = position - lower
    return round(ordered[lower] + (ordered[upper] - ordered[lower]) * fraction, 3)


def _distribution(values: list[float]) -> dict[str, float | None]:
    return {
        "p50Ms": _percentile(values, 0.5),
        "p95Ms": _percentile(values, 0.95),
        "maxMs": round(max(values), 3) if values else None,
    }


def format_benchmark_report(
    *,
    rounds: list[dict[str, Any]],
    backend: str,
    frame_dimensions: list[int] | None,
    process_reuse_count: int,
) -> dict[str, Any]:
    successful = [float(item["latencyMs"]) for item in rounds if item.get("ok") is True]
    errors = Counter(str(item.get("error") or "unknown") for item in rounds if item.get("ok") is not True)
    total = len(rounds)
    return {
        "rounds": total,
        "successes": len(successful),
        "successRate": round(len(successful) / total, 6) if total else 0.0,
        "errors": dict(sorted(errors.items())),
        "backend": backend,
        "frameDimensions": list(frame_dimensions) if frame_dimensions else None,
        "processReuseCount": process_reuse_count,
        "coldMs": round(successful[0], 3) if successful else None,
        "warm": _distribution(successful[1:]),
        "all": _distribution(successful),
        "samples": rounds,
    }


def _virtual_screen_bounds() -> tuple[int, int, int, int]:
    if hasattr(ctypes, "windll"):
        user32 = ctypes.windll.user32
        left = int(user32.GetSystemMetrics(76))
        top = int(user32.GetSystemMetrics(77))
        width = int(user32.GetSystemMetrics(78))
        height = int(user32.GetSystemMetrics(79))
        if width > 0 and height > 0:
            return left, top, left + width, top + height
    return 0, 0, 1920, 1080


def run_benchmark(
    *,
    round_count: int,
    bbox: tuple[int, int, int, int],
    output_root: Path,
) -> dict[str, Any]:
    backend = PillowDisplayCaptureBackend()
    service = FrameCaptureService(
        backend=backend,
        output_root=output_root,
        capture_interval_seconds=0.005,
        ring_size=6,
    )
    samples: list[dict[str, Any]] = []
    dimensions: list[int] | None = None
    try:
        for index in range(round_count):
            epoch_id = f"benchmark-{index}"
            started = time.perf_counter()
            arm = service.handle({
                "id": f"arm-{index}",
                "method": "arm",
                "params": {
                    "epochId": epoch_id,
                    "targetWindow": {
                        "hwnd": 0,
                        "processId": 0,
                        "processName": "benchmark",
                        "title": "FrameLease benchmark",
                    },
                    "surfaceBoundsPx": list(bbox),
                    "displayId": "virtual-screen",
                    "scaleFactor": 1,
                    "overlayExcluded": False,
                },
            })
            if "error" in arm:
                samples.append({"ok": False, "error": arm["error"]["code"]})
                continue
            ready_deadline = time.monotonic() + 1.0
            while service.buffered_frame_count < 1 and time.monotonic() < ready_deadline:
                time.sleep(0.002)
            if service.buffered_frame_count < 1:
                samples.append({
                    "ok": False,
                    "error": "first_frame_timeout",
                    "latencyMs": round((time.perf_counter() - started) * 1000, 3),
                })
                service.handle({
                    "id": f"cancel-{index}",
                    "method": "cancel",
                    "params": {"epochId": epoch_id},
                })
                continue
            pointerup_utc_ms = time.time() * 1000
            commit = service.handle({
                "id": f"commit-{index}",
                "method": "commit",
                "params": {
                    "epochId": epoch_id,
                    "committedAtMonotonicMs": time.monotonic() * 1000,
                    "committedAtUtcMs": pointerup_utc_ms,
                    "gesture": {
                        "coordinateSpace": "physical_screen_pixels",
                        "strokes": [],
                    },
                },
            })
            latency_ms = (time.perf_counter() - started) * 1000
            if "error" in commit:
                samples.append({
                    "ok": False,
                    "error": commit["error"]["code"],
                    "latencyMs": round(latency_ms, 3),
                })
                service.handle({
                    "id": f"cancel-{index}",
                    "method": "cancel",
                    "params": {"epochId": epoch_id},
                })
                continue
            lease = commit["result"]
            artifact = Path(lease["localArtifact"]["path"])
            if not artifact.is_file():
                samples.append({"ok": False, "error": "artifact_missing", "latencyMs": round(latency_ms, 3)})
                continue
            dimensions = [lease["localArtifact"]["width"], lease["localArtifact"]["height"]]
            samples.append({
                "ok": True,
                "latencyMs": round(latency_ms, 3),
                "captureLatencyMs": lease["captureLatencyMs"],
                "frameLeaseId": lease["frameLeaseId"],
            })
    finally:
        service.close()
    return format_benchmark_report(
        rounds=samples,
        backend=backend.source,
        frame_dimensions=dimensions,
        process_reuse_count=1,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rounds", type=int, default=20)
    parser.add_argument("--bbox", nargs=4, type=int)
    parser.add_argument("--output-root", default="data/runtime/frame-benchmark")
    args = parser.parse_args()
    if args.rounds < 1:
        parser.error("--rounds must be >= 1")
    bbox = tuple(args.bbox) if args.bbox else _virtual_screen_bounds()
    report = run_benchmark(
        round_count=args.rounds,
        bbox=bbox,
        output_root=Path(args.output_root).resolve(),
    )
    print(json.dumps(report, ensure_ascii=False, separators=(",", ":")))
    print(
        f"backend={report['backend']} successes={report['successes']}/{report['rounds']} "
        f"cold={report['coldMs']}ms warm_p50={report['warm']['p50Ms']}ms "
        f"p95={report['all']['p95Ms']}ms max={report['all']['maxMs']}ms "
        f"reuse={report['processReuseCount']}"
    )
    return 0 if report["successes"] == report["rounds"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
