import crypto from 'node:crypto';
import { shouldSkipDuplicateFrame } from '../../src/lib/visionLogic.ts';
import { CONTEXT_PROFILES } from '../../src/lib/standaloneLogic.ts';
import type {
  CameraSourceMode,
  HudVisionResult,
  KarenSettings,
  VisionAnalysisResult,
} from '../../src/types.ts';
import { fetchCameraSnapshot } from '../camera/cameraClient.ts';
import { resolveCameraConfig } from '../camera/cameraConfig.ts';
import { CameraStatusTracker } from '../camera/cameraStatus.ts';
import { analyzeHudFrame, analyzeImageFrame } from '../vision/visionEngine.ts';
import { sanitizeVisionQuestion } from '../vision/visionPrompts.ts';

export interface VisionControllerEvents {
  onStatus?: (state: { inFlight: boolean; paused: boolean; privacyLocked: boolean }) => void;
  onHudAnalysis?: (result: HudVisionResult) => void;
  onError?: (message: string) => void;
  onPrivacyShutdown?: () => void;
}

/**
 * Coordinates Phase 2 camera ingestion, single-flight vision analysis, duplicate-frame
 * skipping, and privacy-safe in-memory state. Designed with source-mode abstraction so
 * future Phase 8 smart-glasses frames plug directly into analyzeProvidedFrame().
 */
class VisionController {
  private readonly statusTracker = new CameraStatusTracker();
  private inFlight = false;
  private paused = false;
  private privacyLocked = false;
  private lastAnalyzedHash: string | null = null;
  private lastResult: VisionAnalysisResult | null = null;
  private lastHudHash: string | null = null;
  private lastHudResult: HudVisionResult | null = null;
  private events: VisionControllerEvents = {};

  setEventHooks(hooks: VisionControllerEvents): void {
    this.events = hooks;
  }

  getHudSnapshot() {
    return {
      inFlight: this.inFlight,
      paused: this.paused,
      privacyLocked: this.privacyLocked,
    };
  }

  private emitStatus(): void {
    this.events.onStatus?.(this.getHudSnapshot());
  }

  getStatus(settings: KarenSettings) {
    const cfg = resolveCameraConfig(settings);
    return {
      camera: this.statusTracker.getSnapshot(cfg.configured),
      inFlight: this.inFlight,
      paused: this.paused,
      privacyLocked: this.privacyLocked,
      lastResult: this.lastResult,
      lastHudResult: this.lastHudResult,
      resolvedIntervalSec: cfg.intervalSec,
      resolvedModel: cfg.visionModel,
      resolvedTimeoutMs: cfg.timeoutMs,
      configError: cfg.error ?? null,
    };
  }

  setPaused(paused: boolean): void {
    if (!paused && this.privacyLocked) {
      throw new Error('Privacy shutdown is active. Restart the camera manually to resume.');
    }
    this.paused = paused;
    if (paused) {
      this.statusTracker.setPaused();
    } else {
      this.statusTracker.resume();
    }
    this.emitStatus();
  }

  triggerPrivacyShutdown(): void {
    this.paused = true;
    this.privacyLocked = true;
    this.lastAnalyzedHash = null;
    this.lastHudHash = null;
    this.lastHudResult = null;
    this.statusTracker.setDisconnected();
    this.events.onPrivacyShutdown?.();
    this.emitStatus();
  }

  clearPrivacyShutdown(): void {
    this.privacyLocked = false;
    this.paused = false;
    this.emitStatus();
  }

  stop(): void {
    this.paused = this.privacyLocked;
    this.lastAnalyzedHash = null;
    this.lastHudHash = null;
    this.statusTracker.setDisconnected();
    this.emitStatus();
  }

