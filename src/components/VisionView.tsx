import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Eye,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  Send,
  Square,
  Upload,
  Volume2,
  Wifi,
} from 'lucide-react';
import { api } from '../lib/api';
import { captureVideoFrame, processImageBlob, processImageFile, type ProcessedFrame } from '../lib/imageProcessor';
import {
  clampCameraTimeoutMs,
  clampVisionIntervalSec,
  formatSafeCameraLabel,
  VISION_QUESTION_PRESETS,
} from '../lib/visionLogic';
import type {
  AllowedModel,
  CameraSourceMode,
  CameraStatusInfo,
  KarenSettings,
  VisionAnalysisResult,
} from '../types';

interface VisionViewProps {
  settings: KarenSettings;
  listening: boolean;
  transcribing: boolean;
  speaking: boolean;
  voiceCapturedQuestion: { id: number; text: string } | null;
  onStartVoiceQuestion: () => void;
  onSpeakText: (text: string) => void;
  onStopSpeaking: () => void;
  onUpdateSettings: (patch: Partial<KarenSettings>) => Promise<void>;
}

const INITIAL_CAMERA_STATUS: CameraStatusInfo = {
  state: 'disconnected',
  configured: false,
  sourceMode: 'ip_webcam',
  lastFrameAt: null,
  lastFrameBytes: 0,
  lastFrameMime: null,
  consecutiveErrors: 0,
  lastError: null,
  lastLatencyMs: null,
};

