import {
  clampCameraTimeoutMs,
  clampVisionIntervalSec,
  deriveSnapshotUrl,
  validateCameraUrl,
} from '../../src/lib/visionLogic.ts';
import type { AllowedModel, KarenSettings } from '../../src/types.ts';

export interface ResolvedCameraConfig {
  configured: boolean;
  snapshotUrl: string | null;
  timeoutMs: number;
  intervalSec: number;
  visionModel: AllowedModel;
  error?: string;
}

/**
 * Resolves and validates camera/vision configuration from persistent Phase 1 SQLite settings.
 * Never hardcodes a phone IP address.
 */
export function resolveCameraConfig(settings: KarenSettings): ResolvedCameraConfig {
  const timeoutMs = clampCameraTimeoutMs(settings.cameraTimeoutMs);
  const intervalSec = clampVisionIntervalSec(settings.visionIntervalSec);
  const visionModel: AllowedModel =
    settings.visionModel === 'gemini-helium' ? 'gemini-helium' : 'gemini-3.5-flash-lite';

  const rawUrl = (settings.cameraUrl ?? '').trim();
  if (!rawUrl) {
    return {
      configured: false,
      snapshotUrl: null,
      timeoutMs,
      intervalSec,
      visionModel,
    };
  }

  const check = validateCameraUrl(rawUrl);
  if (!check.valid || !check.normalized) {
    return {
      configured: false,
      snapshotUrl: null,
      timeoutMs,
      intervalSec,
      visionModel,
      error: check.error ?? 'Invalid camera URL.',
    };
  }

  return {
    configured: true,
    snapshotUrl: deriveSnapshotUrl(check.normalized),
    timeoutMs,
    intervalSec,
    visionModel,
  };
}
