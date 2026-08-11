import {
  type CaptureArmRequest,
  type CaptureCommitRequest,
} from './frame_capture_worker_client';
import { type FrameLease, type GestureGeometry, validateFrameLease } from './frame_lease';

export type CaptureCommitState =
  | 'idle'
  | 'arming'
  | 'armed'
  | 'committing'
  | 'committed'
  | 'failed'
  | 'cancelled';

export interface CaptureArmEnvelope extends CaptureArmRequest {
  gestureToken: string;
}

export interface GestureCompletion {
  gestureToken: string;
  committedAtMonotonicMs: number;
  committedAtUtcMs?: number;
  gesture: GestureGeometry;
  reason?: string;
  sessionGesture?: unknown;
}

export interface CaptureProvider {
  arm(request: CaptureArmRequest): Promise<void>;
  commit(request: CaptureCommitRequest): Promise<unknown>;
  cancel(epochId: string): Promise<void>;
}

export interface CaptureCommitFailure {
  code: 'frame_arm_failed' | 'frame_commit_failed' | 'session_start_failed' | 'frame_cancel_failed';
  epochId: string;
  message: string;
}

export interface CaptureCommitCoordinatorOptions {
  provider: CaptureProvider;
  releaseOverlay: (gestureToken: string) => void | Promise<void>;
  beginSession: (gesture: GestureCompletion, lease: FrameLease) => void | Promise<void>;
  reportFailure?: (failure: CaptureCommitFailure) => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function detachedArm(request: CaptureArmEnvelope): CaptureArmEnvelope {
  return {
    gestureToken: request.gestureToken,
    epochId: request.epochId,
    targetWindow: { ...request.targetWindow },
    surfaceBoundsPx: [...request.surfaceBoundsPx],
    displayId: request.displayId,
    scaleFactor: request.scaleFactor,
    overlayExcluded: request.overlayExcluded,
  };
}

export class CaptureCommitCoordinator {
  state: CaptureCommitState = 'idle';
  private readonly provider: CaptureProvider;
  private readonly releaseOverlayCallback: (gestureToken: string) => void | Promise<void>;
  private readonly beginSessionCallback: (
    gesture: GestureCompletion,
    lease: FrameLease,
  ) => void | Promise<void>;
  private readonly reportFailureCallback?: (failure: CaptureCommitFailure) => void;
  private active: CaptureArmEnvelope | null = null;
  private readonly releasedGestureTokens = new Set<string>();

  constructor({ provider, releaseOverlay, beginSession, reportFailure }: CaptureCommitCoordinatorOptions) {
    this.provider = provider;
    this.releaseOverlayCallback = releaseOverlay;
    this.beginSessionCallback = beginSession;
    this.reportFailureCallback = reportFailure;
  }

  async arm(request: CaptureArmEnvelope): Promise<void> {
    if (!request.gestureToken.trim()) throw new Error('gesture_token_required');
    if (['arming', 'armed', 'committing'].includes(this.state)) {
      throw new Error('capture_epoch_active');
    }
    const active = detachedArm(request);
    this.active = active;
    this.state = 'arming';
    try {
      await this.provider.arm({
        epochId: active.epochId,
        targetWindow: active.targetWindow,
        surfaceBoundsPx: active.surfaceBoundsPx,
        displayId: active.displayId,
        scaleFactor: active.scaleFactor,
        overlayExcluded: active.overlayExcluded,
      });
      if (this.state === 'arming' && this.active === active) this.state = 'armed';
    } catch (error) {
      if (this.active === active) this.state = 'failed';
      await this.releaseOverlay(active);
      this.report({
        code: 'frame_arm_failed',
        epochId: active.epochId,
        message: errorMessage(error),
      });
      throw error;
    }
  }

  async complete(completion: GestureCompletion): Promise<FrameLease | null> {
    const active = this.active;
    if (active === null) throw new Error('capture_epoch_not_armed');
    if (completion.gestureToken !== active.gestureToken) throw new Error('stale_gesture_token');
    if (this.state !== 'armed') throw new Error('completion_already_started');
    this.state = 'committing';

    let lease: FrameLease;
    try {
      const rawLease = await this.provider.commit({
        epochId: active.epochId,
        committedAtMonotonicMs: completion.committedAtMonotonicMs,
        committedAtUtcMs: completion.committedAtUtcMs,
        gesture: completion.gesture,
      });
      if (this.completionWasCancelled(active)) return null;
      lease = validateFrameLease(rawLease);
    } catch (error) {
      if (this.completionWasCancelled(active)) return null;
      this.state = 'failed';
      await this.releaseOverlay(active);
      this.report({
        code: 'frame_commit_failed',
        epochId: active.epochId,
        message: errorMessage(error),
      });
      throw error;
    }

    this.state = 'committed';
    await this.releaseOverlay(active);
    try {
      await this.beginSessionCallback(completion, lease);
      return lease;
    } catch (error) {
      this.state = 'failed';
      this.report({
        code: 'session_start_failed',
        epochId: active.epochId,
        message: errorMessage(error),
      });
      throw error;
    }
  }

  async cancel(gestureToken: string): Promise<void> {
    const active = this.active;
    if (active === null) return;
    if (gestureToken !== active.gestureToken) throw new Error('stale_gesture_token');
    if (this.state === 'cancelled') return;
    this.state = 'cancelled';
    try {
      await this.provider.cancel(active.epochId);
    } catch (error) {
      this.report({
        code: 'frame_cancel_failed',
        epochId: active.epochId,
        message: errorMessage(error),
      });
    } finally {
      await this.releaseOverlay(active);
    }
  }

  private async releaseOverlay(active: CaptureArmEnvelope): Promise<void> {
    if (this.releasedGestureTokens.has(active.gestureToken)) return;
    this.releasedGestureTokens.add(active.gestureToken);
    if (this.releasedGestureTokens.size > 64) {
      const oldest = this.releasedGestureTokens.values().next().value;
      if (oldest !== undefined) this.releasedGestureTokens.delete(oldest);
    }
    await this.releaseOverlayCallback(active.gestureToken);
  }

  private completionWasCancelled(active: CaptureArmEnvelope): boolean {
    return this.state === 'cancelled' || this.active !== active;
  }

  private report(failure: CaptureCommitFailure): void {
    try {
      this.reportFailureCallback?.(Object.freeze({ ...failure }));
    } catch {
      // Diagnostics must not replace the primary state transition or error.
    }
  }
}
