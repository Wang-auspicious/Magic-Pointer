"""Concurrent evidence-fusion perception broker.

Every matching provider (DOM/CDP, Office COM, UIA probe, OCR worker, app
adapters) runs in parallel against one shared deadline. Each produces an
`EvidenceCandidate`; a deterministic fusion score selects the primary context
while every candidate is retained in the compiled `SelectionBundle`.

There is deliberately no "first non-empty wins" path anywhere in this module.
"""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, replace
from typing import Any, Callable

from app.adapters.base import AdapterReadContext, format_adapter_context
from app.grounding.perception_cascade import context_has_usable_structure, perception_layer

JsonDict = dict[str, Any]

PIXEL_LAYERS = frozenset({"ocr", "screen_region", "vision"})

DEFAULT_LAYER_WEIGHTS = {
    "com": 10,
    "native_app": 10,
    "dom": 20,
    "uia": 30,
    "ax": 30,
    "ocr": 12,
    "screen_region": 8,
    "vision": 5,
}

_MEANINGFUL_ARTIFACT_KEYS = frozenset({
    "accessible_name",
    "address",
    "automation_id",
    "cell",
    "control_type",
    "css_selector",
    "dom_selector",
    "element_name",
    "node",
    "object",
    "range",
    "role",
    "rows",
    "selection_rectangles",
    "value",
})

_SUPPLEMENT_SECTION_CAP = 4000
_FUSED_CONTEXT_CAP = 80_000


@dataclass(frozen=True)
class EvidenceProvider:
    adapter: Any
    layer: str
    priority: int
    max_ms: float
    enabled: bool = True
    provider_id: str | None = None

    @property
    def id(self) -> str:
        if self.provider_id:
            return self.provider_id
        return f"{self.layer}:{str(getattr(self.adapter, 'name', 'unknown'))}"


@dataclass(frozen=True)
class EvidenceCandidate:
    provider: str
    layer: str
    method: str
    status: str  # succeeded | empty | error | timed_out | cancelled | skipped
    reason: str
    content: str | None = None
    label: str | None = None
    artifacts: JsonDict = field(default_factory=dict)
    geometry: list[list[int]] = field(default_factory=list)
    context: AdapterReadContext | None = None
    started_ms: float = 0.0
    finished_ms: float = 0.0
    latency_ms: float = 0.0
    score: float = 0.0
    selected: bool = False
    late: bool = False

    def to_dict(self) -> JsonDict:
        return {
            "provider": self.provider,
            "layer": self.layer,
            "method": self.method,
            "status": self.status,
            "reason": self.reason,
            "content": self.content,
            "label": self.label,
            "artifacts": dict(self.artifacts),
            "geometry": [list(item) for item in self.geometry],
            "latencyMs": round(self.latency_ms, 1),
            "score": round(self.score, 2),
            "selected": self.selected,
            "late": self.late,
        }


def extract_geometry(artifacts: JsonDict | None) -> list[list[int]]:
    """Collect [x, y, w, h] rectangles from adapter artifacts.

    Accepts `selection_rectangles` (list of xywh lists) and `region_elements`
    (list of dicts with a `rect` key). Malformed entries are skipped.
    """
    geometry: list[list[int]] = []
    if not isinstance(artifacts, dict):
        return geometry
    rectangles = artifacts.get("selection_rectangles")
    if isinstance(rectangles, list):
        for item in rectangles:
            rect = _normalize_rect(item)
            if rect is not None:
                geometry.append(rect)
    region_elements = artifacts.get("region_elements")
    if isinstance(region_elements, list):
        for item in region_elements:
            if isinstance(item, dict):
                rect = _normalize_rect(item.get("rect"))
                if rect is not None:
                    geometry.append(rect)
    return geometry


def _normalize_rect(value: Any) -> list[int] | None:
    if not isinstance(value, (list, tuple)) or len(value) != 4:
        return None
    try:
        numbers = [int(item) for item in value]
    except (TypeError, ValueError):
        return None
    if numbers[2] < 0 or numbers[3] < 0:
        return None
    return numbers


