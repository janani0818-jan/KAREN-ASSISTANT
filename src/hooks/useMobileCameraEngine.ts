import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type CameraEngineStatus,
  type CameraPermissionState,
  shouldAutoResumeOnForeground,
} from '../lib/hudControllers';
import type { HudCameraFacing } from '../types';

interface UseMobileCameraEngineOptions {
  privacyLocked: boolean;
  onBeforeStart?: () => Promise<void>;
  onError?: (message: string | null) => void;
}

/**
 * Dedicated Android-compatible WebRTC camera engine mirroring CameraX lifecycle
 * semantics: explicit user permission request, rear/front switching, pause/resume,
 * background suspension & foreground recovery, offline-capable local preview, and
 * full MediaStreamTrack resource release on stop/unmount.
 */
export function useMobileCameraEngine({
  privacyLocked,
  onBeforeStart,
  onError,
}: UseMobileCameraEngineOptions) {
  const secureContext = typeof window !== 'undefined' ? window.isSecureContext : true;
  const mediaApiAvailable =
    typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  const [facing, setFacing] = useState<HudCameraFacing>('environment');
  const [engineStatus, setEngineStatus] = useState<CameraEngineStatus>('idle');
  const [permissionState, setPermissionState] = useState<CameraPermissionState>(() => {
    if (!secureContext) return 'insecure_context';
    if (!mediaApiAvailable) return 'unsupported';
    return 'prompt';
  });
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [resolutionLabel, setResolutionLabel] = useState<string | null>(null);
  const [activeTrackCount, setActiveTrackCount] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const statusRef = useRef<CameraEngineStatus>('idle');
  const facingRef = useRef<HudCameraFacing>('environment');
  const explicitlyStoppedRef = useRef(true);
  const privacyLockedRef = useRef(privacyLocked);

  useEffect(() => {
    statusRef.current = engineStatus;
  }, [engineStatus]);

  useEffect(() => {
    facingRef.current = facing;
  }, [facing]);

  useEffect(() => {
    privacyLockedRef.current = privacyLocked;
  }, [privacyLocked]);

  // Query browser camera permission status cleanly WITHOUT prompting the user
  useEffect(() => {
    if (!secureContext) {
      setPermissionState('insecure_context');
      return;
    }
    if (!mediaApiAvailable) {
      setPermissionState('unsupported');
      return;
    }
    let cancelled = false;
    const perms = navigator.permissions;
    if (perms?.query) {
      perms
        .query({ name: 'camera' as PermissionName })
        .then((status) => {
          if (cancelled) return;
          if (
            status.state === 'granted' ||
            status.state === 'denied' ||
            status.state === 'prompt'
          ) {
            setPermissionState(status.state);
          }
          status.onchange = () => {
            if (cancelled) return;
            if (
              status.state === 'granted' ||
              status.state === 'denied' ||
              status.state === 'prompt'
            ) {
              setPermissionState(status.state);
            }
          };
        })
        .catch(() => {
          // Safari/some WebViews do not support querying 'camera'; stay 'prompt'
        });
    }
    return () => {
      cancelled = true;
    };
  }, [mediaApiAvailable, secureContext]);

  const releaseTracks = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setActiveTrackCount(0);
    setResolutionLabel(null);
  }, []);

  const reportError = useCallback(
    (msg: string | null) => {
      setCameraError(msg);
      onError?.(msg);
    },
    [onError],
  );

  const startCamera = useCallback(
    async (requestedFacing: HudCameraFacing = facingRef.current): Promise<boolean> => {
      reportError(null);

      if (!secureContext) {
        setPermissionState('insecure_context');
        setEngineStatus('error');
        reportError(
          'Android browsers block live camera access on plain HTTP LAN addresses. Open KAREN over HTTPS (or USB adb reverse localhost:3000) or use Test with Image below.',
        );
        return false;
      }
      if (!mediaApiAvailable) {
        setPermissionState('unsupported');
        setEngineStatus('error');
        reportError(
          'This browser does not expose camera access (navigator.mediaDevices.getUserMedia). Use Android Chrome over HTTPS or upload a frame.',
        );
        return false;
      }

      releaseTracks();
      setEngineStatus('starting');
      explicitlyStoppedRef.current = false;

      try {
        await onBeforeStart?.().catch(() => {});
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: requestedFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        streamRef.current = stream;
        setFacing(requestedFacing);
        setPermissionState('granted');
        setActiveTrackCount(stream.getTracks().filter((t) => t.readyState === 'live').length);

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
          if (video.videoWidth > 0 && video.videoHeight > 0) {
            setResolutionLabel(`${video.videoWidth}×${video.videoHeight}`);
          } else {
            video.onloadedmetadata = () => {
              if (video.videoWidth > 0 && video.videoHeight > 0) {
                setResolutionLabel(`${video.videoWidth}×${video.videoHeight}`);
              }
            };
          }
        }

        setEngineStatus('active');
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to start camera.';
        if (/NotAllowedError|Permission/i.test(msg)) {
          setPermissionState('denied');
          reportError(
            'Camera permission was denied. Allow camera access in browser site settings and tap Start Camera again.',
          );
        } else if (/NotFoundError|DevicesNotFound/i.test(msg)) {
          reportError(
            'No camera hardware was detected on this device. You can upload a photo to test Dual HUD vision overlays.',
          );
        } else if (/NotReadableError|TrackStartError/i.test(msg)) {
          reportError(
            'Camera is currently busy in another app. Close the other camera app and tap Start Camera.',
          );
        } else {
          reportError(msg);
        }
        setEngineStatus('error');
        releaseTracks();
        return false;
      }
    },
    [mediaApiAvailable, onBeforeStart, releaseTracks, reportError, secureContext],
  );

  const pauseCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getVideoTracks()) {
        track.enabled = false;
      }
    }
    if (videoRef.current) {
      videoRef.current.pause();
    }
    if (streamRef.current) {
      setEngineStatus('paused');
    }
  }, []);

  const resumeCamera = useCallback(async (): Promise<boolean> => {
    if (streamRef.current) {
      for (const track of streamRef.current.getVideoTracks()) {
        track.enabled = true;
      }
      if (videoRef.current) {
        await videoRef.current.play().catch(() => {});
      }
      setEngineStatus('active');
      explicitlyStoppedRef.current = false;
      return true;
    }
    return startCamera(facingRef.current);
  }, [startCamera]);

  const stopCamera = useCallback(() => {
    explicitlyStoppedRef.current = true;
    releaseTracks();
    setEngineStatus('stopped');
  }, [releaseTracks]);

  const switchCamera = useCallback(async (): Promise<boolean> => {
    const nextFacing: HudCameraFacing = facingRef.current === 'environment' ? 'user' : 'environment';
    setFacing(nextFacing);
    if (statusRef.current === 'active' || statusRef.current === 'paused') {
      return startCamera(nextFacing);
    }
    return true;
  }, [startCamera]);

  // Android lifecycle handling: suspend camera when app backgrounds, recover cleanly on foreground return
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (statusRef.current === 'active') {
          releaseTracks();
          setEngineStatus('background_suspended');
        }
      } else if (
        shouldAutoResumeOnForeground({
          statusBeforeHide: statusRef.current,
          explicitlyStopped: explicitlyStoppedRef.current,
          privacyLocked: privacyLockedRef.current,
        })
      ) {
        void startCamera(facingRef.current);
      }
    };

    const handlePageHide = () => {
      if (streamRef.current) {
        releaseTracks();
        if (statusRef.current === 'active') {
          setEngineStatus('background_suspended');
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      releaseTracks();
    };
  }, [releaseTracks, startCamera]);

  const cameraActive = engineStatus === 'active' || engineStatus === 'paused';
  const cameraPaused = engineStatus === 'paused';

  return {
    videoRef,
    facing,
    engineStatus,
    permissionState,
    cameraActive,
    cameraPaused,
    cameraError,
    setCameraError,
    resolutionLabel,
    activeTrackCount,
    secureContext,
    mediaApiAvailable,
    startCamera,
    pauseCamera,
    resumeCamera,
    stopCamera,
    switchCamera,
  };
}
