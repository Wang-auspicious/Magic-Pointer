# Selection Context Compiler Design

## Goal

Make every point or stroke over a textual document compile into one stable object:

- the complete document when it fits the prompt budget;
- otherwise a resolvable source reference plus a bounded window around the mark;
- the exact marked text and geometry as a separate annotation;
- an evidence-completeness state that can block false-success delivery.

Task intent decides what to do with this object. It must not decide whether the
object is read as text or captured as an image.

## Root cause

The current chain mixes three independent decisions:

1. `selection_snapshot_bridge.py` runs before the user submits a command, so the
   snapshot normally calls UIA with `command=""`.
2. `UiaTextSelectionAdapter` uses command keywords to decide whether to request
   `DocumentRange`; the snapshot therefore often retains only a point/line.
3. `selection_bridge.py` uses a second keyword list to choose text versus vision,
   and the verification script treats any `ok=true` answer as PASS even when the
   answer says no content was read.

This is a compiler-boundary failure, not a missing keyword.

## Contracts

### `DocumentContext`

Stored under `AdapterReadContext.artifacts["document_context"]`:

```text
schema_version: 1
source_ref: stable path/document identity when available
content_mode: full | focused_window | marked_only | unavailable
content: full text or bounded nearby text
content_chars: characters actually supplied
source_chars_lower_bound: known lower bound for the source
truncated: whether more source content exists
marked_text: exact point/selection text, kept separate from content
marked_span: offsets within `content` when known
mark_geometry: physical-screen rectangles
read_method: native/file method used
gap_reason: null or an honest missing-evidence reason
```

The compiler never replaces `marked_text` with whole-document text. Both survive.

### Size policy

- Up to 60,000 normalized characters: provide the whole document.
- Above that boundary: provide up to 24,000 characters centred around the marked
  range, with explicit truncation and a stable `source_ref` where available.
- A later runtime may resolve more chunks through the source reference; this
  change does not introduce an agent loop or eager reading of arbitrarily large
  files.

### Modality policy

Modality derives from the resolved object/evidence:

- document/text/file text -> text model;
- verified local image file -> vision model;
- pixel region with OCR text -> text model, with pixels retained as evidence;
- pixel region without usable text -> vision model if policy permits;
- mixed objects retain both modalities; a failed optional modality cannot erase
  successful primary evidence.

Command keywords may select a task (summarize, rewrite, compare, deliver), but do
not select the evidence backend.

### Delivery gate

An information answer may be delivered only when either:

- grounded content is present; or
- the response is an explicit structured failure (`ok=false`) with a retryable
  gap code.

Raw provider/model errors and prose claiming that nothing was read must never be
returned as a successful answer. If the text model fails while grounded text is
available, return a deterministic exact-text/excerpt fallback and retain a
diagnostic receipt outside the answer.

## Data flow

```text
pointerup FrameLease
  -> concurrent evidence providers
  -> text provider always requests document context for point/stroke targets
  -> SelectionContextCompiler preserves whole/nearby + marked annotation
  -> IntentRouter chooses task/effect only
  -> modality chosen from compiled object types
  -> model/tool execution
  -> DeliveryGate validates evidence and result
```

## Phase A/B audit criteria

Phase A remains complete only for temporal immutability; GDI latency, real
Electron overlay/multi-display verification, and WGC availability remain honest
gaps. Phase B is not fully complete until it preserves object scope and mark scope
separately, does not cap the primary document to 20,000 characters, and real
acceptance rejects empty/timeout evidence. The ledger must be corrected rather
than treating these as Phase C work.

## Acceptance

- Point and stroke snapshots request document context without seeing the command.
- A small document reaches the text model in full with a separate marked region.
- A large document reaches it as a marked nearby window with `truncated=true`.
- Text objects never enter vision merely because a crop exists.
- Vision failure cannot become the successful final answer.
- The headless live verifier fails on empty UIA content, probe timeout, wrong
  modality, missing marker, or an answer that merely reports the failure.
- Targeted red/green tests, real Notepad-like replay, full Python/Node/type/lint,
  and native selftest are fresh before completion is claimed.
