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

export interface FrameLease {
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

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as UnknownRecord)) deepFreeze(child);
  }
  return value;
}

export function validateFrameLease(value: unknown): FrameLease {
  const input = record(value, 'FrameLease');
  if (input.schemaVersion !== 1) throw new TypeError('schemaVersion must be 1');
  const frameLeaseId = nonEmptyString(input.frameLeaseId, 'frameLeaseId');
  const epochId = nonEmptyString(input.epochId, 'epochId');
  const capturedAtUtc = nonEmptyString(input.capturedAtUtc, 'capturedAtUtc');
  if (!Number.isFinite(Date.parse(capturedAtUtc))) {
    throw new TypeError('capturedAtUtc must be an ISO-compatible timestamp');
  }
  if (!CAPTURE_SOURCES.has(input.source as CaptureSource)) {
    throw new TypeError('source is not a supported capture backend');
  }
  if (typeof input.overlayExcluded !== 'boolean') {
    throw new TypeError('overlayExcluded must be a boolean');
  }

  return deepFreeze({
    schemaVersion: 1,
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
    localArtifact: artifact(input.localArtifact),
    contentHash: nonEmptyString(input.contentHash, 'contentHash'),
    overlayExcluded: input.overlayExcluded,
    captureLatencyMs: finiteNumber(input.captureLatencyMs, 'captureLatencyMs'),
  });
}

export function cloneFrameLease(value: FrameLease): FrameLease {
  return validateFrameLease(JSON.parse(JSON.stringify(value)));
}
