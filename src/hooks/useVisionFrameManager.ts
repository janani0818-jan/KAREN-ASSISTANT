import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import {
  clampHudCaptureIntervalSec,
  createVisionFrameGate,
  type VisionFrameGate,
  type VisionFrameStats,
} from '../lib/hudControllers';
import { captureVideoFrame } from '../lib/imageProcessor';
import type { HudVisionResult } from '../types';

interface UseVisionFrameManagerOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  cameraActive: boolean;
  cameraPaused: boolean;
  privacyLocked: boolean;
  autoScanEnabled: boolean;
  isOnline: boolean;
  intervalSec: number;
  lowBandwidthMode: boolean;
  serverBaseUrl: string;
  pairingToken: string;
  uploadedFrame: { base64: string; width: number; height: number } | null;
  onResult: (result: HudVisionResult, options: { speak?: boolean }) => void;
  onError: (message: string) => void;
}

/**
 * Coordinates single-flight frame capture, resizing/compression, scheduled
 * sampling, offline deferral, and immediate cancellation on Stop Vision.
 * Never fabricates recognition results.
 */
export function useVisionFrameManager({
  videoRef,
  cameraActive,
  cameraPaused,
  privacyLocked,
  autoScanEnabled,
  isOnline,
  intervalSec,
  lowBandwidthMode,
  serverBaseUrl,
  pairingToken,
  uploadedFrame,
  onResult,
  onError,
}: UseVisionFrameManagerOptions) {
  const gateRef = useRef<VisionFrameGate | null>(null);
  if (!gateRef.current) {
    gateRef.current = createVisionFrameGate();
  }
  const abortRef = useRef<AbortController | null>(null);

  const [analyzing, setAnalyzing] = useState(false);
  const [frameStats, setFrameStats] = useState<VisionFrameStats>(() =>
    gateRef.current!.getStats(),
  );

  const syncStats = useCallback(() => {
    setFrameStats(gateRef.current!.getStats());
  }, []);

  const stopTransmission = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    gateRef.current!.stop();
    setAnalyzing(false);
    syncStats();
  }, [syncStats]);

  const resumeTransmission = useCallback(() => {
    gateRef.current!.resume();
    syncStats();
  }, [syncStats]);

  const captureCurrentVideoFrame = useCallback((): {
    base64: string;
    width: number;
    height: number;
    bytes: number;
  } | null => {
    const video = videoRef.current;
    if (!video || !cameraActive || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }
    try {
      const maxDim = lowBandwidthMode ? 640 : 960;
      const quality = lowBandwidthMode ? 0.62 : 0.78;
      const frame = captureVideoFrame(video, maxDim, quality);
      return {
        base64: frame.base64,
        width: frame.width,
        height: frame.height,
        bytes: frame.bytes,
      };
    } catch {
      return null;
    }
  }, [cameraActive, lowBandwidthMode, videoRef]);

  const analyzeFrame = useCallback(
    async (options: { question?: string; force?: boolean; speak?: boolean }) => {
      const gate = gateRef.current!;
      const decision = gate.canDispatch({
        nowMs: Date.now(),
        intervalSec,
        isOnline,
        paused: cameraPaused && !uploadedFrame,
        privacyLocked,
        force: options.force,
      });

      if (!decision.allowed) {
        syncStats();
        if (options.force) {
          if (decision.reason === 'privacy_locked') {
            onError('Privacy shutdown is active. Start the camera manually to resume.');
          } else if (decision.reason === 'offline') {
            onError(
              'Offline: live local camera preview stays available, but AI analysis requires an internet connection.',
            );
          } else if (decision.reason === 'paused') {
            onError('Vision is paused. Tap Resume to analyze new frames.');
          }
        }
        return;
      }

      const frame = uploadedFrame
        ? {
            ...uploadedFrame,
            bytes: Math.floor((uploadedFrame.base64.length * 3) / 4),
          }
        : captureCurrentVideoFrame();

      if (!frame) {
        if (options.force) {
          onError('Start the camera or upload an image frame first.');
        }
        return;
      }

      gate.beginRequest(Date.now());
      setAnalyzing(true);
      syncStats();

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const result = await api.analyzeHudFrame(
          {
            imageBase64: frame.base64,
            question: options.question,
            force: options.force,
            sourceMode: uploadedFrame ? 'uploaded_image' : 'browser_webcam',
            width: frame.width,
            height: frame.height,
          },
          {
            baseUrl: serverBaseUrl,
            token: pairingToken,
            signal: controller.signal,
          },
        );
        gate.endRequest({
          success: true,
          analyzedAt: result.analyzedAt,
          bytes: frame.bytes,
          width: frame.width,
          height: frame.height,
        });
        onResult(result, { speak: options.speak });
      } catch (err) {
        gate.endRequest({ success: false });
        if ((err as Error)?.name !== 'AbortError') {
          onError(err instanceof Error ? err.message : 'Unable to analyze HUD frame.');
        }
      } finally {
        setAnalyzing(false);
        abortRef.current = null;
        syncStats();
      }
    },
    [
      cameraPaused,
      captureCurrentVideoFrame,
      intervalSec,
      isOnline,
      onError,
      onResult,
      pairingToken,
      privacyLocked,
      serverBaseUrl,
      syncStats,
      uploadedFrame,
    ],
  );

  // Sampled-frame interval loop (never blocks preview; pauses immediately when offline or paused)
  useEffect(() => {
    if (!cameraActive || cameraPaused || privacyLocked || !autoScanEnabled || !isOnline) {
      return;
    }
    const intervalMs = clampHudCaptureIntervalSec(intervalSec) * 1000;
    const timer = window.setInterval(() => {
      void analyzeFrame({ force: false, speak: false });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [analyzeFrame, autoScanEnabled, cameraActive, cameraPaused, intervalSec, isOnline, privacyLocked]);

  // Abort in-flight frame upload on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  return {
    analyzing,
    frameStats,
    analyzeFrame,
    stopTransmission,
    resumeTransmission,
  };
}
