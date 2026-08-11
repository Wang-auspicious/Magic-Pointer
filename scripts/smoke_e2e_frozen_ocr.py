"""Headless end-to-end: real capture worker -> frame lease -> snapshot bridge
with the real resident OCR worker (no Electron UI)."""

from __future__ import annotations

import json
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, ".")

ROOT = Path(".").resolve()
import os

os.environ.setdefault("PYTHONUTF8", "1")


def main() -> int:
    from scripts.frame_capture_worker import FrameCaptureService, PillowDisplayCaptureBackend
    from scripts.selection_snapshot_bridge import capture_snapshot
    from app.grounding.perception_broker import PerceptionBroker
    from app.grounding.ocr_provider import OcrProvider, memoizing_ocr_client
    from app.adapters.registry import default_adapter_registry
    from app.system_context import enable_dpi_awareness

    enable_dpi_awareness()

    # 1. Real capture: arm the GDI worker over the whole screen, commit one frame.
    out_root = ROOT / "data" / "runtime" / "e2e-smoke"
    out_root.mkdir(parents=True, exist_ok=True)
    worker = FrameCaptureService(
        backend=PillowDisplayCaptureBackend(),
        output_root=out_root,
        capture_interval_seconds=1 / 30,
    )
    arm = worker.handle({
        "id": "1",
        "method": "arm",
        "params": {
            "epochId": "e2e-1",
            "targetWindow": {"hwnd": 0, "processId": 0, "processName": "desktop", "title": "desktop"},
            "surfaceBoundsPx": [0, 0, 3120, 2080],
            "displayId": "DISPLAY1",
            "scaleFactor": 2.0,
            "overlayExcluded": False,
            "captureIntervalMs": 33,
            "leaseTtlMs": 60000,
        },
    })
    print("arm:", arm.get("result", arm.get("error")))
    time.sleep(0.6)
    commit = worker.handle({
        "id": "2",
        "method": "commit",
        "params": {
            "epochId": "e2e-1",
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
        print("commit failed:", commit)
        return 1
    lease = commit["result"]
    print("lease:", lease["frameLeaseId"], lease["source"], lease["localArtifact"]["path"])

    # 2. Spawn the real resident OCR worker.
    ocr_proc = subprocess.Popen(
        [sys.executable, str(ROOT / "scripts" / "ocr_resident_worker.py")],
        cwd=str(ROOT),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    time.sleep(3.0)

    # 3. Snapshot through the broker with the real OCR provider.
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
        capture_dir=out_root / "captures",
        allow_visual_fallback=True,
        default_capture_mode="local_screenshot",
        upload_screenshots=False,
        foreground_app="e2e",
    )
    elapsed = (time.monotonic() - started) * 1000
    print(f"capture_snapshot {elapsed:.0f}ms ok={result.get('ok')}")
    if not result.get("ok"):
        print("error:", result.get("error"), result.get("detail"))
        ocr_proc.terminate()
        return 1
    snapshot = result["selectionSnapshot"]
    trace = snapshot["perception_trace"]
    print("selected:", trace["selectedLayer"], trace["selectedAdapter"], "pixel:", trace["pixelFallbackUsed"])
    for attempt in trace.get("attempts") or []:
        print(
            f"  attempt {attempt['layer']:14s} {attempt['adapter']:30s} "
            f"{attempt['status']:12s} {attempt['reason']}"
        )
    context = snapshot.get("context") or {}
    content = str(context.get("content") or "")
    print("context content chars:", len(content))
    print("context preview:", content[:200].replace("\n", " | "))
    ocr_text = str((context.get("artifacts") or {}).get("supplementary_evidence") or "")
    if not ocr_text:
        ocr_text = str(context.get("supplementary_evidence") or "")
    print("supplementary chars:", len(ocr_text))
    ocr_proc.terminate()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
