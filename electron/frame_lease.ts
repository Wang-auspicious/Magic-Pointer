import path from 'node:path';

type UnknownRecord = Record<string, unknown>;

export type CaptureSource =
  | 'wgc-window'
  | 'wgc-display'
  | 'dxgi-display'
  | 'gdi-fallback'
  | 'test';

export interface WindowIdentity {
  hwnd: number | string;
  processId: number;
  processName: string;
  title: string;
}

export interface GesturePoint {
  x: number;
  y: number;
  t?: number;
}

export interface GestureStroke {
  points: GesturePoint[];
}

export interface GestureGeometry {
  coordinateSpace: 'physical_screen_pixels';
  strokes: GestureStroke[];
}

export interface FrameArtifactRef {
  path: string;
  mimeType: string;
  width: number;
  height: number;
}

export interface FrameLeaseV1 {
  schemaVersion: 1;
  frameLeaseId: string;
  epochId: string;
  capturedAtMonotonicMs: number;
  capturedAtUtc: string;
  source: CaptureSource;
  targetWindow: WindowIdentity;
  surfaceBoundsPx: [number, number, number, number];
  displayId: string;
  scaleFactor: number;
  gesture: GestureGeometry;
  localArtifact: FrameArtifactRef;
  contentHash: string;
  overlayExcluded: boolean;
  captureLatencyMs: number;
}

export interface FrozenFrameArtifactRef {
  frozenArtifactId: string;
  storage: 'native-host';
  pixelFormat: 'bgra8';
  width: number;
  height: number;
  rowPitch: number;
  hostInstanceId: string;
  hostGeneration: number;
}

export interface FrameLeaseV2 {
  schemaVersion: 2;
  frameLeaseId: string;
  epochId: string;
  frozenArtifact: FrozenFrameArtifactRef;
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

export type FrameLease = FrameLeaseV1 | FrameLeaseV2;

export interface FrameArtifactReady {
  schemaVersion: 1;
  frameLeaseId: string;
  frozenArtifactId: string;
  artifact: FrameArtifactRef & { mimeType: 'image/png' };
  contentHash: string;
  materializedAtUtc: string;
  materializationLatencyMs: number;
}

export interface FrameArtifactValidationOptions {
  artifactRoot: string;
  expected?: {
    frameLeaseId: string;
    frozenArtifactId: string;
    width?: number;
    height?: number;
  };
}

const CAPTURE_SOURCES = new Set<CaptureSource>([
  'wgc-window',
  'wgc-display',
  'dxgi-display',
  'gdi-fallback',
  'test',
]);

function record(value: unknown, field: string): UnknownRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${field} must be an object`);
  }
  return value as UnknownRecord;
}

function nonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${field} must be a non-empty string`);
  }
  return value;
}

function finiteNumber(value: unknown, field: string, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
    throw new TypeError(`${field} must be a finite number >= ${minimum}`);
  }
  return value;
}

function positiveInteger(value: unknown, field: string): number {
  const number = finiteNumber(value, field, 1);
  if (!Number.isInteger(number)) throw new TypeError(`${field} must be an integer`);
  return number;
}

function windowIdentity(value: unknown): WindowIdentity {
  const input = record(value, 'targetWindow');
  const hwnd = input.hwnd;
  if (!(
    (typeof hwnd === 'number' && Number.isSafeInteger(hwnd) && hwnd >= 0)
    || (typeof hwnd === 'string' && hwnd.trim().length > 0)
  )) {
    throw new TypeError('targetWindow.hwnd must be a non-negative safe integer or non-empty string');
  }
  const processId = finiteNumber(input.processId, 'targetWindow.processId');
  if (!Number.isSafeInteger(processId)) {
    throw new TypeError('targetWindow.processId must be an integer');
  }
  if (typeof input.processName !== 'string') {
    throw new TypeError('targetWindow.processName must be a string');
  }
  if (typeof input.title !== 'string') throw new TypeError('targetWindow.title must be a string');
  return { hwnd, processId, processName: input.processName, title: input.title };
}

function surfaceBounds(value: unknown): [number, number, number, number] {
  if (!Array.isArray(value) || value.length !== 4) {
    throw new TypeError('surfaceBoundsPx must contain [left, top, right, bottom]');
  }
  const bounds = value.map((coordinate, index) => {
    if (typeof coordinate !== 'number' || !Number.isFinite(coordinate)) {
      throw new TypeError(`surfaceBoundsPx[${index}] must be finite`);
    }
    return coordinate;
  }) as [number, number, number, number];
  if (bounds[2] <= bounds[0] || bounds[3] <= bounds[1]) {
    throw new TypeError('surfaceBoundsPx must have positive area');
  }
  return bounds;
}

