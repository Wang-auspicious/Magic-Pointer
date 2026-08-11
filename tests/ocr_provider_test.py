"""Tests for the OCR evidence provider (fake client; no worker, no desktop)."""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

from app.adapters.base import AdapterReadContext
from app.grounding.ocr_provider import OcrProvider
from app.grounding.perception_broker import EvidenceProvider, PerceptionBroker
from scripts.ocr_worker_client import OCR_RESULT_BUSY, OCR_RESULT_UNAVAILABLE


@dataclass
class FakeStructuredAdapter:
    name: str
    perception_layer: str = "uia"
    content: str = "structured"
    sleep_ms: float = 0

    def read_context(self, window: dict[str, Any], **kwargs: Any) -> AdapterReadContext:
        if self.sleep_ms:
            time.sleep(self.sleep_ms / 1000)
        return AdapterReadContext(
            adapter=self.name,
            app="fake",
            content=self.content,
            method="fake:read",
        )


def _uia_provider(adapter: FakeStructuredAdapter, max_ms: float = 5000) -> EvidenceProvider:
    return EvidenceProvider(adapter=adapter, layer=adapter.perception_layer, max_ms=max_ms, priority=30)


class FakeOcrClient:
    def __init__(self, result: Any) -> None:
        self.result = result
        self.calls: list[dict[str, Any]] = []

    def __call__(self, capture_path: str, **kwargs: Any) -> Any:
        self.calls.append({"path": capture_path, **kwargs})
        return self.result


_BLOCKS = [
    {"text": "hello", "rect": [10, 10, 60, 30]},
    {"text": "world", "rect": [60, 10, 110, 30]},
    {"text": "第二行", "rect": [10, 40, 90, 60]},
]


def test_ocr_provider_returns_text_and_geometry() -> None:
    client = FakeOcrClient((list(_BLOCKS), "rapidocr-onnx"))
    provider = OcrProvider(client=client).for_capture("D:/cap.png")
    broker = PerceptionBroker()
    bundle = broker.compile({"title": "App", "hwnd": 1}, providers=[provider], deadline_ms=2000)
    assert len(bundle.evidence) == 1
    candidate = bundle.evidence[0]
    assert candidate.status == "succeeded"
    assert candidate.layer == "ocr"
    assert candidate.content == "hello world\n第二行"
    assert candidate.geometry == [[10, 10, 60, 30], [60, 10, 110, 30], [10, 40, 90, 60]]
    assert candidate.selected is True
    assert bundle.fused_context and "hello world" in bundle.fused_context
    assert client.calls[0]["path"] == "D:/cap.png"
    assert client.calls[0]["timeout"] == 2.5


def test_ocr_provider_marks_busy_without_content() -> None:
    client = FakeOcrClient(OCR_RESULT_BUSY)
    provider = OcrProvider(client=client).for_capture("D:/cap.png")
    bundle = PerceptionBroker().compile({"hwnd": 1}, providers=[provider], deadline_ms=2000)
    candidate = bundle.evidence[0]
    assert candidate.status == "error"
    assert "busy" in str(candidate.context.error or "")


def test_ocr_provider_marks_unavailable_without_content() -> None:
    client = FakeOcrClient(OCR_RESULT_UNAVAILABLE)
    provider = OcrProvider(client=client).for_capture("D:/cap.png")
    bundle = PerceptionBroker().compile({"hwnd": 1}, providers=[provider], deadline_ms=2000)
    assert bundle.evidence[0].status == "error"
    assert "unavailable" in str(bundle.evidence[0].context.error or "")


def test_ocr_provider_handles_client_exception() -> None:
    def broken(*_args: Any, **_kwargs: Any) -> Any:
        raise ConnectionError("refused")

    provider = OcrProvider(client=broken).for_capture("D:/cap.png")
    bundle = PerceptionBroker().compile({"hwnd": 1}, providers=[provider], deadline_ms=2000)
    candidate = bundle.evidence[0]
    assert candidate.status == "error"
    assert "ConnectionError" in str(candidate.context.error or "")


def test_ocr_runs_concurrently_with_uia_in_broker() -> None:
    client = FakeOcrClient((list(_BLOCKS), "rapidocr-onnx"))
    ocr = OcrProvider(client=client).for_capture("D:/cap.png")
    slow_uia = _uia_provider(FakeStructuredAdapter(name="uia1", sleep_ms=200))
    broker = PerceptionBroker()
    started = time.monotonic()
    bundle = broker.compile(
        {"hwnd": 1},
        providers=[slow_uia, ocr],
        deadline_ms=3000,
        strokes_local=[[(5, 5), (50, 50)]],
    )
    elapsed = (time.monotonic() - started) * 1000
    assert elapsed < 350, f"providers ran serially: {elapsed:.0f}ms"
    assert len(bundle.evidence) == 2
    assert client.calls and client.calls[0]["strokes_local"] == [[(5, 5), (50, 50)]]
    # UIA covers no geometry here, OCR carries rects, but layer weight decides
    # with no selection bbox; both candidates must be retained.
    assert {candidate.layer for candidate in bundle.evidence} == {"uia", "ocr"}
