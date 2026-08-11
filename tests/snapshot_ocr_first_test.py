"""End-to-end snapshot tests for the perception broker's OCR-first path.

The scenario mirrors the real WeChat 4.x case: no structured adapter matches
(a self-drawn window), the frozen frame is the only evidence, and the OCR
worker is the only provider that can succeed. The snapshot must select the
OCR candidate, expose its rectangles as the selection geometry, mark
pixelFallbackUsed, and include no duplicated primary text.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

from PIL import Image

from app.grounding.perception_broker import PerceptionBroker
from scripts.selection_snapshot_bridge import capture_snapshot


class _EmptyRegistry:
    def matching_adapters(self, _window):
        return []

    def matching_adapter(self, _window):
        return None


class _FakeOcrProvider:
    """Broker-shaped OCR provider that fakes the resident worker client."""

    def __init__(self, blocks, engine="rapidocr-onnx") -> None:
        self.blocks = blocks
        self.engine = engine
        self.calls = 0

    def for_capture(self, capture_path: str):
        from app.grounding.ocr_provider import OcrProvider

        def client(_path, **kwargs):
            self.calls += 1
            return list(self.blocks), self.engine

        return OcrProvider(client=client).for_capture(capture_path)


_BLOCKS = [
    {"text": "早上好，今天开例会", "rect": [120, 300, 520, 340]},
    {"text": "报告 12 点前提交", "rect": [120, 360, 460, 400]},
]


def _lease(tmp_path: Path) -> dict:
    frozen = tmp_path / "frozen.png"
    Image.new("RGB", (640, 480), "white").save(frozen)
    digest = hashlib.sha256(frozen.read_bytes()).hexdigest()
    return {
        "schemaVersion": 1,
        "frameLeaseId": "frame-wechat",
        "epochId": "epoch-1",
        "capturedAtMonotonicMs": 100,
        "capturedAtUtc": "2026-08-11T00:00:00.000Z",
        "source": "gdi-fallback",
        "targetWindow": {
            "hwnd": 77,
            "processId": 7,
            "processName": "Weixin.exe",
            "title": "微信",
        },
        "surfaceBoundsPx": [0, 0, 640, 480],
        "displayId": "display-1",
        "scaleFactor": 1,
        "gesture": {
            "coordinateSpace": "physical_screen_pixels",
            "strokes": [{"points": [{"x": 130, "y": 300, "t": 0}, {"x": 500, "y": 400, "t": 100}]}],
        },
        "localArtifact": {
            "path": str(frozen.resolve()),
            "mimeType": "image/png",
            "width": 640,
            "height": 480,
        },
        "contentHash": f"sha256:{digest}",
        "overlayExcluded": False,
        "captureLatencyMs": 4,
    }


def _window() -> dict:
    return {
        "hwnd": 77,
        "title": "微信",
        "process_name": "Weixin.exe",
        "process_id": 7,
        "class_name": "WeChatMainWndForPC",
        "bbox": [0, 0, 640, 480],
    }


def test_ocr_only_snapshot_selects_ocr_and_marks_pixel_fallback(tmp_path: Path) -> None:
    lease = _lease(tmp_path)
    ocr = _FakeOcrProvider(_BLOCKS)
    broker = PerceptionBroker(registry=_EmptyRegistry(), ocr_provider=ocr)

    result = capture_snapshot(
        [_window()],
        registry=_EmptyRegistry(),
        broker=broker,
        frame_lease=lease,
        gesture=lease["gesture"],
        capture_dir=tmp_path,
        allow_visual_fallback=True,
        default_capture_mode="local_screenshot",
        upload_screenshots=False,
        foreground_app="wechat",
    )

    assert result["ok"] is True
    snapshot = result["selectionSnapshot"]
    assert snapshot["status"] == "ready"
    assert snapshot["structured_covers_mark"] is True
    context = snapshot["context"]
    assert "早上好，今天开例会" in (context.get("content") or "")
    assert context["artifacts"]["selection_rectangles"] == [
        [120, 300, 520, 340],
        [120, 360, 460, 400],
    ]
    # The fused context must survive the AdapterReadContext.from_dict round
    # trip used by the command bridge.
    from app.adapters.base import AdapterReadContext

    round_tripped = AdapterReadContext.from_dict(context)
    assert round_tripped.artifacts["selection_rectangles"] == [
        [120, 300, 520, 340],
        [120, 360, 460, 400],
    ]
    trace = snapshot["perception_trace"]
    assert trace["selectedLayer"] == "ocr"
    assert trace["pixelFallbackUsed"] is True
    assert trace["fallbackReason"] == "structured_context_unavailable"
    assert snapshot["selection_bbox"] is not None
    assert ocr.calls >= 1


def test_ocr_only_snapshot_without_capture_path_skips_ocr(tmp_path: Path) -> None:
    lease = _lease(tmp_path)
    ocr = _FakeOcrProvider(_BLOCKS)
    broker = PerceptionBroker(registry=_EmptyRegistry(), ocr_provider=ocr)

    result = capture_snapshot(
        [_window()],
        registry=_EmptyRegistry(),
        broker=broker,
        gesture=lease["gesture"],
        capture_dir=tmp_path,
        allow_visual_fallback=False,
        default_capture_mode="local_screenshot",
        upload_screenshots=False,
        foreground_app="wechat",
    )

    assert result["ok"] is True
    trace = result["selectionSnapshot"]["perception_trace"]
    assert trace["selectedLayer"] is None
    assert ocr.calls == 0


class _FakeStructuredAdapter:
    name = "uia_text_selection"
    perception_layer = "uia"

    def match_window(self, _window):
        return True

    def read_context(self, window, **_kwargs):
        from app.adapters.base import AdapterReadContext

        return AdapterReadContext(
            adapter=self.name,
            app="browser",
            window=dict(window),
            content="Document title here",
            method="uia:region-elements",
            artifacts={"selection_rectangles": [[130, 300, 370, 100]]},
        )


class _StructuredRegistry:
    def matching_adapters(self, _window):
        return [_FakeStructuredAdapter()]


def test_structured_winner_carries_ocr_supplement_through_round_trip(tmp_path: Path) -> None:
    """UIA wins; the OCR text rides along as supplementary evidence and must
    survive the AdapterReadContext.from_dict round trip into the command
    bridge."""
    lease = _lease(tmp_path)
    ocr = _FakeOcrProvider(_BLOCKS)
    broker = PerceptionBroker(registry=_StructuredRegistry(), ocr_provider=ocr)

    result = capture_snapshot(
        [_window()],
        registry=_StructuredRegistry(),
        broker=broker,
        frame_lease=lease,
        gesture=lease["gesture"],
        capture_dir=tmp_path,
        allow_visual_fallback=True,
        default_capture_mode="local_screenshot",
        upload_screenshots=False,
        foreground_app="wechat",
    )

    assert result["ok"] is True
    snapshot = result["selectionSnapshot"]
    assert snapshot["perception_trace"]["selectedLayer"] == "uia"
    context = snapshot["context"]
    supplements = str((context.get("artifacts") or {}).get("supplementary_evidence") or "")
    assert "早上好，今天开例会" in supplements

    from app.adapters.base import AdapterReadContext

    round_tripped = AdapterReadContext.from_dict(context)
    assert "早上好，今天开例会" in str(
        (round_tripped.artifacts or {}).get("supplementary_evidence") or ""
    )
