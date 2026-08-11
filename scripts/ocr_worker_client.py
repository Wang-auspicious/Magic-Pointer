"""Shared client for the resident OCR worker (RapidOCR over a local TCP port).

Extracted from `scripts/selection_bridge.py` so the perception broker and the
command bridge speak the same wire protocol. Semantics are unchanged:

- `ocr_worker_request` returns:
  - `(blocks, engine)` on success;
  - `OCR_RESULT_BUSY` when the worker is busy (busy != "no text");
  - `OCR_RESULT_UNAVAILABLE` on connect/timeout failure;
  - `None` when no usable result exists.
"""

from __future__ import annotations

import json
import socket
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]

OCR_WORKER_PORT_FILE = ROOT / "data" / "runtime" / "ocr_worker.port"
OCR_WORKER_SCRIPT = ROOT / "scripts" / "ocr_resident_worker.py"

OCR_RESULT_BUSY = "__ocr_busy__"
OCR_RESULT_UNAVAILABLE = "__ocr_unavailable__"

# Backwards-compatible private aliases for the old bridge module.
_OCR_BUSY = OCR_RESULT_BUSY
_OCR_UNAVAILABLE = OCR_RESULT_UNAVAILABLE


def ocr_worker_connect(timeout: float = 3.0) -> socket.socket | None:
    """Connect to the resident worker's port file; returns None on failure."""
    import time

    deadline = time.time() + timeout
    while time.time() < deadline:
        if not OCR_WORKER_PORT_FILE.is_file():
            time.sleep(0.2)
            continue
        try:
            meta = json.loads(OCR_WORKER_PORT_FILE.read_text(encoding="utf-8"))
            port = int(meta.get("port") or 0)
            if port > 0:
                return socket.create_connection(("127.0.0.1", port), timeout=2.0)
        except Exception:
            # The worker may still be writing its port file (or just starting
            # to accept); never delete it here, just retry on the next tick.
            time.sleep(0.2)
    return None


def spawn_ocr_worker() -> None:
    """Best-effort spawn of the resident worker (idempotent by its own lock)."""
    try:
        subprocess.Popen(
            [sys.executable, str(OCR_WORKER_SCRIPT)],
            cwd=str(ROOT),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except Exception:
        pass


def ocr_worker_request(
    capture_path: str | Path,
    *,
    strokes_local: list[list[tuple[int, int]]] | None = None,
    selection_local: list[int] | None = None,
    timeout: float = 10.0,
) -> tuple[list[dict[str, Any]], str] | None | str:
    """Ask the resident OCR worker about one capture.

    Returns (blocks, engine) on success, OCR_RESULT_BUSY when the worker is
    busy, OCR_RESULT_UNAVAILABLE on failure, or None with no usable result.
    """
    sock = ocr_worker_connect(timeout=2.0)
    if sock is None:
        spawn_ocr_worker()
        sock = ocr_worker_connect(timeout=15.0)
    if sock is None:
        return None
    try:
        request = {
            "id": 1,
            "path": str(capture_path),
            "strokes_local": [list(stroke) for stroke in (strokes_local or [])],
            "selection_bbox_local": selection_local,
        }
        sock.sendall((json.dumps(request, ensure_ascii=False) + "\n").encode("utf-8"))
        sock.settimeout(timeout)
        buffer = b""
        while b"\n" not in buffer:
            chunk = sock.recv(65536)
            if not chunk:
                break
            buffer += chunk
            if len(buffer) > 4 * 1024 * 1024:
                # A misbehaving worker must not OOM the caller; treat the
                # oversized reply as an unavailable worker.
                raise RuntimeError("ocr worker response too large")
        line = buffer.split(b"\n", 1)[0].strip()
        response = json.loads(line.decode("utf-8"))
        if response.get("ok") is True and response.get("blocks") is not None:
            return list(response["blocks"]), str(response.get("engine") or "rapidocr-onnx")
        if response.get("error") == "worker_busy":
            # busy != no text; callers must not cache an empty result.
            return OCR_RESULT_BUSY
        return None
    except Exception:
        # A connected resident that missed its budget must not trigger a second
        # cold RapidOCR instance in this short-lived bridge process. That doubled
        # CPU/memory and turned one slow request into a minute-long queue.
        return OCR_RESULT_UNAVAILABLE
    finally:
        try:
            sock.close()
        except Exception:
            pass


def sort_blocks_reading_order(blocks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Top-to-bottom, then left-to-right, using a row bucket so lines on the
    same visual row keep their horizontal order instead of jumping around."""
    return sorted(
        blocks,
        key=lambda block: (
            round(int(block.get("rect")[1]) / 22.0)
            if isinstance(block.get("rect"), (list, tuple)) and len(block.get("rect")) == 4
            else 0,
            block.get("rect")[0]
            if isinstance(block.get("rect"), (list, tuple)) and len(block.get("rect")) == 4
            else 0,
        ),
    )


def ocr_blocks_to_text(blocks: list[dict[str, Any]]) -> str:
    """Join horizontally split detection boxes as one visual text row."""
    rows: list[dict[str, Any]] = []
    for block in sort_blocks_reading_order(blocks):
        text = str(block.get("text") or "").strip()
        if not text:
            continue
        rect = block.get("rect")
        if not isinstance(rect, (list, tuple)) or len(rect) != 4:
            rows.append({"center": None, "height": 0.0, "parts": [text]})
            continue
        try:
            center = float(rect[1]) + float(rect[3]) / 2.0
            height = float(rect[3])
        except (TypeError, ValueError):
            rows.append({"center": None, "height": 0.0, "parts": [text]})
            continue
        row = next((
            candidate for candidate in reversed(rows)
            if candidate["center"] is not None
            and abs(float(candidate["center"]) - center)
            <= max(8.0, min(float(candidate["height"]), height) * 0.5)
        ), None)
        if row is None:
            rows.append({"center": center, "height": height, "parts": [text]})
        else:
            row["parts"].append(text)
            count = len(row["parts"])
            row["center"] = (float(row["center"]) * (count - 1) + center) / count
            row["height"] = max(float(row["height"]), height)
    return "\n".join(" ".join(row["parts"]) for row in rows if row["parts"])
