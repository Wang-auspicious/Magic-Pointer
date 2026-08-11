# WGC Freeze and Artifact Materialization Implementation Plan

> **Date:** 2026-08-11  
> **Branch:** `codex/frame-lease-foundation`  
> **Canonical design:** `docs/design/MAGIC_POINTER_HARNESS_20260811.md`  
> **Constraint:** Do not launch the Electron UI during implementation. Real overlay exclusion and switch-screen acceptance remain a separate human-observed gate.

## Goal

Replace the production capture hot path with a resident Windows Graphics Capture/D3D11 host while preserving the already-proven pointerup ordering. Pointerup must freeze an eligible pre-pointerup frame in p95 <= 30 ms without waiting for PNG encoding. PNG is a derived artifact, not the definition of capture completion.

This is still Phase A. Phase B perception work must not begin until the capture contract can represent a fast native freeze honestly and the native host is benchmarked.

## Why the v1 contract must change first

`FrameLease v1` currently requires all of these before `commit` returns:

1. select an eligible frame;
2. encode the full frame as PNG;
3. atomically write it to disk;
4. read it back and calculate SHA-256;
5. return `localArtifact.path`.

The real GDI benchmark is warm p50 239.951 ms and p95 264.832 ms. WGC removes slow acquisition, but it cannot make full-frame PNG encoding free. Keeping PNG inside the commit boundary would preserve the wrong latency architecture.

The new boundary is:

```text
pointerup cutoff
  -> choose last eligible pre-cutoff GPU frame
  -> freeze ownership of that frame
  -> return immutable FrameLease              <= 30 ms p95 target
  -> materialize/encode/hash in background
  -> emit immutable FrameArtifactReady record
  -> perception consumers await the artifact they actually need
```

`FrameLease` remains immutable. Materialization does not mutate it; it creates a second immutable fact keyed by `frameLeaseId` and `frozenArtifactId`.

## Source and reuse audit

### Read-only design references

- `external/everywhere/src/Everywhere.Windows/Interop/Direct3D11ScreenCapture.cs`
  - License: BSL 1.1 with competing-use restriction.
  - Allowed use here: understand the API sequence and failure surfaces only.
  - Forbidden: copy source, identifiers, undocumented DWM-thumbnail implementation, or project structure.
  - Useful concepts: BGRA D3D11 device, free-threaded frame pool, two-frame buffering, staging copy, explicit cursor exclusion, deterministic disposal.
- `external/agent-desktop/docs/plans/2026-04-18-001-feat-phase2-windows-crossplatform-plan.md`
  - License: Apache-2.0.
  - Current Windows crate does not yet contain the planned WGC implementation.
  - Useful concepts: honest availability probe, exact HWND identity, structured unsupported/session errors, legacy fallback.
- `external/pi`
  - License: MIT.
  - Not used in this capture phase. Re-read before Phase E `MPAgentRuntime`; do not mix agent-loop work into the native capture host.
- `docs/REFERENCE_PROJECTS_20260810.md`
  - Re-read before defining native host tool responses and `used_backend` reporting.
- `docs/ARCHITECTURE.md` and `docs/archive/planning/ACCEPTANCE_REPORT_20260805_CODEX.md`
  - Re-read for the original resident Windows host boundary, WGC/UIA relationship, and performance claims.

### Reuse decision

- Keep and evolve Magic Pointer's own `CaptureProvider`, FrameLease validation, coordinator ordering, cutoff rules, and Python no-recapture gate.
- Write the native WGC host clean-room from official Windows contracts. Do not copy Everywhere code.
- Keep `gdi-fallback` as an explicit fallback and test oracle; never report it as WGC.
- Build one future-facing Windows host process that can later own AccessibilityHost/UIA. Do not create one permanent process per desktop capability.

## Native host choice

Use a .NET 8 Windows worker in `native/windows-host/`:

- C# is the shortest maintainable route to WGC, COM, UIA, named pipes, cancellation and Windows package integration.
- The initial audit found .NET 8 runtime but no SDK/MSBuild/MSVC. A pinned repository-local .NET 8.0.423 SDK was subsequently installed from Microsoft's official release asset after SHA-512 verification; the system-level environment remains untouched.
- Install or provide a repository-local/pinned .NET SDK before implementation. Do not silently depend on a developer-global SDK.
- Initial transport stays bounded JSONL over stdio so it can replace the Python worker behind the existing client. Phase C may move the same host to named pipes without changing capture semantics.
- Package the host as an explicit application resource and verify its hash/version during preflight.