export function VisionView({
  settings,
  listening,
  transcribing,
  speaking,
  voiceCapturedQuestion,
  onStartVoiceQuestion,
  onSpeakText,
  onStopSpeaking,
  onUpdateSettings,
}: VisionViewProps) {
  const [sourceMode, setSourceMode] = useState<CameraSourceMode>('ip_webcam');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraPaused, setCameraPaused] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<CameraStatusInfo>(INITIAL_CAMERA_STATUS);

  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [lastFrame, setLastFrame] = useState<ProcessedFrame | null>(null);

  const [continuousActive, setContinuousActive] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<VisionAnalysisResult | null>(null);
  const [visionError, setVisionError] = useState<string | null>(null);
  const [visionNotice, setVisionNotice] = useState<string | null>(null);
  const [question, setQuestion] = useState('');

  // Editable config fields (saved cleanly to SQLite via Phase 1 settings endpoint)
  const [urlDraft, setUrlDraft] = useState(settings.cameraUrl);
  const [timeoutDraft, setTimeoutDraft] = useState(String(settings.cameraTimeoutMs));
  const [intervalDraft, setIntervalDraft] = useState(String(settings.visionIntervalSec));
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingConn, setTestingConn] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inFlightRef = useRef(false);
  const lastVoiceIdRef = useRef<number>(0);

  useEffect(() => {
    setUrlDraft(settings.cameraUrl);
    setTimeoutDraft(String(settings.cameraTimeoutMs));
    setIntervalDraft(String(settings.visionIntervalSec));
  }, [settings.cameraUrl, settings.cameraTimeoutMs, settings.visionIntervalSec]);

  const loadStatus = useCallback(async () => {
    try {
      const s = await api.getVisionStatus();
      setCameraStatus(s.camera);
      if (s.lastResult) {
        setAnalysisResult(s.lastResult);
      }
    } catch {
      // ignore transient status poll error
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const stopWebcamStream = useCallback(() => {
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Ensure camera & continuous loop always stop cleanly on unmount (privacy guarantee)
  useEffect(() => {
    return () => {
      stopWebcamStream();
      api.controlCamera('stop').catch(() => {});
    };
  }, [stopWebcamStream]);

  const fetchIpWebcamFrame = useCallback(async (): Promise<ProcessedFrame | null> => {
    try {
      const response = await fetch(`/api/camera/snapshot?t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body?.error || `Snapshot failed (${response.status})`);
      }
      const blob = await response.blob();
      const processed = await processImageBlob(blob, 1024, 0.82);
      const latencyHeader = Number(response.headers.get('X-Frame-Latency-Ms') ?? '0');
      setPreviewDataUrl(processed.dataUrl);
      setLastFrame(processed);
      setCameraStatus((prev) => ({
        ...prev,
        state: 'connected',
        configured: true,
        sourceMode: 'ip_webcam',
        lastFrameAt: new Date().toISOString(),
        lastFrameBytes: processed.bytes,
        lastFrameMime: processed.mimeType,
        consecutiveErrors: 0,
        lastError: null,
        lastLatencyMs: latencyHeader || prev.lastLatencyMs,
      }));
      return processed;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch snapshot from IP Webcam.';
      setCameraStatus((prev) => ({
        ...prev,
        state: 'error',
        consecutiveErrors: prev.consecutiveErrors + 1,
        lastError: msg,
      }));
      setVisionError(msg);
      return null;
    }
  }, []);

  const handleStartCamera = async () => {
    setVisionError(null);
    setVisionNotice(null);

    if (sourceMode === 'browser_webcam') {
      if (!navigator.mediaDevices?.getUserMedia) {
        setVisionError('Browser camera access is unavailable. Try Upload Image or IP Webcam.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        webcamStreamRef.current = stream;
        setCameraActive(true);
        setCameraPaused(false);
        setCameraStatus({
          state: 'connected',
          configured: true,
          sourceMode: 'browser_webcam',
          lastFrameAt: new Date().toISOString(),
          lastFrameBytes: 0,
          lastFrameMime: 'image/jpeg',
          consecutiveErrors: 0,
          lastError: null,
          lastLatencyMs: null,
        });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch {
        setVisionError(
          'Camera permission was denied or no camera device was found. You can also upload an image to test AI vision immediately.',
        );
      }
      return;
    }

    if (sourceMode === 'uploaded_image') {
      fileInputRef.current?.click();
      return;
    }

    // Android IP Webcam mode
    if (!settings.cameraUrl.trim()) {
      setVisionError('Enter your Android IP Webcam URL below and click Save & test first.');
      return;
    }

    await api.controlCamera('resume').catch(() => {});
    setCameraActive(true);
    setCameraPaused(false);
    await fetchIpWebcamFrame();
  };

  const handlePauseCamera = async () => {
    setCameraPaused(true);
    setContinuousActive(false);
    if (sourceMode === 'browser_webcam' && videoRef.current) {
      videoRef.current.pause();
    } else if (sourceMode === 'ip_webcam') {
      const updated = await api.controlCamera('pause').catch(() => null);
      if (updated) setCameraStatus(updated.camera);
    }
    setCameraStatus((prev) => ({ ...prev, state: 'paused' }));
    setVisionNotice('Camera paused — no frames will be captured or transmitted.');
  };

  const handleStopCamera = async () => {
    setContinuousActive(false);
    setCameraActive(false);
    setCameraPaused(false);
    stopWebcamStream();
    setPreviewDataUrl(null);
    setLastFrame(null);
    const updated = await api.controlCamera('stop').catch(() => null);
    if (updated) {
      setCameraStatus(updated.camera);
    } else {
      setCameraStatus(INITIAL_CAMERA_STATUS);
    }
    setVisionNotice('Camera stopped and in-memory preview cleared.');
  };

  // Re-attach webcam stream once the <video> element mounts
  useEffect(() => {
    if (sourceMode === 'browser_webcam' && cameraActive && !cameraPaused && videoRef.current && webcamStreamRef.current) {
      videoRef.current.srcObject = webcamStreamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [cameraActive, cameraPaused, sourceMode]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.target;
    const file = inputEl.files?.[0];
    if (!file) return;
    setVisionError(null);
    setVisionNotice(null);
    try {
      const frame = await processImageFile(file, 1024, 0.82);
      setPreviewDataUrl(frame.dataUrl);
      setLastFrame(frame);
      setCameraActive(true);
      setCameraPaused(false);
      setCameraStatus({
        state: 'connected',
        configured: true,
        sourceMode: 'uploaded_image',
        lastFrameAt: new Date().toISOString(),
        lastFrameBytes: frame.bytes,
        lastFrameMime: frame.mimeType,
        consecutiveErrors: 0,
        lastError: null,
        lastLatencyMs: null,
      });
      setVisionNotice(`Loaded image in memory (${frame.width}×${frame.height}, ~${Math.round(frame.bytes / 1024)} KB). Not saved to disk.`);
    } catch (err) {
      setVisionError(err instanceof Error ? err.message : 'Unable to read image file.');
    } finally {
      inputEl.value = '';
    }
  };

  const runAnalysis = useCallback(
    async (promptText?: string, force = false, silentOnDuplicate = false) => {
      if (inFlightRef.current) return;
      if (cameraPaused) {
        setVisionError('Camera is paused. Resume before running visual analysis.');
        return;
      }

      inFlightRef.current = true;
      setAnalyzing(true);
      setVisionError(null);

      try {
        const effectiveQuestion = (promptText ?? question).trim() || undefined;
        let result: VisionAnalysisResult;

        if (sourceMode === 'browser_webcam') {
          if (!videoRef.current || !cameraActive) {
            throw new Error('Start the browser camera first before analyzing.');
          }
          const frame = captureVideoFrame(videoRef.current, 1024, 0.8);
          setPreviewDataUrl(frame.dataUrl);
          setLastFrame(frame);
          result = await api.analyzeVision({
            question: effectiveQuestion,
            force,
            imageBase64: frame.base64,
            sourceMode: 'browser_webcam',
            width: frame.width,
            height: frame.height,
          });
        } else if (sourceMode === 'uploaded_image') {
          if (!lastFrame) {
            throw new Error('Select an image first to run visual analysis.');
          }
          result = await api.analyzeVision({
            question: effectiveQuestion,
            force: true,
            imageBase64: lastFrame.base64,
            sourceMode: 'uploaded_image',
            width: lastFrame.width,
            height: lastFrame.height,
          });
        } else {
          // Android IP Webcam — fetch fresh frame through server (resized preview kept synced)
          const frame = await fetchIpWebcamFrame();
          if (!frame) {
            throw new Error('Could not retrieve a frame from IP Webcam.');
          }
          result = await api.analyzeVision({
            question: effectiveQuestion,
            force,
            imageBase64: frame.base64,
            sourceMode: 'ip_webcam',
            width: frame.width,
            height: frame.height,
          });
        }

        if (result.skippedDuplicate) {
          if (!silentOnDuplicate) {
            setVisionNotice('Frame unchanged since last analysis — skipped duplicate API request.');
          }
          return;
        }

        setAnalysisResult(result);
        setVisionNotice(null);
        if (settings.visionAutoSpeak && result.answer) {
          onSpeakText(result.answer);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Visual analysis failed.';
        setVisionError(msg);
      } finally {
        inFlightRef.current = false;
        setAnalyzing(false);
      }
    },
    [cameraActive, cameraPaused, fetchIpWebcamFrame, lastFrame, onSpeakText, question, settings.visionAutoSpeak, sourceMode],
  );

  // Trigger analysis automatically when a voice question is captured inside Vision view
  useEffect(() => {
    if (!voiceCapturedQuestion || voiceCapturedQuestion.id === lastVoiceIdRef.current) return;
    lastVoiceIdRef.current = voiceCapturedQuestion.id;
    setQuestion(voiceCapturedQuestion.text);
    runAnalysis(voiceCapturedQuestion.text, true, false);
  }, [runAnalysis, voiceCapturedQuestion]);

  // Periodic IP Webcam preview polling (lightweight snapshot refresh while active & unpaused)
  useEffect(() => {
    if (sourceMode !== 'ip_webcam' || !cameraActive || cameraPaused) return;
    const pollMs = Math.max(2000, Math.min(5000, settings.visionIntervalSec * 500));
    const timer = window.setInterval(() => {
      if (!inFlightRef.current) {
        fetchIpWebcamFrame().catch(() => {});
      }
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [cameraActive, cameraPaused, fetchIpWebcamFrame, settings.visionIntervalSec, sourceMode]);

  // User-controlled continuous periodic visual analysis loop (single-flight safe)
  useEffect(() => {
    if (!continuousActive || !cameraActive || cameraPaused) return;
    const intervalMs = clampVisionIntervalSec(settings.visionIntervalSec) * 1000;
    const timer = window.setInterval(() => {
      if (!inFlightRef.current) {
        runAnalysis(undefined, false, true).catch(() => {});
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [cameraActive, cameraPaused, continuousActive, runAnalysis, settings.visionIntervalSec]);

  const handleSaveAndTestConfig = async (e: FormEvent) => {
    e.preventDefault();
    setVisionError(null);
    setVisionNotice(null);
    setSavingConfig(true);
    try {
      await onUpdateSettings({
        cameraUrl: urlDraft.trim(),
        cameraTimeoutMs: clampCameraTimeoutMs(Number(timeoutDraft)),
        visionIntervalSec: clampVisionIntervalSec(Number(intervalDraft)),
      });
      if (urlDraft.trim()) {
        setTestingConn(true);
        const test = await api.testCameraConnection();
        setCameraStatus(test.status);
        setVisionNotice(
          `Connected to camera (${test.latencyMs} ms, ~${Math.round(test.frameBytes / 1024)} KB ${test.mimeType}).`,
        );
        await fetchIpWebcamFrame();
      } else {
        setVisionNotice('Vision settings saved.');
      }
    } catch (err) {
      setVisionError(err instanceof Error ? err.message : 'Could not save or connect to camera URL.');
    } finally {
      setSavingConfig(false);
      setTestingConn(false);
    }
  };

  const handleQuestionSubmit = (e: FormEvent) => {
    e.preventDefault();
    runAnalysis(question.trim() || undefined, true, false);
  };

  const handleSwitchMode = (nextMode: CameraSourceMode) => {
    if (nextMode === sourceMode) return;
    setContinuousActive(false);
    setCameraPaused(false);
    stopWebcamStream();
    if (nextMode !== 'uploaded_image') {
      setCameraActive(false);
      setPreviewDataUrl(null);
      setLastFrame(null);
    }
    setVisionError(null);
    setVisionNotice(null);
    setSourceMode(nextMode);
  };

  const statusTone =
    cameraStatus.state === 'connected'
      ? 'text-emerald-300'
      : cameraStatus.state === 'error'
        ? 'text-rose-300'
        : cameraStatus.state === 'paused'
          ? 'text-amber-300'
          : 'text-[#9299A5]';

  const statusLabel =
    cameraStatus.state === 'connected'
      ? 'Connected'
      : cameraStatus.state === 'connecting'
        ? 'Connecting...'
        : cameraStatus.state === 'paused'
          ? 'Paused'
          : cameraStatus.state === 'error'
            ? 'Error'
            : 'Disconnected';

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#E6E8ED]">Visual Intelligence</h1>
          <p className="mt-1 text-sm text-[#9299A5]">
            JANEX Robotics · Phase 2 camera perception with Android IP Webcam support, voice Q&amp;A, and privacy-first in-memory processing.
          </p>
        </div>

        {/* Active camera indicator — strictly shown when camera is actively enabled */}
        <div className="flex items-center gap-2 text-xs font-medium">
          <span
            className={`h-2 w-2 rounded-full ${
              cameraActive && !cameraPaused
                ? 'bg-[#C5A46D] animate-pulse'
                : cameraPaused
                  ? 'bg-amber-400'
                  : 'bg-[#9299A5]/60'
            }`}
          />
          <span className={cameraActive && !cameraPaused ? 'text-[#D6BA88]' : 'text-[#9299A5]'}>
            {cameraActive && !cameraPaused
              ? `Camera active · ${sourceMode === 'ip_webcam' ? 'IP Webcam' : sourceMode === 'browser_webcam' ? 'Browser camera' : 'Loaded frame'}`
              : cameraPaused
                ? 'Camera paused'
                : 'Camera inactive'}
          </span>
        </div>
      </div>

      {/* Main workspace: Preview (7 cols) + Analysis & Q&A (5 cols) */}
      <section className="grid gap-6 lg:grid-cols-12">
        <div className="min-w-0 flex flex-col gap-4 rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-4 sm:p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
            <div className="inline-flex max-w-full flex-wrap rounded-lg border border-[#E6E8ED]/10 bg-[#090B10] p-1" role="tablist" aria-label="Camera source">
              {[
                { id: 'ip_webcam' as const, label: 'IP Webcam' },
                { id: 'browser_webcam' as const, label: 'Browser camera' },
                { id: 'uploaded_image' as const, label: 'Upload image' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={sourceMode === item.id}
                  onClick={() => handleSwitchMode(item.id)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap sm:px-3 ${
                    sourceMode === item.id
                      ? 'bg-[#C5A46D]/18 text-[#D6BA88]'
                      : 'text-[#9299A5] hover:text-[#E6E8ED]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 text-xs">
              <Wifi className={`h-3.5 w-3.5 ${statusTone}`} />
              <span className={statusTone}>{statusLabel}</span>
            </div>
          </div>

          {/* Preview Viewport */}
          <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-[#E6E8ED]/10 bg-[#090B10]">
            {sourceMode === 'browser_webcam' && cameraActive ? (
              <video
                ref={videoRef}
                muted
                playsInline
                className="h-full w-full object-contain"
              />
            ) : previewDataUrl ? (
              <img
                src={previewDataUrl}
                alt="Current KAREN camera view"
                className="h-full w-full object-contain"
              />
            ) : (
              <div className="flex max-w-sm flex-col items-center px-6 text-center">
                <CameraOff className="h-8 w-8 text-[#7A8290]" />
                <p className="mt-3 text-sm font-medium text-[#C9CED8]">
                  {sourceMode === 'ip_webcam'
                    ? 'Android IP Webcam preview is off'
                    : sourceMode === 'browser_webcam'
                      ? 'Browser camera is inactive'
                      : 'No image selected'}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[#9299A5]">
                  {sourceMode === 'ip_webcam'
                    ? 'Enter your phone’s IP Webcam URL below and click Start camera. Cameras never turn on automatically.'
                    : sourceMode === 'browser_webcam'
                      ? 'Click Start camera to use this device’s camera directly in the browser.'
                      : 'Choose a JPEG, PNG, or WebP frame to run grounded AI vision analysis without saving files.'}
                </p>
              </div>
            )}

            {analyzing && (
              <div className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-md bg-[#090B10]/85 px-2.5 py-1 text-[11px] font-medium text-[#D6BA88] ring-1 ring-[#C5A46D]/30">
                <RefreshCw className="h-3 w-3 animate-spin" />
                <span>Analyzing frame</span>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            className="hidden"
          />

          {/* Camera Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(!cameraActive || cameraPaused) && (
                <button
                  type="button"
                  onClick={handleStartCamera}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#C5A46D] px-3.5 py-2 text-xs font-semibold text-[#090B10] transition-colors hover:bg-[#D6BA88] whitespace-nowrap"
                >
                  {sourceMode === 'uploaded_image' ? (
                    <Upload className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                  <span>
                    {cameraPaused
                      ? 'Resume camera'
                      : sourceMode === 'uploaded_image'
                        ? 'Select image'
                        : 'Start camera'}
                  </span>
                </button>
              )}

              {cameraActive && !cameraPaused && (
                <button
                  type="button"
                  onClick={handlePauseCamera}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3.5 py-2 text-xs font-medium text-[#E6E8ED] hover:border-amber-400/50 hover:text-amber-200 whitespace-nowrap"
                >
                  <Pause className="h-3.5 w-3.5" />
                  <span>Pause</span>
                </button>
              )}

              {cameraActive && (
                <button
                  type="button"
                  onClick={handleStopCamera}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3.5 py-2 text-xs font-medium text-[#C9CED8] hover:border-rose-400/50 hover:text-rose-200 whitespace-nowrap"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop</span>
                </button>
              )}

              {sourceMode === 'uploaded_image' && cameraActive && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-xs font-medium text-[#C9CED8] hover:border-[#C5A46D]/50 whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Change image</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => runAnalysis(undefined, true, false)}
              disabled={analyzing || (!cameraActive && sourceMode !== 'ip_webcam')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#C5A46D]/40 bg-[#C5A46D]/12 px-3.5 py-2 text-xs font-semibold text-[#D6BA88] transition-colors hover:bg-[#C5A46D]/22 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>{analyzing ? 'Analyzing...' : 'Analyze view'}</span>
            </button>
          </div>

          {(visionError || visionNotice) && (
            <p
              className={`text-xs leading-relaxed ${
                visionError ? 'text-rose-300' : 'text-[#C5A46D]'
              }`}
            >
              {visionError || visionNotice}
            </p>
          )}
        </div>

        {/* Vision Analysis & Voice Q&A Panel */}
        <div className="min-w-0 flex flex-col justify-between gap-4 rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-4 sm:p-5 lg:col-span-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Vision analysis</h2>
              <span className="font-mono text-[11px] text-[#9299A5]">
                {analysisResult
                  ? `${new Date(analysisResult.analyzedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} · ${(analysisResult.durationMs / 1000).toFixed(1)}s`
                  : 'Ready'}
              </span>
            </div>

            {/* AI Response Display */}
            <div className="min-h-[140px] rounded-lg border border-[#E6E8ED]/10 bg-[#090B10] p-4">
              {analysisResult ? (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-[#9299A5]">
                    Q: {analysisResult.question}
                  </p>
                  <p className="text-sm leading-relaxed text-[#E6E8ED]">
                    {analysisResult.answer}
                  </p>
                  <div className="flex items-center justify-between border-t border-[#E6E8ED]/10 pt-2.5 text-[11px] text-[#9299A5]">
                    <span className="font-mono">{analysisResult.model}</span>
                    <button
                      type="button"
                      onClick={() =>
                        speaking ? onStopSpeaking() : onSpeakText(analysisResult.answer)
                      }
                      className="inline-flex items-center gap-1.5 text-[#C5A46D] hover:text-[#D6BA88]"
                    >
                      {speaking ? (
                        <>
                          <Square className="h-2.5 w-2.5 fill-current" />
                          <span>Stop audio</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>Speak answer</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-sm leading-relaxed text-[#9299A5]">
                  Start your camera or select an image, then ask a question or click <strong className="font-medium text-[#C9CED8]">Analyze view</strong>. Observations stay grounded strictly in visible details and flag uncertainty.
                </p>
              )}
            </div>

            {/* Continuous Analysis Loop */}
            <div className="rounded-lg border border-[#E6E8ED]/10 bg-[#090B10]/70 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-[#E6E8ED]">Continuous analysis</p>
                  <p className="mt-0.5 text-[11px] text-[#9299A5]">
                    Every {settings.visionIntervalSec}s · single request at a time
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!cameraActive || cameraPaused || sourceMode === 'uploaded_image'}
                    onClick={() => setContinuousActive((v) => !v)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap ${
                      continuousActive
                        ? 'bg-amber-400 text-[#090B10] hover:bg-amber-300'
                        : 'bg-[#C5A46D]/18 text-[#D6BA88] hover:bg-[#C5A46D]/28'
                    }`}
                  >
                    {continuousActive ? 'Pause loop' : 'Start loop'}
                  </button>
                  {continuousActive && (
                    <button
                      type="button"
                      onClick={() => setContinuousActive(false)}
                      className="rounded-md border border-[#E6E8ED]/14 px-2.5 py-1.5 text-xs text-[#C9CED8] hover:bg-[#1E232E]"
                    >
                      Stop
                    </button>
                  )}
                </div>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-[#9299A5]">
                Periodic snapshot mode (not real-time video). Unchanged frames are skipped to reduce API usage and latency.
              </p>
            </div>
          </div>

          {/* Ask KAREN about view (Text + Phase 1 Voice) */}
          <div className="space-y-2.5 border-t border-[#E6E8ED]/10 pt-3.5">
            <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-[11px]">
              {VISION_QUESTION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setQuestion(preset.prompt);
                    runAnalysis(preset.prompt, true, false);
                  }}
                  disabled={analyzing || (!cameraActive && sourceMode !== 'ip_webcam')}
                  className="text-[#9299A5] underline decoration-slate-700 underline-offset-4 transition-colors hover:text-[#C5A46D] disabled:opacity-40"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleQuestionSubmit} className="flex items-center gap-2">
              <button
                type="button"
                onClick={onStartVoiceQuestion}
                disabled={transcribing}
                aria-label={listening ? 'Stop voice question' : 'Ask about camera view by voice'}
                className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition-colors disabled:opacity-50 ${
                  listening
                    ? 'border-[#C5A46D] bg-[#C5A46D] text-[#090B10]'
                    : 'border-[#E6E8ED]/14 bg-[#090B10] text-[#C9CED8] hover:border-[#C5A46D]/50 hover:text-[#C5A46D]'
                }`}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <label htmlFor="vision-question-input" className="sr-only">
                Ask KAREN about the camera view
              </label>
              <input
                id="vision-question-input"
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask about what KAREN sees..."
                className="min-w-0 flex-1 rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3.5 py-2 text-sm text-[#E6E8ED] placeholder:text-[#9299A5] focus:border-[#C5A46D]/70 focus:outline-none"
              />
              <button
                type="submit"
                disabled={analyzing || (!cameraActive && sourceMode !== 'ip_webcam')}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#C5A46D] px-3.5 text-sm font-semibold text-[#090B10] transition-colors hover:bg-[#D6BA88] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Ask</span>
              </button>
            </form>
          </div>
        </div>
      </section>

      {/* Camera & Vision Configuration + Privacy */}
      <section className="grid gap-6 lg:grid-cols-12">
        <form
          onSubmit={handleSaveAndTestConfig}
          className="min-w-0 space-y-4 rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-4 sm:p-5 lg:col-span-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-[#E6E8ED]">
                Android IP Webcam configuration
              </h2>
              <p className="mt-0.5 text-xs text-[#9299A5]">
                Configured endpoint: <span className="font-mono text-[#C9CED8]">{formatSafeCameraLabel(settings.cameraUrl)}</span>
              </p>
            </div>
            <Camera className="h-4 w-4 text-[#9299A5]" />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="camera-url-input" className="mb-1.5 block text-xs text-[#9299A5]">
                IP Webcam URL (same Wi-Fi network)
              </label>
              <input
                id="camera-url-input"
                type="url"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                placeholder="http://192.168.1.25:8080/shot.jpg"
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3.5 py-2 font-mono text-sm text-[#E6E8ED] placeholder:text-[#7A8290] focus:border-[#C5A46D]/70 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="vision-model-select" className="mb-1.5 block text-xs text-[#9299A5]">
                Vision AI model
              </label>
              <select
                id="vision-model-select"
                value={settings.visionModel}
                onChange={(e) => onUpdateSettings({ visionModel: e.target.value as AllowedModel })}
                className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
              >
                <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Fast · Recommended)</option>
                <option value="gemini-helium">gemini-helium (Deep · Auto-fallback)</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="vision-interval-input" className="mb-1.5 block text-xs text-[#9299A5]">
                  Interval (sec)
                </label>
                <input
                  id="vision-interval-input"
                  type="number"
                  min={3}
                  max={120}
                  value={intervalDraft}
                  onChange={(e) => setIntervalDraft(e.target.value)}
                  className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 font-mono text-sm tabular-nums text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="camera-timeout-input" className="mb-1.5 block text-xs text-[#9299A5]">
                  Timeout (ms)
                </label>
                <input
                  id="camera-timeout-input"
                  type="number"
                  min={1500}
                  max={15000}
                  step={500}
                  value={timeoutDraft}
                  onChange={(e) => setTimeoutDraft(e.target.value)}
                  className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 font-mono text-sm tabular-nums text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E6E8ED]/10 pt-3.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#C9CED8]">
              <input
                type="checkbox"
                checked={settings.visionAutoSpeak}
                onChange={(e) => onUpdateSettings({ visionAutoSpeak: e.target.checked })}
                className="h-4 w-4 accent-[#C5A46D]"
              />
              <span>Speak vision answers automatically</span>
            </label>

            <button
              type="submit"
              disabled={savingConfig || testingConn}
              className="inline-flex items-center gap-2 rounded-lg bg-[#C5A46D] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#D6BA88] disabled:opacity-50 whitespace-nowrap"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{testingConn ? 'Testing connection...' : savingConfig ? 'Saving...' : 'Save & test camera'}</span>
            </button>
          </div>
        </form>

        {/* Privacy & Network Notes */}
        <aside className="min-w-0 flex flex-col justify-between gap-3 rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-4 sm:p-5 lg:col-span-4">
          <div className="space-y-2.5">
            <h2 className="font-display text-base font-semibold text-[#E6E8ED]">Privacy &amp; network</h2>
            <ul className="space-y-2 text-xs leading-relaxed text-[#9299A5]">
              <li>• Images stay strictly in memory and are never saved to disk or SQLite by default.</li>
              <li>• Frames are sent with <span className="font-mono text-[#C9CED8]">store: false</span> and never logged.</li>
              <li>• Paused or stopped vision sends zero camera frames.</li>
              <li>• Cloud previews cannot reach private <span className="font-mono text-[#C9CED8]">192.168.x.x</span> Wi-Fi addresses directly — run locally on your Windows 11 ARM64 laptop for Android IP Webcam, or use <strong className="text-[#E6E8ED]">Browser camera</strong> / <strong className="text-[#E6E8ED]">Upload image</strong> here.</li>
            </ul>
          </div>

          <div className="border-t border-[#E6E8ED]/10 pt-3 text-[11px] text-[#9299A5]">
            Smart-glasses ready: future HUD frames plug directly into the same vision controller interface.
          </div>
        </aside>
      </section>
    </div>
  );
}
