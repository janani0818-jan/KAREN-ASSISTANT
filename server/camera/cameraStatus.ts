import type {
  CameraConnectionState,
  CameraSourceMode,
  CameraStatusInfo,
} from '../../src/types.ts';

/**
 * Tracks live runtime status for the camera subsystem without exposing private URLs
 * or storing captured frames.
 */
export class CameraStatusTracker {
  private state: CameraConnectionState = 'disconnected';
  private sourceMode: CameraSourceMode = 'ip_webcam';
  private lastFrameAt: string | null = null;
  private lastFrameBytes = 0;
  private lastFrameMime: string | null = null;
  private consecutiveErrors = 0;
  private lastError: string | null = null;
  private lastLatencyMs: number | null = null;

  setConnecting(sourceMode: CameraSourceMode = this.sourceMode): void {
    this.sourceMode = sourceMode;
    this.state = 'connecting';
    this.lastError = null;
  }

  recordSuccess(bytes: number, mimeType: string, latencyMs: number, sourceMode: CameraSourceMode): void {
    this.sourceMode = sourceMode;
    this.state = 'connected';
    this.lastFrameAt = new Date().toISOString();
    this.lastFrameBytes = bytes;
    this.lastFrameMime = mimeType;
    this.consecutiveErrors = 0;
    this.lastError = null;
    this.lastLatencyMs = latencyMs;
  }

  recordError(message: string): void {
    this.state = 'error';
    this.consecutiveErrors += 1;
    this.lastError = message;
  }

  setPaused(): void {
    this.state = 'paused';
  }

  resume(): void {
    if (this.state === 'paused') {
      this.state = this.lastFrameAt ? 'connected' : 'disconnected';
    }
  }

  setDisconnected(): void {
    this.state = 'disconnected';
    this.consecutiveErrors = 0;
    this.lastError = null;
  }

  getSnapshot(configured: boolean): CameraStatusInfo {
    return {
      state: this.state,
      configured,
      sourceMode: this.sourceMode,
      lastFrameAt: this.lastFrameAt,
      lastFrameBytes: this.lastFrameBytes,
      lastFrameMime: this.lastFrameMime,
      consecutiveErrors: this.consecutiveErrors,
      lastError: this.lastError,
      lastLatencyMs: this.lastLatencyMs,
    };
  }
}
