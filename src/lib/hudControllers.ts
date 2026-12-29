import type { HudCameraFacing, HudDisplayMode } from '../types.ts';

export type CameraPermissionState =
  | 'prompt'
  | 'granted'
  | 'denied'
  | 'unsupported'
  | 'insecure_context';

export type CameraEngineStatus =
  | 'idle'
  | 'starting'
  | 'active'
  | 'paused'
  | 'background_suspended'
  | 'stopped'
  | 'error';

export interface DisplayModeController {
  switchToCameraHUD: () => void;
  switchToFullScreenVision: () => void;
  toggleDisplayMode: () => HudDisplayMode;
  getCurrentDisplayMode: () => HudDisplayMode;
  subscribe: (listener: (mode: HudDisplayMode) => void) => () => void;
}

/**
 * Reusable display-mode controller keeping mode transitions decoupled from
 * camera lifecycle state so switching views never recreates the camera stream.
 */
export function createDisplayModeController(
  initialMode: HudDisplayMode = 'camera_hud',
): DisplayModeController {
  let current: HudDisplayMode = initialMode;
  const listeners = new Set<(mode: HudDisplayMode) => void>();

  const setMode = (next: HudDisplayMode) => {
    if (current === next) return;
    current = next;
    for (const listener of listeners) {
      listener(current);
    }
  };

  return {
    switchToCameraHUD: () => setMode('camera_hud'),
    switchToFullScreenVision: () => setMode('fullscreen_vision'),
    toggleDisplayMode: () => {
      const next: HudDisplayMode =
        current === 'camera_hud' ? 'fullscreen_vision' : 'camera_hud';
      setMode(next);
      return next;
    },
    getCurrentDisplayMode: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export interface VisionFrameStats {
  inFlight: boolean;
  lastCaptureAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastFrameBytes: number;
  lastFrameWidth: number;
  lastFrameHeight: number;
  totalAnalyzed: number;
  droppedConcurrent: number;
  blockedOffline: number;
}

export interface VisionFrameGateDecision {
  allowed: boolean;
  reason?:
    | 'privacy_locked'
    | 'paused'
    | 'stopped'
    | 'in_flight'
    | 'offline'
    | 'interval_not_elapsed';
}

export interface VisionFrameGate {
  canDispatch: (params: {
    nowMs: number;
    intervalSec: number;
    isOnline: boolean;
    paused: boolean;
    privacyLocked: boolean;
    force?: boolean;
  }) => VisionFrameGateDecision;
  beginRequest: (nowMs: number) => void;
  endRequest: (result: {
    success: boolean;
    analyzedAt?: string;
    bytes?: number;
    width?: number;
    height?: number;
  }) => void;
  stop: () => void;
  resume: () => void;
  getStats: () => VisionFrameStats;
}

export function clampHudCaptureIntervalSec(raw: number): number {
  if (!Number.isFinite(raw)) return 4;
  return Math.min(30, Math.max(2, Math.round(raw)));
}

/**
 * Pure concurrency & scheduling gate for the Vision Frame Manager.
 * Guarantees single-flight requests, adjustable capture intervals,
 * offline skipping, and immediate stop/lock cancellation.
 */
export function createVisionFrameGate(): VisionFrameGate {
  let stopped = false;
  let lastAttemptMs = 0;
  let stats: VisionFrameStats = {
    inFlight: false,
    lastCaptureAttemptAt: null,
    lastSuccessAt: null,
    lastFrameBytes: 0,
    lastFrameWidth: 0,
    lastFrameHeight: 0,
    totalAnalyzed: 0,
    droppedConcurrent: 0,
    blockedOffline: 0,
  };

  return {
    canDispatch: ({ nowMs, intervalSec, isOnline, paused, privacyLocked, force }) => {
      if (privacyLocked) return { allowed: false, reason: 'privacy_locked' };
      if (stopped) return { allowed: false, reason: 'stopped' };
      if (paused && !force) return { allowed: false, reason: 'paused' };
      if (!isOnline) {
        stats = { ...stats, blockedOffline: stats.blockedOffline + 1 };
        return { allowed: false, reason: 'offline' };
      }
      if (stats.inFlight) {
        stats = { ...stats, droppedConcurrent: stats.droppedConcurrent + 1 };
        return { allowed: false, reason: 'in_flight' };
      }
      if (!force) {
        const minGapMs = clampHudCaptureIntervalSec(intervalSec) * 1000;
        if (lastAttemptMs > 0 && nowMs - lastAttemptMs < minGapMs) {
          return { allowed: false, reason: 'interval_not_elapsed' };
        }
      }
      return { allowed: true };
    },
    beginRequest: (nowMs) => {
      stopped = false;
      lastAttemptMs = nowMs;
      stats = {
        ...stats,
        inFlight: true,
        lastCaptureAttemptAt: new Date(nowMs).toISOString(),
      };
    },
    endRequest: ({ success, analyzedAt, bytes, width, height }) => {
      stats = {
        ...stats,
        inFlight: false,
        ...(success
          ? {
              lastSuccessAt: analyzedAt ?? new Date().toISOString(),
              totalAnalyzed: stats.totalAnalyzed + 1,
              lastFrameBytes: bytes ?? stats.lastFrameBytes,
              lastFrameWidth: width ?? stats.lastFrameWidth,
              lastFrameHeight: height ?? stats.lastFrameHeight,
            }
          : {}),
      };
    },
    stop: () => {
      stopped = true;
      stats = { ...stats, inFlight: false };
    },
    resume: () => {
      stopped = false;
    },
    getStats: () => ({ ...stats }),
  };
}

/**
 * Determines whether returning from Android background to foreground should
 * automatically recover the camera preview. Never restarts a camera that the
 * user paused, stopped, or locked via Privacy Off.
 */
export function shouldAutoResumeOnForeground(params: {
  statusBeforeHide: CameraEngineStatus;
  explicitlyStopped: boolean;
  privacyLocked: boolean;
}): boolean {
  if (params.privacyLocked || params.explicitlyStopped) return false;
  return params.statusBeforeHide === 'background_suspended';
}

export function describeCameraStatusLabel(
  status: CameraEngineStatus,
  facing: HudCameraFacing,
  permission: CameraPermissionState,
): string {
  const lens = facing === 'environment' ? 'Rear' : 'Front';
  if (permission === 'insecure_context') return 'HTTPS required';
  if (permission === 'unsupported') return 'No camera API';
  if (permission === 'denied') return 'Permission denied';

  switch (status) {
    case 'starting':
      return `Starting ${lens}...`;
    case 'active':
      return `Cam live · ${lens}`;
    case 'paused':
      return `Cam paused · ${lens}`;
    case 'background_suspended':
      return 'Paused (background)';
    case 'error':
      return 'Camera error';
    case 'stopped':
      return 'Cam stopped';
    case 'idle':
    default:
      return 'Cam off';
  }
}

export function formatFrameBytes(bytes: number): string {
  if (bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.round(bytes / 1024)} KB`;
}