def provider_read(
    provider: EvidenceProvider,
    window: JsonDict,
    *,
    deadline_ms: float,
    cancel_event: threading.Event | None = None,
    clock: Callable[[], float] = time.monotonic,
    **kwargs: Any,
) -> EvidenceCandidate:
    """Run one provider with a hard slice deadline. Never raises.

    The adapter runs on its own daemon thread so a hung provider cannot block
    the broker; results arriving after the slice are reported `timed_out`
    (late) and are never selectable.
    """
    started = clock()
    holder: dict[str, Any] = {}
    if cancel_event is not None:
        kwargs.setdefault("_broker_cancel", cancel_event)

    def run() -> None:
        try:
            context = provider.adapter.read_context(window, **kwargs)
            holder["context"] = context
        except Exception as exc:  # noqa: BLE001 - candidates must never raise
            holder["error"] = exc

    thread = threading.Thread(target=run, name=f"mp-perception-{provider.id}", daemon=True)
    thread.start()
    finished_in_time = _join_with_cancel(thread, max(0.0, deadline_ms) / 1000, cancel_event)
    finished = clock()
    latency_ms = max(0.0, (finished - started) * 1000)
    cancelled = cancel_event is not None and cancel_event.is_set()

    if not finished_in_time:
        return EvidenceCandidate(
            provider=provider.id,
            layer=provider.layer,
            method="unknown",
            status="cancelled" if cancelled else "timed_out",
            reason="cancelled_by_deadline" if cancelled else "provider_slice_expired",
            started_ms=started * 1000,
            finished_ms=finished * 1000,
            latency_ms=latency_ms,
            late=True,
        )

    if "error" in holder:
        status = "cancelled" if cancelled else "error"
        reason = "cancelled_by_deadline" if cancelled else "adapter_exception"
        error_message = str(holder["error"])
        context = AdapterReadContext(
            adapter=str(getattr(provider.adapter, "name", "unknown")),
            app=str(window.get("title") or ""),
            window=dict(window),
            error=error_message,
        )
        return EvidenceCandidate(
            provider=provider.id,
            layer=provider.layer,
            method="unknown",
            status=status,
            reason=reason,
            context=context,
            started_ms=started * 1000,
            finished_ms=finished * 1000,
            latency_ms=latency_ms,
        )

    context = holder["context"]
    method = str(getattr(context, "method", None) or "unknown")
    usable = context_has_usable_structure(context)
    if getattr(context, "error", None):
        return EvidenceCandidate(
            provider=provider.id,
            layer=perception_layer(provider.adapter, context),
            method=method,
            status="error",
            reason="adapter_error",
            context=context,
            started_ms=started * 1000,
            finished_ms=finished * 1000,
            latency_ms=latency_ms,
        )
    if not usable:
        return EvidenceCandidate(
            provider=provider.id,
            layer=provider.layer,
            method=method,
            status="empty",
            reason="no_usable_structure",
            context=context,
            started_ms=started * 1000,
            finished_ms=finished * 1000,
            latency_ms=latency_ms,
        )
    return EvidenceCandidate(
        provider=provider.id,
        layer=perception_layer(provider.adapter, context),
        method=method,
        status="succeeded",
        reason="structured_context_available",
        content=context.content,
        label=context.label,
        artifacts=dict(context.artifacts or {}),
        geometry=extract_geometry(context.artifacts),
        context=context,
        started_ms=started * 1000,
        finished_ms=finished * 1000,
        latency_ms=latency_ms,
    )


def _join_with_cancel(thread: threading.Thread, timeout_s: float, cancel_event: threading.Event | None) -> bool:
    if cancel_event is None:
        thread.join(timeout_s)
        return not thread.is_alive()
    deadline = time.monotonic() + max(0.0, timeout_s)
    while time.monotonic() < deadline:
        if not thread.is_alive():
            return True
        if cancel_event.wait(min(0.02, deadline - time.monotonic())):
            thread.join(0)
            return not thread.is_alive()
    return not thread.is_alive()


def _geometry_union(geometry: list[list[int]]) -> list[tuple[int, int, int, int]]:
    rects: list[tuple[int, int, int, int]] = []
    for item in geometry:
        try:
            x, y, w, h = (int(value) for value in item)
        except (TypeError, ValueError):
            continue
        if w > 0 and h > 0:
            rects.append((x, y, x + w, y + h))
    return rects


