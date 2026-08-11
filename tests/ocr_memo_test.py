"""Tests for the memoizing OCR client."""

from __future__ import annotations

from typing import Any

from app.grounding.ocr_provider import memoizing_ocr_client


class CountingClient:
    def __init__(self) -> None:
        self.calls: list[tuple[str, Any]] = []

    def __call__(self, capture_path: str, **kwargs: Any) -> Any:
        self.calls.append((capture_path, dict(kwargs)))
        return [{"text": "x", "rect": [0, 0, 10, 10]}], "rapidocr-onnx"


def test_same_capture_and_strokes_are_served_from_cache() -> None:
    client = CountingClient()
    memo = memoizing_ocr_client(client=client)
    strokes = [[(5, 5), (50, 50)]]
    first = memo("D:/cap.png", strokes_local=strokes)
    second = memo("D:/cap.png", strokes_local=strokes)
    assert first == second
    assert len(client.calls) == 1


def test_different_strokes_rerun() -> None:
    client = CountingClient()
    memo = memoizing_ocr_client(client=client)
    memo("D:/cap.png", strokes_local=[[(1, 1)]])
    memo("D:/cap.png", strokes_local=[[(2, 2)]])
    assert len(client.calls) == 2


def test_cache_evicts_oldest_beyond_capacity() -> None:
    client = CountingClient()
    memo = memoizing_ocr_client(client=client, cache_size=2)
    for index in range(3):
        memo(f"D:/cap{index}.png", strokes_local=[[(index, index)]])
    assert len(client.calls) == 3
    # The first entry was evicted; asking again must hit the real client.
    memo("D:/cap0.png", strokes_local=[[(0, 0)]])
    assert len(client.calls) == 4
    # The most recent two are still cached.
    memo("D:/cap2.png", strokes_local=[[(2, 2)]])
    assert len(client.calls) == 4


def test_busy_and_unavailable_results_are_not_cached() -> None:
    from scripts.ocr_worker_client import OCR_RESULT_BUSY, OCR_RESULT_UNAVAILABLE

    class FlakyClient:
        def __init__(self) -> None:
            self.calls = 0

        def __call__(self, capture_path: str, **kwargs: Any) -> Any:
            self.calls += 1
            if self.calls < 3:
                return OCR_RESULT_BUSY
            return [{"text": "x", "rect": [0, 0, 10, 10]}], "rapidocr-onnx"

    client = FlakyClient()
    memo = memoizing_ocr_client(client=client)
    strokes = [[(5, 5)]]
    first = memo("D:/cap.png", strokes_local=strokes)
    second = memo("D:/cap.png", strokes_local=strokes)
    third = memo("D:/cap.png", strokes_local=strokes)
    assert first == OCR_RESULT_BUSY
    assert second == OCR_RESULT_BUSY
    assert isinstance(third, tuple)  # success reached after busy was not cached
    assert client.calls == 3
    # The success is now cached.
    memo("D:/cap.png", strokes_local=strokes)
    assert client.calls == 3
    assert OCR_RESULT_UNAVAILABLE not in (first, second)
