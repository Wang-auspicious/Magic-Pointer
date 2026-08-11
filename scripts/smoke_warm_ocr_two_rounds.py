"""Warm-worker check: two snapshots in one process; the second must see OCR."""
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, ".")

ROOT = Path(".").resolve()

from app.adapters.registry import default_adapter_registry
from app.grounding.ocr_provider import OcrProvider, memoizing_ocr_client
from app.grounding.perception_broker import PerceptionBroker
from app.system_context import enable_dpi_awareness
from scripts.frame_capture_worker import FrameCaptureService, PillowDisplayCaptureBackend
from scripts.selection_snapshot_bridge import capture_snapshot

enable_dpi_awareness()

out_root = ROOT / "data" / "runtime" / "e2e-smoke2"
out_root.mkdir(parents=True, exist_ok=True)
ocr_proc = subprocess.Popen(
    [sys.executable, str(ROOT / "scripts" / "ocr_resident_worker.py")],
    cwd=str(ROOT),
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
)
time.sleep(6.0)  # let RapidOCR warm up


def run_once(round_no: int) -> None:
    worker = FrameCaptureService(
        backend=PillowDisplayCaptureBackend(), output_root=out_root, capture_interval_seconds=1 / 30
    )
    worker.handle({
        "id": "1",
        "method": "arm",
        "params": {
            "epochId": f"e2e-{round_no}",
            "targetWindow": {"hwnd": 0, "processId": 0, "processName": "desktop", "title": "desktop"},
            "surfaceBoundsPx": [0, 0, 3120, 2080],
            "displayId": "DISPLAY1",
            "scaleFactor": 2.0,
            "overlayExcluded": False,
            "captureIntervalMs": 33,
            "leaseTtlMs": 60000,
        },
    })
    time.sleep(0.5)
    commit = worker.handle({
        "id": "2",
        "method": "commit",
        "params": {
            "epochId": f"e2e-{round_no}",
            "committedAtMonotonicMs": time.monotonic() * 1000 + 2000,
            "committedAtUtcMs": int(time.time() * 1000) + 2000,
            "gesture": {
                "coordinateSpace": "physical_screen_pixels",
                "strokes": [{"points": [{"x": 100, "y": 100, "t": 0}, {"x": 800, "y": 600, "t": 300}]}],
            },
        },
    })
    worker.close()
    if "error" in commit:
        print(round_no, "commit failed", commit)
        return
    lease = commit["result"]
    broker = PerceptionBroker(
        registry=default_adapter_registry(),
        ocr_provider=OcrProvider(client=memoizing_ocr_client()),
    )
    started = time.monotonic()
    result = capture_snapshot(
        None,
        registry=default_adapter_registry(),
        broker=broker,
        frame_lease=lease,
        gesture=lease["gesture"],
        capture_dir=out_root / "c",
        allow_visual_fallback=True,
        default_capture_mode="local_screenshot",
        upload_screenshots=False,
        foreground_app="e2e",
    )
    elapsed = (time.monotonic() - started) * 1000
    trace = result["selectionSnapshot"]["perception_trace"]
    ocr_attempt = next((a for a in trace.get("attempts") or [] if a.get("layer") == "ocr"), None)
    status = str((ocr_attempt or {}).get("status"))
    reason = str((ocr_attempt or {}).get("reason"))
    print(f"round {round_no}: {elapsed:.0f}ms selected={trace['selectedLayer']} ocr={status} reason={reason}")


run_once(1)
run_once(2)
ocr_proc.terminate()
