"""Deterministic tests for the concurrent PerceptionBroker.

All adapters are fakes; no desktop, no OCR worker, no network is touched.
Concurrency is asserted with real short sleeps (10-40ms).
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Any

from app.adapters.base import AdapterReadContext
from app.grounding.perception_broker import (
    EvidenceCandidate,
    EvidenceProvider,
    PerceptionBroker,
    SelectionBundle,
    extract_geometry,
    provider_read,
    score_candidate,
)


@dataclass
class FakeAdapter:
    name: str
    perception_layer: str = "uia"
    behavior: str = "ok"
    content: str = "hello from uia"
    sleep_ms: float = 0
    artifacts: dict[str, Any] = field(default_factory=dict)
    raise_error: str | None = None
    cancel_after_ms: float | None = None

    def read_context(self, window: dict[str, Any], **kwargs: Any) -> AdapterReadContext:
        if self.cancel_after_ms is not None:
            event = kwargs.get("_broker_cancel")
            if event is not None:
                event.wait(self.cancel_after_ms / 1000)
                if event.is_set():
                    raise RuntimeError("cancelled")
        if self.sleep_ms:
            time.sleep(self.sleep_ms / 1000)
        if self.raise_error:
            raise RuntimeError(self.raise_error)
        if self.behavior == "empty":
            return AdapterReadContext(adapter=self.name, app="fake", content=None)
        return AdapterReadContext(
            adapter=self.name,
            app="fake",
            content=self.content,
            method="fake:read",
            artifacts=dict(self.artifacts),
        )


def _provider(adapter: FakeAdapter, layer: str | None = None, max_ms: float = 5000) -> EvidenceProvider:
    return EvidenceProvider(
        adapter=adapter,
        layer=layer or adapter.perception_layer,
        max_ms=max_ms,
        priority=30 if layer in (None, "uia") else 12,
    )


def _rects(*items: list[int]) -> dict[str, Any]:
    return {"selection_rectangles": list(items)}


# ── Task 1: provider contract / candidates / geometry ─────────────────────


def test_provider_read_returns_succeeded_candidate() -> None:
    adapter = FakeAdapter(name="uia1", artifacts=_rects([10, 20, 30, 40]))
    candidate = provider_read(_provider(adapter), {"hwnd": 1}, deadline_ms=1000)
    assert candidate.status == "succeeded"
    assert candidate.content == "hello from uia"
    assert candidate.layer == "uia"
    assert candidate.method == "fake:read"
    assert candidate.geometry == [[10, 20, 30, 40]]
    assert candidate.latency_ms >= 0


def test_provider_read_marks_empty_without_content() -> None:
    candidate = provider_read(_provider(FakeAdapter(name="e", behavior="empty")), {}, deadline_ms=1000)
    assert candidate.status == "empty"
    assert candidate.reason == "no_usable_structure"


def test_provider_read_marks_error_and_never_raises() -> None:
    candidate = provider_read(
        _provider(FakeAdapter(name="x", raise_error="boom")), {}, deadline_ms=1000
    )
    assert candidate.status == "error"
    assert candidate.reason == "adapter_exception"
    assert "boom" in str(candidate.context.error or "")


def test_provider_read_marks_timed_out_when_exceeding_deadline() -> None:
    candidate = provider_read(
        _provider(FakeAdapter(name="slow", sleep_ms=300), max_ms=5000),
        {},
        deadline_ms=50,
    )
    assert candidate.status == "timed_out"
    assert candidate.late is True


def test_geometry_extraction_tolerates_malformed_entries() -> None:
    artifacts = {
        "selection_rectangles": [[1, 2, 3, 4], "junk", None, [5, 6]],
        "region_elements": [{"rect": [7, 8, 9, 10]}, {"rect": "bad"}, {}],
    }
    geometry = extract_geometry(artifacts)
    assert geometry == [[1, 2, 3, 4], [7, 8, 9, 10]]


def test_geometry_extraction_accepts_rect_key_variants() -> None:
    geometry = extract_geometry({"region_elements": [{"rect": [1, 2, 3, 4], "text": "t"}]})
    assert geometry == [[1, 2, 3, 4]]


# ── Task 2: concurrency, deadline, cancel ─────────────────────────────────


def test_compile_runs_providers_concurrently() -> None:
    broker = PerceptionBroker(clock=time.monotonic)
    adapter_a = FakeAdapter(name="a", sleep_ms=200)
    adapter_b = FakeAdapter(name="b", sleep_ms=200)
    started = time.monotonic()
    bundle = broker.compile(
        {"hwnd": 1},
        providers=[_provider(adapter_a), _provider(adapter_b)],
        deadline_ms=3000,
    )
    elapsed = (time.monotonic() - started) * 1000
    assert elapsed < 350, f"providers ran serially: {elapsed:.0f}ms"
    assert len(bundle.evidence) == 2
    assert all(c.status == "succeeded" for c in bundle.evidence)


def test_compile_marks_hanging_provider_timed_out() -> None:
    broker = PerceptionBroker(clock=time.monotonic)
    bundle = broker.compile(
        {"hwnd": 1},
        providers=[_provider(FakeAdapter(name="hang", sleep_ms=10_000))],
        deadline_ms=120,
    )
    assert len(bundle.evidence) == 1
    candidate = bundle.evidence[0]
    assert candidate.status == "timed_out"
    assert candidate.selected is False


def test_compile_marks_cooperative_cancellation() -> None:
    broker = PerceptionBroker(clock=time.monotonic)
    cancel = threading.Event()

    def set_cancel() -> None:
        time.sleep(0.02)
        cancel.set()

    setter = threading.Thread(target=set_cancel, daemon=True)
    setter.start()
    bundle = broker.compile(
        {"hwnd": 1},
        providers=[_provider(FakeAdapter(name="coop", cancel_after_ms=30))],
        deadline_ms=1000,
        cancel_event=cancel,
    )
    assert len(bundle.evidence) == 1
    assert bundle.evidence[0].status == "cancelled"


def test_compile_with_zero_providers_is_empty_with_reason() -> None:
    bundle = PerceptionBroker(clock=time.monotonic).compile({"hwnd": 1}, providers=[], deadline_ms=100)
    assert bundle.evidence == []
    assert bundle.trace["fallbackReason"] == "no_matching_adapter"


def test_compile_with_expired_deadline_skips_everything() -> None:
    broker = PerceptionBroker(clock=time.monotonic)
    bundle = broker.compile(
        {"hwnd": 1},
        providers=[_provider(FakeAdapter(name="a"))],
        deadline_ms=0,
    )
    assert all(c.status == "skipped" for c in bundle.evidence)
    assert bundle.trace["fallbackReason"] == "deadline_elapsed"


# ── Task 3: fusion scoring ────────────────────────────────────────────────


def _candidate(
    layer: str,
    name: str,
    status: str = "succeeded",
    content: str = "text",
    geometry: list[list[int]] | None = None,
    late: bool = False,
) -> EvidenceCandidate:
    return EvidenceCandidate(
        provider=name,
        layer=layer,
        method="m",
        status=status,
        reason="r",
        content=content,
        geometry=list(geometry) if geometry else [],
        late=late,
        context=AdapterReadContext(adapter=name, app="fake", content=content),
    )


def test_uia_wins_over_ocr_when_both_succeed_and_cover_selection() -> None:
    uia = _candidate("uia", "uia1", content="structured text", geometry=[[0, 0, 100, 100]])
    ocr = _candidate("ocr", "ocr1", content="pixel text", geometry=[[0, 0, 100, 100]])
    selection_bbox = [0, 0, 100, 100]
    uia_score = score_candidate(uia, selection_bbox=selection_bbox)
    ocr_score = score_candidate(ocr, selection_bbox=selection_bbox)
    assert uia_score > ocr_score


def test_ocr_wins_when_uia_is_empty() -> None:
    uia = _candidate("uia", "uia1", status="empty")
    ocr = _candidate("ocr", "ocr1", content="pixel text")
    uia_score = score_candidate(uia, selection_bbox=None)
    ocr_score = score_candidate(ocr, selection_bbox=None)
    assert ocr_score > uia_score


def test_late_and_error_candidates_never_win() -> None:
    good = _candidate("ocr", "ocr1", content="real")
    late = _candidate("uia", "uia1", content="stale", late=True)
    errored = _candidate("dom", "dom1", status="error")
    assert score_candidate(late, selection_bbox=None) < score_candidate(good, selection_bbox=None)
    assert score_candidate(errored, selection_bbox=None) < score_candidate(good, selection_bbox=None)


def test_geometry_coverage_raises_score() -> None:
    covered = _candidate("ocr", "ocr1", content="a", geometry=[[0, 0, 100, 100]])
    uncovered = _candidate("ocr", "ocr2", content="a", geometry=[[500, 500, 10, 10]])
    selection_bbox = [0, 0, 100, 100]
    assert score_candidate(covered, selection_bbox=selection_bbox) > score_candidate(
        uncovered, selection_bbox=selection_bbox
    )


def test_compile_selects_highest_score_and_keeps_all_candidates() -> None:
    broker = PerceptionBroker(clock=time.monotonic)
    uia = FakeAdapter(name="uia1", content="structured text", artifacts=_rects([0, 0, 100, 100]))
    ocr = FakeAdapter(name="ocr1", content="pixel text", artifacts=_rects([0, 0, 100, 100]))
    bundle = broker.compile(
        {"hwnd": 1},
        providers=[_provider(ocr, layer="ocr", max_ms=1000), _provider(uia, layer="uia", max_ms=1000)],
        selection_bbox=[0, 0, 100, 100],
        deadline_ms=3000,
    )
    assert len(bundle.evidence) == 2
    selected = [c for c in bundle.evidence if c.selected]
    assert len(selected) == 1
    assert selected[0].layer == "uia"
    assert bundle.selected == "uia:uia1"


# ── Task 4: bundle / fused context ────────────────────────────────────────


def test_bundle_serializes_and_fused_context_contains_primary_and_supplement() -> None:
    broker = PerceptionBroker(clock=time.monotonic)
    bundle = broker.compile(
        {"hwnd": 1},
        providers=[
            _provider(FakeAdapter(name="uia1", content="primary text", artifacts=_rects([0, 0, 100, 100])), layer="uia"),
            _provider(FakeAdapter(name="ocr1", content="supplement text"), layer="ocr", max_ms=1000),
        ],
        selection_bbox=[0, 0, 100, 100],
        deadline_ms=3000,
    )
    data = bundle.to_dict()
    assert data["schemaVersion"] == 1
    assert len(data["evidence"]) == 2
    assert "primary text" in (data["fused_context"] or "")
    assert "supplement text" in (data["fused_context"] or "")
    assert data["trace"]["selectedLayer"] == "uia"
    assert data["compiled_ms"] >= 0


def test_duplicate_layer_and_name_providers_get_unique_ids() -> None:
    broker = PerceptionBroker(registry=_DuplicateNameRegistry(), clock=time.monotonic)
    bundle = broker.compile({"hwnd": 1}, deadline_ms=1000)
    ids = [candidate.provider for candidate in bundle.evidence]
    assert len(ids) == len(set(ids)), f"provider ids collided: {ids}"
    assert len(bundle.evidence) == 2


class _DuplicateNameAdapter(FakeAdapter):
    pass


class _DuplicateNameRegistry:
    def matching_adapters(self, _window):
        return [FakeAdapter(name="same", content="one"), FakeAdapter(name="same", content="two")]


def test_fused_context_never_duplicates_the_primary_candidate() -> None:
    broker = PerceptionBroker(clock=time.monotonic)
    bundle = broker.compile(
        {"hwnd": 1},
        providers=[
            _provider(FakeAdapter(name="uia1", content="ONLY-ONCE-MARKER", artifacts=_rects([0, 0, 100, 100])), layer="uia"),
            _provider(FakeAdapter(name="ocr1", content="supplement text"), layer="ocr", max_ms=1000),
        ],
        selection_bbox=[0, 0, 100, 100],
        deadline_ms=3000,
    )
    context = bundle.fused_context or ""
    # The primary appears exactly once: in the formatted primary section, never
    # again as a "supplementary evidence" echo.
    assert context.count("ONLY-ONCE-MARKER") == 1


def test_fused_context_excludes_timed_out_and_error_candidates() -> None:
    broker = PerceptionBroker(clock=time.monotonic)
    bundle = broker.compile(
        {"hwnd": 1},
        providers=[
            _provider(FakeAdapter(name="ok1", content="good text"), layer="ocr", max_ms=1000),
            _provider(FakeAdapter(name="err1", raise_error="boom"), layer="dom", max_ms=1000),
            _provider(FakeAdapter(name="hang1", sleep_ms=10_000), layer="uia", max_ms=1000),
        ],
        deadline_ms=150,
    )
    context = bundle.fused_context or ""
    assert "good text" in context
    assert "boom" not in context
