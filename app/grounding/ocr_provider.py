"""OCR evidence provider for the perception broker.

Wraps the resident OCR worker client into an `EvidenceProvider` so OCR runs
concurrently with DOM/COM/UIA instead of only after structured layers fail.
"""

from __future__ import annotations

from typing import Any

from app.adapters.base import AdapterReadContext
from app.grounding.perception_broker import EvidenceProvider
from scripts.ocr_worker_client import (
    OCR_RESULT_BUSY,
    OCR_RESULT_UNAVAILABLE,
    ocr_blocks_to_text,
    ocr_worker_request,
)

JsonDict = dict[str, Any]


class _OcrAdapter:
    """Adapter-shaped wrapper: no match_window (the broker adds it directly)."""

    name = "ocr"
    perception_layer = "ocr"

    def __init__(self, client: Any, capture_path: str) -> None:
        self._client = client
        self._capture_path = capture_path

    def read_context(self, window: JsonDict, **kwargs: Any) -> AdapterReadContext:
        strokes_local = kwargs.get("strokes_local")
        selection_local = kwargs.get("selection_local")
        try:
            result = self._client(
                self._capture_path,
                strokes_local=strokes_local,
                selection_local=selection_local,
                timeout=float(kwargs.get("ocr_timeout_s", 2.5)),
            )
        except Exception as exc:  # noqa: BLE001 - a broken worker must not kill perception
            return AdapterReadContext(
                adapter=self.name,
                app=str(window.get("title") or ""),
                window=dict(window),
                error=f"ocr_client_exception: {type(exc).__name__}: {exc}",
            )
        if result == OCR_RESULT_BUSY:
            return AdapterReadContext(
                adapter=self.name,
                app=str(window.get("title") or ""),
                window=dict(window),
                error="ocr_worker_busy",
            )
        if result == OCR_RESULT_UNAVAILABLE:
            return AdapterReadContext(
                adapter=self.name,
                app=str(window.get("title") or ""),
                window=dict(window),
                error="ocr_worker_unavailable",
            )
        if not result:
            return AdapterReadContext(
                adapter=self.name,
                app=str(window.get("title") or ""),
                window=dict(window),
                content=None,
                method="ocr:resident-worker",
            )
        blocks, engine = result
        text = ocr_blocks_to_text(blocks)
        rects = []
        for block in blocks:
            rect = block.get("rect")
            if isinstance(rect, (list, tuple)) and len(rect) == 4:
                try:
                    rects.append([int(value) for value in rect])
                except (TypeError, ValueError):
                    continue
        return AdapterReadContext(
            adapter=self.name,
            app=str(window.get("title") or ""),
            window=dict(window),
            content=text or None,
            label=f"ocr({engine})",
            method="ocr:resident-worker",
            artifacts={
                # Deliberately no raw `blocks`: a full-surface OCR can hold
                # hundreds of boxes that would blow up the model prompt.
                "engine": engine,
                "block_count": len(blocks),
                "selection_rectangles": rects,
            },
        )


class OcrProvider:
    """Builds one OCR evidence provider per capture path."""

    layer = "ocr"
    priority = 12
    max_ms = 2500.0

    def __init__(
        self,
        client: Any = ocr_worker_request,
        layer: str = "ocr",
        max_ms: float = 2500.0,
    ) -> None:
        self._client = client
        self.layer = layer
        self.max_ms = float(max_ms)

    def for_capture(self, capture_path: str) -> EvidenceProvider:
        return EvidenceProvider(
            adapter=_OcrAdapter(self._client, capture_path),
            layer=self.layer,
            priority=self.priority,
            max_ms=self.max_ms,
        )


def memoizing_ocr_client(client: Any = ocr_worker_request, cache_size: int = 4):
    """Wrap an OCR client so one snapshot never OCRs the same capture twice.

    The gesture path reads the same frozen frame once per region probe and
    again per sampled point; without this cache that is up to ten identical
    worker requests. The key includes the focus geometry so different strokes
    on the same capture still re-run.
    """

    cache: dict[tuple[str, tuple, tuple], Any] = {}
    order: list[tuple[str, tuple, tuple]] = []

    def key_for(capture_path: str, strokes_local, selection_local) -> tuple[str, tuple, tuple]:
        strokes = tuple(
            tuple(tuple(point) for point in stroke) for stroke in (strokes_local or [])
        )
        selection = tuple(selection_local) if selection_local else ()
        return str(capture_path), strokes, selection

    def memoized(capture_path: str, **kwargs: Any) -> Any:
        key = key_for(capture_path, kwargs.get("strokes_local"), kwargs.get("selection_local"))
        if key in cache:
            order.remove(key)
            order.append(key)
            return cache[key]
        result = client(capture_path, **kwargs)
        if isinstance(result, tuple):
            # Only successful (blocks, engine) results are stable facts. A
            # busy/unavailable worker can become healthy within the same
            # snapshot; caching those sentinels would starve the evidence.
            cache[key] = result
            order.append(key)
            while len(order) > cache_size:
                oldest = order.pop(0)
                cache.pop(oldest, None)
        return result

    return memoized