function gestureGeometry(value: unknown): GestureGeometry {
  const input = record(value, 'gesture');
  if (input.coordinateSpace !== 'physical_screen_pixels') {
    throw new TypeError('gesture.coordinateSpace must be physical_screen_pixels');
  }
  if (!Array.isArray(input.strokes)) throw new TypeError('gesture.strokes must be an array');
  const strokes = input.strokes.map((stroke, strokeIndex) => {
    const strokeInput = record(stroke, `gesture.strokes[${strokeIndex}]`);
    if (!Array.isArray(strokeInput.points)) {
      throw new TypeError(`gesture.strokes[${strokeIndex}].points must be an array`);
    }
    const points = strokeInput.points.map((point, pointIndex) => {
      const pointInput = record(point, `gesture.strokes[${strokeIndex}].points[${pointIndex}]`);
      const result: GesturePoint = {
        x: finiteNumberAllowNegative(pointInput.x, `gesture point ${pointIndex}.x`),
        y: finiteNumberAllowNegative(pointInput.y, `gesture point ${pointIndex}.y`),
      };
      if (pointInput.t !== undefined) {
        result.t = finiteNumber(pointInput.t, `gesture point ${pointIndex}.t`);
      }
      return result;
    });
    return { points };
  });
  return { coordinateSpace: 'physical_screen_pixels', strokes };
}