The host must remain resident but inert while unarmed: no capture session, OCR, UIA traversal or frame loop during normal idle.

## Contracts

### FrameLease v2

```ts
interface FrameLeaseV2 {
  schemaVersion: 2;
  frameLeaseId: string;
  epochId: string;
  frozenArtifact: {
    frozenArtifactId: string;
    storage: 'native-host';
    pixelFormat: 'bgra8';
    width: number;
    height: number;
    rowPitch: number;
    hostInstanceId: string;
    hostGeneration: number;
  };
  capturedAtMonotonicMs: number;
  capturedAtUtc: string;
  frozenAtMonotonicMs: number;
  source: CaptureSource;
  targetWindow: WindowIdentity;
  surfaceBoundsPx: [number, number, number, number];
  displayId: string;
  scaleFactor: number;
  gesture: GestureGeometry;
  overlayExcluded: boolean;
  freezeLatencyMs: number;
}
```

The opaque native artifact is usable only through the same host generation. Consumers must never dereference native pointers or handles received as raw JSON.

### FrameArtifactReady v1

```ts
interface FrameArtifactReady {
  schemaVersion: 1;
  frameLeaseId: string;
  frozenArtifactId: string;
  artifact: {
    path: string;
    mimeType: 'image/png';
    width: number;
    height: number;
  };
  contentHash: `sha256:${string}`;
  materializedAtUtc: string;
  materializationLatencyMs: number;
}
```

Artifact paths must stay under the configured frame-lease root, be regular files, reject links/reparse escapes, and be atomically published. The Python bridge validates dimensions and SHA-256 exactly as it does now, but against `FrameArtifactReady`.

### Host protocol

- `ping`: host ID, generation, version, supported backends, WGC support reason.
- `arm`: epoch, exact target identity, physical bounds, display, overlay-exclusion attestation.
- `commit`: cutoff, gesture; returns `FrameLeaseV2` only after ownership is frozen.
- `materialize`: lease/artifact IDs; returns or awaits `FrameArtifactReady` idempotently.
- `release`: drops native ownership after all consumers finish or TTL expires.
- `cancel`: generation-scoped epoch cancellation.
- `shutdown`: bounded deterministic disposal.

Every response carries request ID, host instance ID and host generation. A restart invalidates old opaque artifacts with `artifact_host_generation_expired`; it must never redirect them to a new frame.

## WGC/D3D lifecycle

1. On `arm`, validate HWND/PID/process-generation identity and WGC availability.
2. Create or reuse one BGRA-capable D3D11 device per adapter.
3. Create a `GraphicsCaptureItem` for the exact window when valid; use display capture only when the requested surface is a display.
4. Create a free-threaded frame pool with a bounded ring (initially three frames).
5. On `FrameArrived`, drain to the newest frame, attach capture monotonic/UTC time, and retain only bounded GPU ownership.
6. At `commit`, reject every frame newer than the Electron UTC cutoff; choose the newest eligible frame.
7. Transfer/copy that texture into lease-owned GPU storage and acknowledge the lease. Do not map or encode PNG on the commit thread.
8. On `materialize`, copy to a pooled staging texture, map row-pitched BGRA safely, encode PNG, hash bytes, atomically publish, and return `FrameArtifactReady`.
9. Recreate the frame pool on content-size change. Record resize generation; never label a resized frame with stale bounds.
10. On target close, device removed, secure desktop, RDP limitation or protected content, return structured failure and invoke the configured fallback policy.

## Fallback and truthfulness

- `wgc-window`: exact HWND capture succeeded.
- `wgc-display`: exact display capture succeeded.
- `dxgi-display`: future display fallback only.
- `gdi-fallback`: current Pillow/ImageGrab worker.

Fallback is selected before `arm` completes and remains fixed for that epoch. A backend cannot change silently between arm and commit. `overlayExcluded=true` requires both the Electron protection call to have succeeded and the selected capture backend/session to support the exclusion claim. Unknown is false.

## Test-first implementation tasks

### Task 1: Separate freeze from materialization in contracts

Files:

- Modify `electron/frame_lease.ts`
- Modify `scripts/frame_lease.py`
- Add `tests/fixtures/frame-lease-v2.json`
- Add `tests/fixtures/frame-artifact-ready-v1.json`
- Modify `tests/frame_lease_test.ts`
- Modify `tests/frame_lease_python_test.py`

Red tests first:

