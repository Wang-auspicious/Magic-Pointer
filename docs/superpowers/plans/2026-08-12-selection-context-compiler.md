# Selection Context Compiler Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The user explicitly prohibited subagents for this task.

**Goal:** Compile every textual point/stroke into whole-or-nearby document context plus a separate mark annotation, route modality from object evidence, and reject false-success answers.

**Architecture:** Add a focused `document_context` contract/formatter, make UIA document acquisition independent of command text, preserve the point/selection range beside document scope, and put a delivery-quality gate in the real verifier and bridge. Keep app-specific source resolution behind adapters rather than core conditionals.

**Tech Stack:** Python 3.11, C# UI Automation probe, pytest, existing Electron/TypeScript test runner.

---

### Task 1: Lock the document-context contract

**Files:**
- Create: `app/grounding/document_context.py`
- Test: `tests/document_context_test.py`

- [ ] Write failing tests for full, focused-window, marked-only and unavailable contexts.
- [ ] Run `python -m pytest tests/document_context_test.py -q --basetemp data/runtime/pytest-tmp-document-context` and confirm import/behavior failure.
- [ ] Implement the immutable contract, 60,000 full limit, 24,000 focused limit, marked-span lookup and prompt formatter.
- [ ] Run the same tests and confirm PASS.

### Task 2: Acquire document scope independently of task wording

**Files:**
- Modify: `scripts/uia_selection_probe.cs`
- Modify: `app/adapters/uia_text_adapter.py`
- Modify: `app/adapters/base.py`
- Test: `tests/uia_text_adapter_test.py`
- Test: `tests/uia_pointer_selection_contract_test.py`

- [ ] Write failing tests proving point/region reads request document context with an empty command, preserve `marked_text`, and compile full versus focused content.
- [ ] Run the targeted tests and observe the expected failures.
- [ ] Extend the probe result with a bounded range around `RangeFromPoint`; keep full-document and point range separate.
- [ ] Make point/region acquisition request document context by evidence scope, not `wants_file_content(command)`.
- [ ] Format `document_context` without the old 16,000-character primary-content cap.
- [ ] Run the targeted tests and confirm PASS.

### Task 3: Make modality object-driven

**Files:**
- Modify: `scripts/selection_bridge.py`
- Test: `tests/selection_bridge_test.py`

- [ ] Write failing tests: OCR-backed text never calls vision; verified image file does; no-text pixel region may; command wording does not change the primary modality.
- [ ] Run the targeted tests and observe failures.
- [ ] Remove ROI behavior from `_local_image_file_answer`; select vision from resolved object evidence and keep text as primary when present.
- [ ] Run targeted tests and confirm PASS.

### Task 4: Close false-success delivery

**Files:**
- Modify: `scripts/verify_model_question.py`
- Modify: `scripts/selection_bridge.py`
- Test: `tests/model_question_verifier_test.py`
- Test: `tests/selection_bridge_test.py`

- [ ] Write failing tests for empty context, UIA timeout, raw model error, missing mark and successful grounded fallback.
- [ ] Run tests and confirm they fail under the current `ok=true`-only verifier.
- [ ] Add reusable verdict logic and bridge delivery validation; grounded text-model failure falls back to exact content, while missing required evidence is `ok=false`.
- [ ] Run targeted tests and confirm PASS.

### Task 5: Audit Phase A/B and verify real behavior

**Files:**
- Modify: `docs/design/MAGIC_POINTER_HARNESS_20260811.md`
- Modify: `docs/STATUS.md`

- [ ] Run the live verifier and require grounded content, correct modality and a meaningful answer.
- [ ] Run targeted real-window/frozen-frame broker smoke tests.
- [ ] Run full Python tests, Node tests, typecheck, lint and native host selftest.
- [ ] Correct Phase A/B ledger claims with the audit findings and fresh evidence.