def _intersection_area(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> int:
    left = max(a[0], b[0])
    top = max(a[1], b[1])
    right = min(a[2], b[2])
    bottom = min(a[3], b[3])
    if right <= left or bottom <= top:
        return 0
    return (right - left) * (bottom - top)


def geometry_coverage(geometry: list[list[int]], selection_bbox: list[int] | None) -> float:
    """Fraction of the selection bbox area covered by candidate rects, 0..1."""
    if not selection_bbox or len(selection_bbox) != 4:
        return 0.0
    try:
        sx, sy, sw, sh = (int(value) for value in selection_bbox)
    except (TypeError, ValueError):
        return 0.0
    if sw <= 0 or sh <= 0:
        return 0.0
    bbox = (sx, sy, sx + sw, sy + sh)
    covered = 0
    for rect in _geometry_union(geometry):
        covered += min(_intersection_area(rect, bbox), sw * sh)
    return min(1.0, covered / (sw * sh))


def score_candidate(
    candidate: EvidenceCandidate,
    *,
    selection_bbox: list[int] | None = None,
    layer_weights: dict[str, int] | None = None,
) -> float:
    """Deterministic fusion score. Higher is better; late/error never win."""
    weights = dict(layer_weights or DEFAULT_LAYER_WEIGHTS)
    base = float(weights.get(candidate.layer, 5))
    if candidate.status == "succeeded":
        if candidate.content and str(candidate.content).strip():
            base += 6
            base += min(len(str(candidate.content)) / 2000, 1) * 2
        else:
            base -= 8
        meaningful = sum(
            1
            for key in _MEANINGFUL_ARTIFACT_KEYS
            if candidate.artifacts.get(key) not in (None, "", [], {}, ())
        )
        if meaningful:
            base += 3
        if candidate.context is None or not candidate.context.error:
            base += 4
        base += geometry_coverage(candidate.geometry, selection_bbox) * 8
        if candidate.late:
            # A late result is never selectable: cap its score below every
            # on-time succeeded candidate regardless of layer weight.
            base = min(base, 0.0)
    elif candidate.status == "error":
        base -= 10
    elif candidate.status == "timed_out":
        base -= 12
    elif candidate.status == "empty":
        base -= 8
    else:  # cancelled / skipped
        base -= 20
    return max(0.0, base)


def _provider_key(candidate: EvidenceCandidate, layer_weights: dict[str, int]) -> tuple[Any, ...]:
    return (
        -candidate.score,
        -float(layer_weights.get(candidate.layer, 5)),
        candidate.provider,
    )


@dataclass
class SelectionBundle:
    schema_version: int = 1
    window: JsonDict = field(default_factory=dict)
    gesture: JsonDict | None = None
    selection_bbox: list[int] | None = None
    evidence: list[EvidenceCandidate] = field(default_factory=list)
    selected: str | None = None
    fused_context: str | None = None
    trace: JsonDict = field(default_factory=dict)
    compiled_ms: float = 0.0

    def to_dict(self) -> JsonDict:
        return {
            "schemaVersion": self.schema_version,
            "window": dict(self.window),
            "gesture": dict(self.gesture) if isinstance(self.gesture, dict) else self.gesture,
            "selection_bbox": list(self.selection_bbox) if self.selection_bbox else None,
            "evidence": [candidate.to_dict() for candidate in self.evidence],
            "selected": self.selected,
            "fused_context": self.fused_context,
            "trace": dict(self.trace),
            "compiled_ms": round(self.compiled_ms, 1),
        }


class PerceptionBroker:
    """Concurrent perception with deadline, cancellation and fusion scoring."""

    def __init__(
        self,
        *,
        registry: Any | None = None,
        ocr_provider: Any | None = None,
        clock: Callable[[], float] = time.monotonic,
        layer_weights: dict[str, int] | None = None,
        default_deadline_ms: float = 2500,
        default_provider_ms: float = 2500,
    ) -> None:
        self.registry = registry
        self.ocr_provider = ocr_provider
        self.clock = clock
        self.layer_weights = dict(layer_weights or DEFAULT_LAYER_WEIGHTS)
        self.default_deadline_ms = float(default_deadline_ms)
        self.default_provider_ms = float(default_provider_ms)

    def compile(
        self,
        window: JsonDict,
        *,
        providers: list[EvidenceProvider] | None = None,
        gesture: JsonDict | None = None,
        selection_bbox: list[int] | None = None,
        deadline_ms: float | None = None,
        ocr_capture_path: str | None = None,
        cancel_event: threading.Event | None = None,
        **adapter_kwargs: Any,
    ) -> SelectionBundle:
        started = self.clock()
        budget = self.default_deadline_ms if deadline_ms is None else float(deadline_ms)
        if providers is None:
            providers = self._build_providers(window, ocr_capture_path=ocr_capture_path)
        active = [provider for provider in providers if provider.enabled]

        if not active:
            return SelectionBundle(
                window=dict(window),
                gesture=gesture,
                selection_bbox=list(selection_bbox) if selection_bbox else None,
                evidence=[],
                trace={
                    "schemaVersion": 2,
                    "selectedLayer": None,
                    "selectedAdapter": None,
                    "selectedMethod": None,
                    "pixelFallbackUsed": False,
                    "fallbackReason": "no_matching_adapter",
                    "policyMode": None,
                    "attempts": [],
                },
                compiled_ms=0,
            )

        if budget <= 0:
            skipped = [
                EvidenceCandidate(
                    provider=provider.id,
                    layer=provider.layer,
                    method="unknown",
                    status="skipped",
                    reason="deadline_elapsed",
                )
                for provider in active
            ]
            return self._finish(
                window, gesture, selection_bbox, skipped, started, budget,
                fallback_reason="deadline_elapsed",
            )

        cancel = cancel_event if cancel_event is not None else threading.Event()
        results: list[EvidenceCandidate] = [None] * len(active)  # type: ignore[list-item]

        def run(index: int, provider: EvidenceProvider) -> None:
            remaining = min(provider.max_ms, (started + budget / 1000 - self.clock()) * 1000)
            results[index] = provider_read(
                provider,
                window,
                deadline_ms=max(0.0, remaining),
                cancel_event=cancel,
                clock=self.clock,
                **adapter_kwargs,
            )

        with ThreadPoolExecutor(max_workers=max(1, min(len(active), 8))) as executor:
            futures = [
                executor.submit(run, index, provider)
                for index, provider in enumerate(active)
            ]
            for future in futures:
                try:
                    future.result()
                except Exception:  # noqa: BLE001 - provider_read never raises, be defensive
                    pass
            executor.shutdown(wait=True)

        return self._finish(window, gesture, selection_bbox, results, started, budget)

    def _build_providers(
        self,
        window: JsonDict,
        *,
        ocr_capture_path: str | None = None,
    ) -> list[EvidenceProvider]:
        providers: list[EvidenceProvider] = []
        if self.registry is not None:
            matching = getattr(self.registry, "matching_adapters", None)
            if callable(matching):
                adapters = list(matching(window) or [])
            else:
                single = getattr(self.registry, "matching_adapter", None)
                adapter = single(window) if callable(single) else None
                adapters = [adapter] if adapter is not None else []
            for adapter in adapters:
                layer = perception_layer(adapter)
                priority = int(getattr(adapter, "perception_priority", 0) or self.layer_weights.get(layer, 50))
                max_ms = float(getattr(adapter, "perception_max_ms", 0) or 0) or self.default_provider_ms
                providers.append(EvidenceProvider(adapter=adapter, layer=layer, priority=priority, max_ms=max_ms))
        if ocr_capture_path and self.ocr_provider is not None:
            providers.append(self.ocr_provider.for_capture(ocr_capture_path))
        providers.sort(key=lambda provider: (-provider.priority, provider.id))
        # Two adapters can share layer+name (e.g. future UIA variants). The id
        # is the selection key and appears in fused-context exclusions, so it
        # must be unique per compile.
        seen: dict[str, int] = {}
        unique: list[EvidenceProvider] = []
        for provider in providers:
            base = provider.id
            count = seen.get(base, 0)
            seen[base] = count + 1
            if count:
                unique.append(replace(provider, provider_id=f"{base}#{count + 1}"))
            else:
                unique.append(provider)
        return unique

    def _finish(
        self,
        window: JsonDict,
        gesture: JsonDict | None,
        selection_bbox: list[int] | None,
        candidates: list[EvidenceCandidate],
        started: float,
        budget: float,
        *,
        fallback_reason: str | None = None,
    ) -> SelectionBundle:
        scored: list[EvidenceCandidate] = [
            replace(
                candidate,
                score=score_candidate(
                    candidate, selection_bbox=selection_bbox, layer_weights=self.layer_weights
                ),
            )
            for candidate in candidates
        ]
        succeeded = [candidate for candidate in scored if candidate.status == "succeeded" and not candidate.late]
        if succeeded:
            winner_original = min(succeeded, key=lambda candidate: _provider_key(candidate, self.layer_weights))
            winner = replace(winner_original, selected=True)
            scored = [winner if candidate is winner_original else candidate for candidate in scored]
            selected_id = winner.provider
            fused_context = self._compose_fused_context(winner, succeeded)
            fallback = None
            if winner.layer in PIXEL_LAYERS:
                fallback = "structured_context_unavailable"
        else:
            winner = None
            selected_id = None
            fused_context = None
            fallback = fallback_reason or "structured_context_unavailable"

        compiled_ms = max(0.0, (self.clock() - started) * 1000)
        trace = {
            "schemaVersion": 2,
            "selectedLayer": winner.layer if winner is not None else None,
            "selectedAdapter": _adapter_name(winner) if winner is not None else None,
            "selectedMethod": winner.method if winner is not None else None,
            "pixelFallbackUsed": winner is not None and winner.layer in PIXEL_LAYERS,
            "fallbackReason": fallback,
            "policyMode": None,
            "attempts": [
                {
                    "layer": candidate.layer,
                    "adapter": candidate.provider,
                    "method": candidate.method,
                    "status": candidate.status,
                    "reason": candidate.reason,
                    "latencyMs": round(candidate.latency_ms, 1),
                    "selected": candidate.selected,
                }
                for candidate in scored
            ],
        }
        return SelectionBundle(
            window=dict(window),
            gesture=gesture,
            selection_bbox=list(selection_bbox) if selection_bbox else None,
            evidence=scored,
            selected=selected_id,
            fused_context=fused_context,
            trace=trace,
            compiled_ms=compiled_ms,
        )

    def _compose_fused_context(
        self, winner: EvidenceCandidate, succeeded: list[EvidenceCandidate]
    ) -> str:
        parts: list[str] = []
        primary = format_adapter_context(winner.context) if winner.context is not None else ""
        if primary:
            parts.append(primary)
        supplements = [
            candidate
            for candidate in succeeded
            if candidate.provider != winner.provider and (candidate.content or "").strip()
        ]
        supplements.sort(key=lambda candidate: (-candidate.score, candidate.provider))
        for candidate in supplements:
            content = str(candidate.content or "").strip()[:_SUPPLEMENT_SECTION_CAP]
            label = str(candidate.label or "").strip()
            header = f"[supplementary evidence: {candidate.layer}/{candidate.provider}"
            if label:
                header += f" ({label})"
            header += "]"
            parts.append(f"{header}\n{content}")
        joined = "\n\n".join(parts)
        return joined[:_FUSED_CONTEXT_CAP]


def _adapter_name(candidate: EvidenceCandidate) -> str:
    return candidate.provider.rsplit(":", 1)[-1] if ":" in candidate.provider else candidate.provider


def supplementary_context(bundle: SelectionBundle) -> str:
    """Only the non-selected succeeded evidence, ordered by score.

    Used by consumers that already format the primary context themselves.
    """
    if bundle is None or not bundle.evidence:
        return ""
    supplements = [
        candidate
        for candidate in bundle.evidence
        if not candidate.selected and candidate.status == "succeeded" and (candidate.content or "").strip()
    ]
    supplements.sort(key=lambda candidate: (-candidate.score, candidate.provider))
    parts: list[str] = []
    for candidate in supplements:
        content = str(candidate.content or "").strip()[:_SUPPLEMENT_SECTION_CAP]
        label = str(candidate.label or "").strip()
        header = f"[supplementary evidence: {candidate.layer}/{candidate.provider}"
        if label:
            header += f" ({label})"
        header += "]"
        parts.append(f"{header}\n{content}")
    return "\n\n".join(parts)[:_FUSED_CONTEXT_CAP]