function finiteNumberAllowNegative(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${field} must be finite`);
  }
  return value;
}

function artifact(value: unknown): FrameArtifactRef {
  const input = record(value, 'localArtifact');
  return {
    path: nonEmptyString(input.path, 'localArtifact.path'),
    mimeType: nonEmptyString(input.mimeType, 'localArtifact.mimeType'),
    width: positiveInteger(input.width, 'localArtifact.width'),
    height: positiveInteger(input.height, 'localArtifact.height'),
  };
}

function frozenArtifact(value: unknown): FrozenFrameArtifactRef {
  const input = record(value, 'frozenArtifact');
  if (input.storage !== 'native-host') {
    throw new TypeError('frozenArtifact.storage must be native-host');
  }
  if (input.pixelFormat !== 'bgra8') {
    throw new TypeError('frozenArtifact.pixelFormat must be bgra8');
  }
  const width = positiveInteger(input.width, 'frozenArtifact.width');
  const height = positiveInteger(input.height, 'frozenArtifact.height');
  const rowPitch = positiveInteger(input.rowPitch, 'frozenArtifact.rowPitch');
  if (rowPitch < width * 4 || rowPitch % 4 !== 0) {
    throw new TypeError('frozenArtifact.rowPitch must hold one aligned BGRA8 row');
  }
  return {
    frozenArtifactId: nonEmptyString(input.frozenArtifactId, 'frozenArtifact.frozenArtifactId'),
    storage: 'native-host',
    pixelFormat: 'bgra8',
    width,
    height,
    rowPitch,
    hostInstanceId: nonEmptyString(input.hostInstanceId, 'frozenArtifact.hostInstanceId'),
    hostGeneration: positiveInteger(input.hostGeneration, 'frozenArtifact.hostGeneration'),
  };
}

function isoTimestamp(value: unknown, field: string): string {
  const timestamp = nonEmptyString(value, field);
  if (!Number.isFinite(Date.parse(timestamp))) {
    throw new TypeError(`${field} must be an ISO-compatible timestamp`);
  }
  return timestamp;
}

function assertArtifactPath(candidate: string, artifactRoot: string): void {
  const pathApi = path.win32.isAbsolute(artifactRoot) || path.win32.isAbsolute(candidate)
    ? path.win32
    : path;
  if (!pathApi.isAbsolute(artifactRoot)) throw new TypeError('artifactRoot must be absolute');
  if (!pathApi.isAbsolute(candidate)) throw new TypeError('artifact.path must be absolute');
  const root = pathApi.resolve(artifactRoot);
  const target = pathApi.resolve(candidate);
  const relative = pathApi.relative(root, target);
  if (
    relative.length === 0
    || relative === '..'
    || relative.startsWith(`..${pathApi.sep}`)
    || pathApi.isAbsolute(relative)
  ) {
    throw new TypeError('artifact.path must stay inside artifactRoot');
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as UnknownRecord)) deepFreeze(child);
  }
  return value;
}

export function validateFrameLease(value: unknown): FrameLease {
  const input = record(value, 'FrameLease');
  if (input.schemaVersion !== 1 && input.schemaVersion !== 2) {
    throw new TypeError('schemaVersion must be 1 or 2');
  }
  const frameLeaseId = nonEmptyString(input.frameLeaseId, 'frameLeaseId');
  const epochId = nonEmptyString(input.epochId, 'epochId');
  const capturedAtUtc = isoTimestamp(input.capturedAtUtc, 'capturedAtUtc');
  if (!CAPTURE_SOURCES.has(input.source as CaptureSource)) {
    throw new TypeError('source is not a supported capture backend');
  }
  if (typeof input.overlayExcluded !== 'boolean') {
    throw new TypeError('overlayExcluded must be a boolean');
  }

  const common = {
    frameLeaseId,
    epochId,
    capturedAtMonotonicMs: finiteNumber(input.capturedAtMonotonicMs, 'capturedAtMonotonicMs'),
    capturedAtUtc,
    source: input.source as CaptureSource,
    targetWindow: windowIdentity(input.targetWindow),
    surfaceBoundsPx: surfaceBounds(input.surfaceBoundsPx),
    displayId: nonEmptyString(input.displayId, 'displayId'),
    scaleFactor: finiteNumber(input.scaleFactor, 'scaleFactor', Number.MIN_VALUE),
    gesture: gestureGeometry(input.gesture),
    overlayExcluded: input.overlayExcluded,
  };
  if (input.schemaVersion === 1) {
    return deepFreeze({
      schemaVersion: 1,
      ...common,
      localArtifact: artifact(input.localArtifact),
      contentHash: nonEmptyString(input.contentHash, 'contentHash'),
      captureLatencyMs: finiteNumber(input.captureLatencyMs, 'captureLatencyMs'),
    });
  }
  if ('localArtifact' in input) {
    throw new TypeError('localArtifact is forbidden in FrameLease v2');
  }
  if ('contentHash' in input) {
    throw new TypeError('contentHash is forbidden in FrameLease v2');
  }
  if ('captureLatencyMs' in input) {
    throw new TypeError('captureLatencyMs is forbidden in FrameLease v2; use freezeLatencyMs');
  }
  const capturedAtMonotonicMs = common.capturedAtMonotonicMs;
  const frozenAtMonotonicMs = finiteNumber(input.frozenAtMonotonicMs, 'frozenAtMonotonicMs');
  if (frozenAtMonotonicMs < capturedAtMonotonicMs) {
    throw new TypeError('frozenAtMonotonicMs cannot precede capturedAtMonotonicMs');
  }
  return deepFreeze({
    schemaVersion: 2,
    ...common,
    frozenArtifact: frozenArtifact(input.frozenArtifact),
    frozenAtMonotonicMs,
    freezeLatencyMs: finiteNumber(input.freezeLatencyMs, 'freezeLatencyMs'),
  });
}

export function cloneFrameLease(value: FrameLease): FrameLease {
  return validateFrameLease(JSON.parse(JSON.stringify(value)));
}

export function validateFrameArtifactReady(
  value: unknown,
  { artifactRoot, expected }: FrameArtifactValidationOptions,
): FrameArtifactReady {
  const input = record(value, 'FrameArtifactReady');
  if (input.schemaVersion !== 1) throw new TypeError('schemaVersion must be 1');
  const frameLeaseId = nonEmptyString(input.frameLeaseId, 'frameLeaseId');
  const frozenArtifactId = nonEmptyString(input.frozenArtifactId, 'frozenArtifactId');
  if (expected?.frameLeaseId !== undefined && expected.frameLeaseId !== frameLeaseId) {
    throw new TypeError('frameLeaseId does not match the requested lease');
  }
  if (expected?.frozenArtifactId !== undefined && expected.frozenArtifactId !== frozenArtifactId) {
    throw new TypeError('frozenArtifactId does not match the requested artifact');
  }
  const normalizedArtifact = artifact(input.artifact);
  if (normalizedArtifact.mimeType !== 'image/png') {
    throw new TypeError('artifact.mimeType must be image/png');
  }
  assertArtifactPath(normalizedArtifact.path, artifactRoot);
  if (expected?.width !== undefined && expected.width !== normalizedArtifact.width) {
    throw new TypeError('artifact.width does not match the frozen artifact');
  }
  if (expected?.height !== undefined && expected.height !== normalizedArtifact.height) {
    throw new TypeError('artifact.height does not match the frozen artifact');
  }
  const contentHash = nonEmptyString(input.contentHash, 'contentHash');
  if (!/^sha256:[0-9a-f]{64}$/.test(contentHash)) {
    throw new TypeError('contentHash must be a lowercase SHA-256 digest');
  }
  return deepFreeze({
    schemaVersion: 1,
    frameLeaseId,
    frozenArtifactId,
    artifact: { ...normalizedArtifact, mimeType: 'image/png' },
    contentHash,
    materializedAtUtc: isoTimestamp(input.materializedAtUtc, 'materializedAtUtc'),
    materializationLatencyMs: finiteNumber(
      input.materializationLatencyMs,
      'materializationLatencyMs',
    ),
  });
}
