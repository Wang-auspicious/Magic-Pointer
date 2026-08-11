# Phase B: Concurrent PerceptionBroker Implementation Plan

> **Date:** 2026-08-11
> **Branch:** `codex/frame-lease-foundation`
> **Canonical design:** `docs/design/MAGIC_POINTER_HARNESS_20260811.md` §15 Phase B
> **Constraint:** Do not launch the Electron UI. All verification is headless (pytest/tsx). Real-desktop smoke is allowed only through the existing headless capture/bridge scripts.

## Goal

Replace the serial first-nonempty perception cascade with a **concurrent evidence-fusion PerceptionBroker**: every matching provider (DOM/CDP, Office COM, UIA probe, app adapters, OCR worker) runs in parallel against one shared deadline; each produces an `EvidenceCandidate`; a deterministic fusion score selects the primary context while every candidate is retained in the compiled `SelectionBundle` (ObjectGraph). No production path may depend on "first non-empty wins" anymore.

## Why this matters (evidence from the codebase)

- `app/grounding/perception_cascade.py` iterates adapters serially and returns on the first `context_has_usable_structure` — a cheap-but-wrong UIA container name blocks better DOM/OCR evidence.
- Real-run trace (2026-08-11): 134 perceptions, 100 fell back to `screen_region`; 69 `structured_context_unavailable`, 32 `gesture_no_bounded_candidate`.
- The design requires: Provider 统一契约、deadline、取消和 trace；DOM/COM/UIA/app/OCR 并发；EvidenceCandidate 和融合评分；删除 first-nonempty 生产依赖；编译 SelectionBundle/ObjectGraph。

## Research summary (agent-reach + local sources)

- Web: UFO2 (arXiv 2504.14603) hybrid UIA+vision perception pipeline; iris-mcp three render backends (Win32+UIA+OCR) with live accuracy bench; screen-vision UIA+OCR coordinate fusion; UI Automata OCR+layout complement. Direction confirmed: run all cheap perceptual sources concurrently, fuse, never trust one.
- Local: `external/ufo/ufo/automator/ui_control/` (inspector/control_filter), `external/everywhere` (ResilientSelector fallback chain), `scripts/selection_bridge.py::_ocr_worker_connect/_ocr_worker_request` (reusable resident OCR client).
- UIA adapter runs a **subprocess probe** (`uia_selection_probe.exe`) → no COM apartment hazards in concurrent execution; DOM adapter probes CDP endpoints with its own short timeouts; Office COM runs in-process (must run on its own worker thread with per-provider deadline).

## Non-goals

- Phase C resident AccessibilityHost (named pipes, event-driven UIA) stays out.
- No changes to FrameLease/capture chain.
- No model/agent-loop work.
- Do not "fix" unrelated legacy bridges beyond swapping their perception entry point to the broker.

## File structure

- Create `app/grounding/perception_broker.py`: `EvidenceProvider`, `EvidenceCandidate`, `PerceptionBroker`, `SelectionBundle`, fusion scoring, trace compilation.
- Create `tests/perception_broker_test.py`: deterministic fakes (fast/slow/hanging/error/empty adapters), deadline, cancellation, scoring, bundle.
- Create `app/grounding/ocr_provider.py`: `OcrProvider` wrapping the resident OCR worker TCP protocol (port file discovery, request, busy/unavailable semantics).
- Create `scripts/ocr_worker_client.py`: shared client extracted from `scripts/selection_bridge.py` (reuse gate: keep semantics, add timeout parameter, same return contract).
- Modify `scripts/selection_bridge.py`: import the shared OCR client (delete duplicated connect/request functions).
- Modify `scripts/selection_snapshot_bridge.py`: replace `resolve_structured_perception` with `PerceptionBroker.compile`; keep `perception_trace` schema for consumers; derive `structured_covers_mark` from selected-candidate geometry vs selection bbox.
- Modify `scripts/electron_bridge.py`: replace `read_first_context` calls with broker-compiled fused context.
- Modify `tests/perception_cascade_test.py` / add `tests/selection_snapshot_broker_test.py`.
- Modify `docs/STATUS.md` + design progress ledger.

## Task 1: Provider contract and EvidenceCandidate

Red tests first (`tests/perception_broker_test.py`):

- `EvidenceCandidate` captures layer/adapter/method/status/reason/content/artifacts/geometry/latency/started/finished/score/selected.
- `provider_read(provider, window, deadline, kwargs)` returns `succeeded` candidate with content; `empty` when no usable structure; `error` on adapter exception (reason preserved); `timed_out` when it exceeds its slice; never raises.
- geometry extraction: `selection_rectangles` artifact (list of `[x, y, w, h]`) and `region_elements` (`rect` fields) both map to `geometry`; malformed entries are skipped, never raised.

## Task 2: Concurrent execution with deadline and cancel

- `PerceptionBroker.compile(window, *, gesture=None, selection_bbox=None, deadline_ms=2500, adapter_kwargs=None, ocr_capture_path=None) -> SelectionBundle`
- Matching providers (registry `matching_adapters`) + OCR provider (only when `ocr_capture_path` provided) run in a `ThreadPoolExecutor(max_workers=n)`; each provider gets `deadline = start + min(provider.max_ms, remaining)`.
- A provider returning after its deadline is marked `timed_out` with `late: true` and is **never selected**.
- Cooperative cancellation: `threading.Event` passed to providers via kwargs (`_broker_cancel`); workers check it between stages; the broker stops waiting after the deadline and marks remaining providers `cancelled`.
- All worker threads daemon; broker never joins hung providers (only their futures with a tiny grace).
- Red tests: two 300ms fakes complete in ~300ms not ~600ms; a 10s hang fake yields `timed_out` inside a 500ms deadline; cancel event observed by cooperative fake; zero matching adapters → bundle with empty evidence + reason `no_matching_adapter`.