  async testConnection(settings: KarenSettings) {
    const cfg = resolveCameraConfig(settings);
    if (!cfg.configured || !cfg.snapshotUrl) {
      const msg = cfg.error ?? 'Camera URL is not configured yet. Enter your Android IP Webcam URL first.';
      this.statusTracker.recordError(msg);
      throw new Error(msg);
    }

    this.statusTracker.setConnecting('ip_webcam');
    try {
      const frame = await fetchCameraSnapshot(cfg.snapshotUrl, cfg.timeoutMs);
      this.statusTracker.recordSuccess(frame.bytes, frame.mimeType, frame.latencyMs, 'ip_webcam');
      return {
        ok: true,
        status: this.statusTracker.getSnapshot(true),
        frameBytes: frame.bytes,
        mimeType: frame.mimeType,
        latencyMs: frame.latencyMs,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach camera.';
      this.statusTracker.recordError(msg);
      throw new Error(msg);
    }
  }

  async fetchPreviewFrame(settings: KarenSettings) {
    if (this.paused) {
      throw new Error('Camera is paused. Resume to retrieve new frames.');
    }
    const cfg = resolveCameraConfig(settings);
    if (!cfg.configured || !cfg.snapshotUrl) {
      const msg = cfg.error ?? 'Camera URL is not configured.';
      this.statusTracker.recordError(msg);
      throw new Error(msg);
    }

    try {
      const frame = await fetchCameraSnapshot(cfg.snapshotUrl, cfg.timeoutMs);
      this.statusTracker.recordSuccess(frame.bytes, frame.mimeType, frame.latencyMs, 'ip_webcam');
      return frame;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Snapshot fetch failed.';
      this.statusTracker.recordError(msg);
      throw new Error(msg);
    }
  }

  async analyzeFromIpWebcam(
    settings: KarenSettings,
    options: { question?: string; force?: boolean },
  ): Promise<VisionAnalysisResult> {
    if (this.privacyLocked) {
      throw new Error('Privacy shutdown is active. Restart the camera manually to resume.');
    }
    if (this.paused) {
      throw new Error('Visual analysis is paused. Resume to analyze camera frames.');
    }
    if (this.inFlight) {
      throw new Error('A visual analysis request is already running. Wait for it to finish.');
    }

    const cfg = resolveCameraConfig(settings);
    if (!cfg.configured || !cfg.snapshotUrl) {
      const msg = cfg.error ?? 'Camera URL is not configured.';
      this.statusTracker.recordError(msg);
      throw new Error(msg);
    }

    this.inFlight = true;
    try {
      const frame = await fetchCameraSnapshot(cfg.snapshotUrl, cfg.timeoutMs);
      this.statusTracker.recordSuccess(frame.bytes, frame.mimeType, frame.latencyMs, 'ip_webcam');

      if (shouldSkipDuplicateFrame(frame.sha256Short, this.lastAnalyzedHash, Boolean(options.force)) && this.lastResult) {
        return {
          ...this.lastResult,
          skippedDuplicate: true,
        };
      }

      const question = sanitizeVisionQuestion(options.question);
      const output = await analyzeImageFrame({
        base64Data: frame.base64,
        mimeType: frame.mimeType,
        question,
        model: cfg.visionModel,
      });

      this.lastAnalyzedHash = frame.sha256Short;
      const result: VisionAnalysisResult = {
        id: `vis_${crypto.randomUUID().slice(0, 10)}`,
        question,
        answer: output.answer,
        model: output.model,
        analyzedAt: new Date().toISOString(),
        durationMs: output.durationMs,
        sourceMode: 'ip_webcam',
      };
      this.lastResult = result;
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete visual analysis.';
      if (/Camera |Endpoint |Snapshot /i.test(msg)) {
        this.statusTracker.recordError(msg);
      }
      throw new Error(msg);
    } finally {
      this.inFlight = false;
    }
  }

  async analyzeProvidedFrame(
    settings: KarenSettings,
    payload: {
      base64Data: string;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      question?: string;
      sourceMode: CameraSourceMode;
      force?: boolean;
      frameWidth?: number;
      frameHeight?: number;
    },
  ): Promise<VisionAnalysisResult> {
    if (this.privacyLocked && payload.sourceMode !== 'uploaded_image') {
      throw new Error('Privacy shutdown is active. Restart the camera manually to resume.');
    }
    if (this.paused && payload.sourceMode !== 'uploaded_image') {
      throw new Error('Visual analysis is paused. Resume to analyze camera frames.');
    }
    if (this.inFlight) {
      throw new Error('A visual analysis request is already running. Wait for it to finish.');
    }

    const cfg = resolveCameraConfig(settings);
    const frameHash = crypto.createHash('sha256').update(payload.base64Data).digest('hex').slice(0, 16);

    if (shouldSkipDuplicateFrame(frameHash, this.lastAnalyzedHash, Boolean(payload.force)) && this.lastResult) {
      return {
        ...this.lastResult,
        skippedDuplicate: true,
      };
    }

    this.inFlight = true;
    try {
      const question = sanitizeVisionQuestion(payload.question);
      const output = await analyzeImageFrame({
        base64Data: payload.base64Data,
        mimeType: payload.mimeType,
        question,
        model: cfg.visionModel,
      });

      this.lastAnalyzedHash = frameHash;
      const result: VisionAnalysisResult = {
        id: `vis_${crypto.randomUUID().slice(0, 10)}`,
        question,
        answer: output.answer,
        model: output.model,
        analyzedAt: new Date().toISOString(),
        durationMs: output.durationMs,
        sourceMode: payload.sourceMode,
        frameWidth: payload.frameWidth,
        frameHeight: payload.frameHeight,
      };
      this.lastResult = result;
      return result;
    } finally {
      this.inFlight = false;
    }
  }

  async analyzeHudProvidedFrame(
    settings: KarenSettings,
    payload: {
      base64Data: string;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      question?: string;
      sourceMode: CameraSourceMode;
      force?: boolean;
      frameWidth?: number;
      frameHeight?: number;
    },
  ): Promise<HudVisionResult> {
    if (this.privacyLocked) {
      throw new Error('Privacy shutdown is active. Restart the camera manually to resume.');
    }
    if (this.paused && payload.sourceMode !== 'uploaded_image') {
      throw new Error('Visual analysis is paused. Resume to analyze camera frames.');
    }
    if (this.inFlight) {
      throw new Error('A visual analysis request is already running. Wait for it to finish.');
    }

    const cfg = resolveCameraConfig(settings);
    const frameHash = crypto.createHash('sha256').update(payload.base64Data).digest('hex').slice(0, 16);

    if (
      !payload.question?.trim() &&
      shouldSkipDuplicateFrame(frameHash, this.lastHudHash, Boolean(payload.force)) &&
      this.lastHudResult
    ) {
      return {
        ...this.lastHudResult,
        skippedDuplicate: true,
      };
    }

    this.inFlight = true;
    this.emitStatus();
    try {
      const profileSpec =
        CONTEXT_PROFILES[settings.activeContextProfile] ?? CONTEXT_PROFILES.default;
      const output = await analyzeHudFrame({
        base64Data: payload.base64Data,
        mimeType: payload.mimeType,
        question: payload.question,
        model: cfg.visionModel,
        profileGuidance: profileSpec.systemGuidance,
      });

      this.lastHudHash = frameHash;
      const result: HudVisionResult = {
        id: `hud_${crypto.randomUUID().slice(0, 10)}`,
        question: payload.question?.trim() || 'Scene scan',
        sceneSummary: output.sceneSummary,
        observation: output.observation,
        ...(output.spatialNote ? { spatialNote: output.spatialNote } : {}),
        ...(output.ocrText ? { ocrText: output.ocrText } : {}),
        objects: output.objects,
        uncertain: output.uncertain,
        model: output.model,
        analyzedAt: new Date().toISOString(),
        durationMs: output.durationMs,
        sourceMode: payload.sourceMode,
        frameWidth: payload.frameWidth,
        frameHeight: payload.frameHeight,
      };
      this.lastHudResult = result;
      this.events.onHudAnalysis?.(result);
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to analyze HUD frame.';
      this.events.onError?.(msg);
      throw new Error(msg);
    } finally {
      this.inFlight = false;
      this.emitStatus();
    }
  }
}

export const visionController = new VisionController();