- v2 lease accepts only opaque host-owned BGRA facts and deeply freezes a detached copy.
- v2 rejects a local PNG/content hash inside the freeze record.
- materialization record requires matching lease/artifact IDs, absolute bounded path, dimensions and SHA-256 shape.
- v1 stays readable during migration but cannot be emitted by the new native provider.
- host generation and row pitch constraints reject impossible artifacts.

### Task 2: Add an artifact materialization coordinator

Files:

- Add `electron/frame_artifact_materializer.ts`
- Add `tests/frame_artifact_materializer_test.ts`
- Modify `electron/capture_commit_coordinator.ts`

Red tests first:

- pointerup session starts after freeze without waiting for PNG.
- concurrent consumers share one idempotent materialization request.
- cancellation of one consumer does not cancel another consumer's artifact.
- host restart fails old opaque leases closed.
- timeout never triggers a new screen capture.
- release happens only after final consumer or bounded TTL.

### Task 3: Pin and verify the native build toolchain

Files:

- Add `global.json`
- Add `native/windows-host/MagicPointer.WindowsHost.csproj`
- Add `scripts/prepare_windows_host.ps1`
- Add `tests/windows_host_toolchain_contract_test.py`
- Modify package scripts and `electron-builder.yml`

Red tests first:

- exact SDK version is declared.
- build fails with one explicit diagnostic when SDK is missing.
- package manifest cannot omit the host executable and runtime files.
- dependency licenses are enumerated before packages are accepted.

### Task 4: Implement protocol and deterministic test backend

Files under `native/windows-host/`:

- `Program.cs`
- `Protocol/*`
- `Capture/ICaptureBackend.cs`
- `Capture/TestCaptureBackend.cs`
- native unit/integration tests

The deterministic backend proves request correlation, out-of-order materialization, generation invalidation, line limits, shutdown, TTL and path containment without a desktop session.

### Task 5: Implement clean-room WGC backend

Files under `native/windows-host/Capture/WindowsGraphicsCapture/`.

Tests must cover pure lifecycle/state logic with fake frame sources before desktop tests. Native API calls are isolated behind narrow interfaces so device-loss, resize and target-close paths can be deterministic.

### Task 6: Route Electron to native host with honest fallback

Files:

- Modify `electron/frame_capture_worker_client.ts`
- Add a provider selector instead of embedding Python spawn policy in the client.
- Modify runtime preflight/package tests.

Selection order on supported Windows builds:

1. verified packaged Windows host;
2. WGC support probe;
3. WGC provider;
4. explicit GDI fallback with structured reason.

Non-Windows keeps the existing compatible fallback until its own native provider exists.

### Task 7: Bridge migration

Files:

- Modify `scripts/selection_snapshot_bridge.py`
- Modify FrameLease bridge tests.

The bridge accepts v1 during migration. For v2 it requests/receives `FrameArtifactReady`, validates it, and only then reads pixels. It never asks Pillow/ImageGrab to recapture.

### Task 8: Benchmarks and gates

Headless gates:

- test backend freeze p95 <= 5 ms;
- native WGC pointerup-to-freeze p95 <= 30 ms over at least 100 warm iterations;
- PNG materialization measured separately (p50/p95/max, dimensions and bytes);
- worker idle CPU approximately zero and no active capture session while unarmed;
- bounded ring memory and lease TTL verified;
- no post-cutoff frame selected under forced timing races;
- target close/device removal/resize never yields a mislabeled valid lease.

Human-observed gate, only when the user permits launching UI:

- protected overlay absent from the frozen frame;
- immediate app switch after pointerup does not change FrameLease;
- negative-origin and mixed-DPI displays;
- window move/resize during gesture;
- protected/secure content failure is visible and honest.

## Stop conditions

Do not claim WGC complete if any of these is true:

- the native project was not compiled and its native tests were not run;
- commit still waits for PNG;
- a late frame can pass the pointerup cutoff;
- backend identity or overlay exclusion is inferred rather than attested;
- host restart can alias an old artifact ID;
- fallback recaptures the screen after pointerup;
- idle capture remains active;
- packaging omits or silently replaces the host.

## Documentation checkpoints

Update `docs/design/MAGIC_POINTER_HARNESS_20260811.md` and `docs/STATUS.md` after:

1. FrameLease v2 contract lands;
2. native test host compiles and protocol tests pass;
3. WGC benchmark data exists;
4. real Electron desktop acceptance is performed;
5. before Phase B begins.