## Task 3: Fusion scoring

Deterministic pure function `score_candidate(candidate, *, layer_weights, selection_bbox)`:

- layer base weight (com=10, dom=20, uia=30, ax=30, ocr=12, native_app=10, screen_region=8, vision=5);
- +4 no error; +6 non-empty content; +2 min(len(content)/2000, 1); +3 meaningful artifacts; up to +8 geometry coverage (fraction of `selection_bbox` area intersected by candidate rect union; no bbox → neutral 0);
- penalties: error −10, timed_out −12, empty −8, late −6;
- ties broken by layer weight then adapter name; result in [0, 100].
- Red tests: UIA wins over OCR when both succeed and UIA covers the selection; OCR wins when UIA empty; late candidate never wins; error candidate never wins; all candidates remain in `bundle.evidence` with `selected` only on the winner.

## Task 4: SelectionBundle / ObjectGraph + fused context

- `SelectionBundle.to_dict()` emits schemaVersion, window, gesture, selection_bbox, evidence (all candidates), selected id/adapter/layer, fused_context, trace (per-provider status + latency), compiled_ms.
- `fused_context`: primary = `format_adapter_context(selected.context)`; supplementary = one section per other succeeded candidate (label + content, capped 4000 chars each, ordered by score); never includes timed_out/cancelled/error candidates.
- Red tests: bundle serializes; fused context contains primary + supplementary; caps apply; deterministic order.

## Task 5: Bridge integration

- `scripts/selection_snapshot_bridge.py`: swap `resolve_structured_perception(...)` for `broker.compile(...)` with `selection_bbox` from gesture; map bundle trace back into the existing `perception_trace` schema (`selectedLayer/selectedAdapter/selectedMethod/pixelFallbackUsed/fallbackReason/attempts` with per-attempt statuses incl. `timed_out/cancelled`); `structured_covers_mark` = selected candidate geometry covers selection bbox; OCR provider wired with `ocr_capture_path=capture_path` when visual evidence exists.
- `scripts/ocr_worker_client.py` extracted from `selection_bridge.py` (identical semantics; add `timeout_s` param; keep `_OCR_BUSY`/`_OCR_UNAVAILABLE` contract); `selection_bridge.py` re-imports it.
- `scripts/electron_bridge.py`: both `read_first_context` call sites become `broker.compile(...)`; context text = `fused_context`.
- Red tests first: snapshot bridge with two fake adapters (one slow, one fast) returns fused context and correct `perception_trace`; `structured_covers_mark` flips with geometry; OCR provider unit tests (port file missing → unavailable; busy → busy; ok → blocks+engine); existing snapshot bridge suite stays green.

## Task 6: Verification and docs

- `python -m pytest -q --basetemp data/runtime/pytest-tmp-phase-b` full suite; `npm test`; `npm run typecheck`; `npm run lint`.
- Latency smoke: broker compile over real registry with no desktop (fake window) completes within deadline; record p50/p95 in STATUS.
- Update `docs/STATUS.md` + design ledger §15 Phase B checkboxes.

## Task 7: Full code review (mandatory, last)

Re-read every changed file plus their callers/consumers line by line:

- correctness of deadline math under fast/slow clocks;
- thread-safety of shared state (no shared mutable state across provider threads; candidates are immutable dataclasses);
- late/timed_out evidence can never be selected or leaked into fused_context;
- trace schema backward compatibility for snapshot consumers (stage/command bridges, dashboard);
- OCR client extraction did not change wire semantics;
- no orphaned imports/dead code; no new first-nonempty path;
- fix everything found, run the full verification again, commit.

## Plan self-review checklist

- [x] Every production behavior has a preceding failing test.
- [x] No test launches the Electron UI.
- [x] No production path keeps first-nonempty semantics.
- [x] Late evidence is never selected.
- [x] Fused context order is deterministic.
- [x] OCR worker contract unchanged for existing callers.
- [x] `perception_trace` schema remains consumable by existing snapshot consumers.
- [x] Docs updated; ledger checkboxes honest.

## Review-pass findings (Task 7, all fixed + regression-tested)

1. `_compose_fused_context` duplicated the primary candidate as a supplement (identity comparison after `dataclasses.replace`); fixed by provider-id exclusion.
2. OCR provider dumped raw full-surface `blocks` into artifacts (hundreds of boxes -> prompt blow-up); replaced with engine/block_count/rects.
3. Same layer+name adapters collided on provider ids; ids now unique per compile.
4. Memoizing OCR client cached busy/unavailable sentinels, starving evidence for the whole snapshot; now only successful results are cached.
5. `supplementary_evidence` lived at the context top level where `AdapterReadContext.from_dict` drops it; moved into artifacts so the command bridge round-trips it.
6. Region/sample broker calls now share one `mark_bbox` for geometry scoring.
7. `electron_bridge._broker_context` skips the overlay window (parity with the removed `read_first_context`).
8. Full-suite regressions: 1155 Python / 133 Node / typecheck / lint green; real-window smoke 468ms; frozen-frame+real-OCR E2E 2531ms.
