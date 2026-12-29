import { type ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Camera,
  CameraOff,
  Check,
  Eye,
  KeyRound,
  LayoutPanelLeft,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  NotebookPen,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { useDisplayModeController } from '../hooks/useDisplayModeController';
import { useHudSocket } from '../hooks/useHudSocket';
import { useMobileCameraEngine } from '../hooks/useMobileCameraEngine';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useVisionFrameManager } from '../hooks/useVisionFrameManager';
import { api } from '../lib/api';
import {
  clampHudCaptureIntervalSec,
  describeCameraStatusLabel,
  formatFrameBytes,
} from '../lib/hudControllers';
import {
  boxToPercentRect,
  normalizeServerBaseUrl,
  validateHudBoundingBox,
} from '../lib/hudLogic';
import { processImageFile } from '../lib/imageProcessor';
import {
  CONTEXT_PROFILE_LIST,
  CONTEXT_PROFILES,
} from '../lib/standaloneLogic';
import { formatUserFriendlyError } from '../lib/errorMessages';
import {
  deriveVoiceHudState,
  parseVoiceCommand32C,
  shouldRouteToVision,
  type MicPermissionStatus,
} from '../lib/voiceLogic';
import type {
  ApiUsageSnapshot,
  CloudNoteCategory,
  ContextProfileId,
  HudConfigInfo,
  HudVisionResult,
  KarenSettings,
  MemoryCategory,
  NavSection,
} from '../types';

interface MobileHudViewProps {
  settings: KarenSettings;
  listening: boolean;
  transcribing: boolean;
  speaking: boolean;
  speechPaused?: boolean;
  micPermission?: MicPermissionStatus;
  lastRecognizedText?: string;
  lastSpokenText?: string;
  voiceError?: string | null;
  interimTranscript: string;
  voiceCapturedCommand: { id: number; text: string } | null;
  onStartVoiceQuestion: () => void;
  onInterruptAndListen?: () => void;
  onShutdownMicrophone?: () => void;
  onStopListening: () => void;
  onSpeakText: (text: string) => void;
  onPauseSpeaking?: () => void;
  onResumeSpeaking?: () => void;
  onRepeatLastAnswer?: () => boolean;
  onStopSpeaking: () => void;
  onAskConversation?: (prompt: string) => void;
  onUpdateSettings: (patch: Partial<KarenSettings>) => Promise<void>;
  onSaveMemory?: (content: string, category: MemoryCategory) => Promise<void>;
  onSaveNote?: (input: { title: string; content: string; category?: string }) => Promise<void>;
  onNavigate?: (section: NavSection) => void;
  initialPrivacyLocked?: boolean;
  onPrivacyLockChange?: (locked: boolean) => void;
  onVisualContextUpdate?: (snapshot: {
    summary: string;
    observation: string;
    ocrText?: string;
    capturedAt: string;
    sourceMode: 'ip_webcam' | 'browser_webcam' | 'uploaded_image';
  } | null) => void;
}

const HUD_TOKEN_STORAGE_KEY = 'karen_hud_pairing_token';

interface PendingVoiceAction {
  kind: 'remember_this' | 'save_note' | 'stop_vision';
  summary: string;
  text?: string;
  category?: CloudNoteCategory;
}

export function MobileHudView({
  settings,
  listening,
  transcribing,
  speaking,
  speechPaused = false,
  micPermission = 'unknown',
  lastRecognizedText = '',
  lastSpokenText = '',
  voiceError = null,
  interimTranscript,
  voiceCapturedCommand,
  onStartVoiceQuestion,
  onInterruptAndListen,
  onShutdownMicrophone,
  onStopListening,
  onSpeakText,
  onPauseSpeaking,
  onResumeSpeaking,
  onRepeatLastAnswer,
  onStopSpeaking,
  onAskConversation,
  onUpdateSettings,
  onSaveMemory,
  onSaveNote,
  onNavigate,
  initialPrivacyLocked = false,
  onPrivacyLockChange,
  onVisualContextUpdate,
}: MobileHudViewProps) {
  const isOnline = useOnlineStatus();
  const activeProfileSpec =
    CONTEXT_PROFILES[settings.activeContextProfile] ?? CONTEXT_PROFILES.default;
  const effectiveAutoSpeak = settings.visionAutoSpeak && !activeProfileSpec.quietTextOnly;

  // Milestone 3.2B reusable Display Mode Controller (preserves camera session across switches)
  const modeCtrl = useDisplayModeController('camera_hud');
  const displayMode = modeCtrl.displayMode;

  const [privacyShutdownActive, setPrivacyShutdownActive] = useState(initialPrivacyLocked);
  const [autoScanEnabled, setAutoScanEnabled] = useState(true);
  const [hudTextInputOpen, setHudTextInputOpen] = useState(false);

  // Uploaded image fallback when device has no camera or plain HTTP blocks getUserMedia
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(null);
  const [uploadedFrame, setUploadedFrame] = useState<{
    base64: string;
    width: number;
    height: number;
  } | null>(null);

  const [hudError, setHudError] = useState<string | null>(null);
  const [latestResult, setLatestResult] = useState<HudVisionResult | null>(null);
  const [recentObservations, setRecentObservations] = useState<HudVisionResult[]>([]);
  const [questionInput, setQuestionInput] = useState('');
  const [lastVoiceStatus, setLastVoiceStatus] = useState<string | null>(null);
  const [pendingVoiceConfirm, setPendingVoiceConfirm] = useState<PendingVoiceAction | null>(null);

  // Setup drawer
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [serverUrlDraft, setServerUrlDraft] = useState(settings.hudServerUrl);
  const [intervalDraft, setIntervalDraft] = useState(settings.hudIntervalSec);
  const [pairingToken, setPairingToken] = useState<string>(() => {
    try {
      return window.localStorage.getItem(HUD_TOKEN_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [hudConfig, setHudConfig] = useState<HudConfigInfo | null>(null);
  const [usageSnapshot, setUsageSnapshot] = useState<ApiUsageSnapshot | null>(null);
  const [generatedTokenNotice, setGeneratedTokenNotice] = useState<string | null>(null);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);
  const [saveBusy, setSaveBusy] = useState<'memory' | 'note' | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const processedVoiceIdRef = useRef<number | null>(null);

  useEffect(() => {
    setServerUrlDraft(settings.hudServerUrl);
    setIntervalDraft(settings.hudIntervalSec);
  }, [settings.hudServerUrl, settings.hudIntervalSec]);

  const handleBeforeCameraStart = useCallback(async () => {
    await api.hudPrivacyReset(settings.hudServerUrl, pairingToken).catch(() => {});
  }, [pairingToken, settings.hudServerUrl]);

  // Milestone 3.2B reusable Camera Engine (rear/front, pause/resume, stop/release, Android background recovery)
  const camera = useMobileCameraEngine({
    privacyLocked: privacyShutdownActive,
    onBeforeStart: handleBeforeCameraStart,
  });

  const recordObservation = useCallback((result: HudVisionResult) => {
    setLatestResult(result);
    if (!result.skippedDuplicate) {
      setRecentObservations((prev) => {
        if (prev.some((item) => item.id === result.id)) return prev;
        return [result, ...prev].slice(0, 20);
      });
      if (!privacyShutdownActive && onVisualContextUpdate) {
        onVisualContextUpdate({
          summary: result.sceneSummary,
          observation: result.observation,
          ocrText: result.ocrText,
          capturedAt: result.analyzedAt,
          sourceMode: result.sourceMode,
        });
      }
    }
  }, [onVisualContextUpdate, privacyShutdownActive]);

  const handleFrameResult = useCallback(
    (result: HudVisionResult, options: { speak?: boolean }) => {
      recordObservation(result);
      setSaveFeedback(null);
      setHudError(null);
      if (options.speak && effectiveAutoSpeak && !result.skippedDuplicate) {
        onSpeakText(result.observation);
      }
      void api.getUsage().then(setUsageSnapshot).catch(() => {});
    },
    [effectiveAutoSpeak, onSpeakText, recordObservation],
  );

  // Milestone 3.2B reusable Vision Frame Manager (single-flight, resize/compress, interval, stop cancellation)
  const frameManager = useVisionFrameManager({
    videoRef: camera.videoRef,
    cameraActive: camera.cameraActive,
    cameraPaused: camera.cameraPaused,
    privacyLocked: privacyShutdownActive,
    autoScanEnabled,
    isOnline,
    intervalSec: settings.hudIntervalSec,
    lowBandwidthMode: settings.lowBandwidthMode,
    serverBaseUrl: settings.hudServerUrl,
    pairingToken,
    uploadedFrame,
    onResult: handleFrameResult,
    onError: setHudError,
  });

  const handleWsPrivacyShutdown = useCallback(
    (msg: string) => {
      frameManager.stopTransmission();
      camera.stopCamera();
      onStopListening();
      onStopSpeaking();
      setHudTextInputOpen(false);
      setQuestionInput('');
      setAutoScanEnabled(false);
      setPrivacyShutdownActive(true);
      onPrivacyLockChange?.(true);
      setPendingVoiceConfirm(null);
      setHudError(msg);
    },
    [camera, frameManager, onPrivacyLockChange, onStopListening, onStopSpeaking],
  );

  const socket = useHudSocket({
    enabled: !privacyShutdownActive,
    serverBaseUrl: settings.hudServerUrl,
    token: pairingToken,
    onAnalysis: recordObservation,
    onPrivacyShutdown: handleWsPrivacyShutdown,
    onServerError: (msg) => setHudError(msg),
  });

  const refreshHudConfig = useCallback(async () => {
    try {
      const [cfg, usage] = await Promise.all([
        api.getHudConfig(settings.hudServerUrl),
        api.getUsage().catch(() => null),
      ]);
      setHudConfig(cfg);
      if (cfg.status) {
        const locked = Boolean(cfg.status.privacyLocked);
        setPrivacyShutdownActive(locked);
        onPrivacyLockChange?.(locked);
      }
      if (usage) setUsageSnapshot(usage);
    } catch {
      setHudConfig(null);
    }
  }, [onPrivacyLockChange, settings.hudServerUrl]);

  useEffect(() => {
    void refreshHudConfig();
  }, [refreshHudConfig]);

  const handleStartCamera = async () => {
    setHudError(null);
    setUploadedPreviewUrl(null);
    setUploadedFrame(null);
    if (privacyShutdownActive) {
      try {
        await api.hudPrivacyReset(settings.hudServerUrl, pairingToken);
        setPrivacyShutdownActive(false);
        onPrivacyLockChange?.(false);
      } catch (err) {
        setHudError(formatUserFriendlyError(err, 'general'));
        return;
      }
    }
    frameManager.resumeTransmission();
    await camera.startCamera(camera.facing);
  };

  const handleStopVision = async () => {
    frameManager.stopTransmission();
    setAutoScanEnabled(false);
    camera.stopCamera();
    onStopSpeaking();
    setLastVoiceStatus('Vision stopped — camera released and frame transmission halted.');
    await api.controlCamera('stop').catch(() => {});
  };

  const handleTogglePause = async () => {
    if (camera.cameraPaused) {
      if (privacyShutdownActive) {
        try {
          await api.hudPrivacyReset(settings.hudServerUrl, pairingToken);
          setPrivacyShutdownActive(false);
          onPrivacyLockChange?.(false);
        } catch (err) {
          setHudError(formatUserFriendlyError(err, 'general'));
          return;
        }
      }
      frameManager.resumeTransmission();
      await api.controlCamera('resume').catch(() => {});
      await camera.resumeCamera();
    } else {
      frameManager.stopTransmission();
      camera.pauseCamera();
      await api.controlCamera('pause').catch(() => {});
    }
  };

  const handlePrivacyShutdown = async () => {
    frameManager.stopTransmission();
    camera.stopCamera();
    if (onShutdownMicrophone) onShutdownMicrophone();
    else {
      onStopListening();
      onStopSpeaking();
    }
    if (voiceCapturedCommand) {
      processedVoiceIdRef.current = voiceCapturedCommand.id;
    }
    setHudTextInputOpen(false);
    setQuestionInput('');
    setUploadedPreviewUrl(null);
    setUploadedFrame(null);
    setAutoScanEnabled(false);
    setPrivacyShutdownActive(true);
    onPrivacyLockChange?.(true);
    setPendingVoiceConfirm(null);
    setLatestResult(null);
    setHudError(null);
    setLastVoiceStatus('Privacy shutdown executed — camera, mic, and frame transmission halted.');
    await api.hudPrivacyShutdown(settings.hudServerUrl, pairingToken).catch(() => {});
  };

  const handleSelectProfile = async (profileId: ContextProfileId) => {
    const spec = CONTEXT_PROFILES[profileId];
    setSaveFeedback(null);
    const patch: Partial<KarenSettings> = {
      activeContextProfile: profileId,
      hudIntervalSec: spec.recommendedIntervalSec,
      ...(spec.quietTextOnly ? { visionAutoSpeak: false } : {}),
    };
    try {
      await onUpdateSettings(patch);
      setLastVoiceStatus(
        `${spec.label} profile active. ${spec.quietTextOnly ? 'Audio muted.' : 'Camera stays under your control.'}`,
      );
    } catch (err) {
      setHudError(err instanceof Error ? err.message : 'Could not switch profile.');
    }
  };

  const handleSaveObservationAsMemory = useCallback(
    async (explicitText?: string) => {
      if (!onSaveMemory) return;
      const content =
        explicitText?.trim() ||
        (latestResult
          ? `${latestResult.sceneSummary}: ${latestResult.observation}${
              latestResult.ocrText ? ` [Text: ${latestResult.ocrText}]` : ''
            }`
          : '');
      if (!content) {
        setHudError('Analyze a frame or provide text first before saving to memory.');
        return;
      }
      const category: MemoryCategory = explicitText?.trim()
        ? 'context'
        : settings.activeContextProfile === 'college'
          ? 'college_note'
          : settings.activeContextProfile === 'supermarket'
            ? 'shopping_note'
            : 'visual_observation';

      setSaveBusy('memory');
      setHudError(null);
      setSaveFeedback(null);
      try {
        await onSaveMemory(content, category);
        const msg =
          category === 'college_note'
            ? 'Saved to College memories.'
            : category === 'shopping_note'
              ? 'Saved to Shopping memories.'
              : 'Visual observation saved to approved memories.';
        setSaveFeedback(msg);
        if (effectiveAutoSpeak) onSpeakText(msg);
      } catch (err) {
        setHudError(err instanceof Error ? err.message : 'Failed to save memory.');
      } finally {
        setSaveBusy(null);
      }
    },
    [effectiveAutoSpeak, latestResult, onSaveMemory, onSpeakText, settings.activeContextProfile],
  );

  const handleSaveObservationAsNote = useCallback(
    async (explicitCategory?: CloudNoteCategory, explicitText?: string) => {
      if (!onSaveNote) return;
      const content =
        explicitText?.trim() ||
        (latestResult
          ? `${latestResult.observation}${
              latestResult.ocrText ? `\n\nVisible text:\n${latestResult.ocrText}` : ''
            }`
          : '');
      if (!content) {
        setHudError('Scan an image or dictate content before saving a note.');
        return;
      }
      const category =
        explicitCategory ??
        (settings.activeContextProfile === 'college' || settings.activeContextProfile === 'library'
          ? 'college'
          : settings.activeContextProfile === 'supermarket'
            ? 'shopping'
            : 'general');
      const title =
        latestResult?.sceneSummary ||
        (category === 'college'
          ? 'College study note'
          : category === 'shopping'
            ? 'Shopping note'
            : 'Quick note');

      setSaveBusy('note');
      setHudError(null);
      setSaveFeedback(null);
      try {
        await onSaveNote({ title, content, category });
        const msg = `Saved to ${
          category === 'college' ? 'College' : category === 'shopping' ? 'Shopping' : 'General'
        } notes.`;
        setSaveFeedback(msg);
        if (effectiveAutoSpeak) onSpeakText(msg);
      } catch (err) {
        setHudError(err instanceof Error ? err.message : 'Failed to save note.');
      } finally {
        setSaveBusy(null);
      }
    },
    [effectiveAutoSpeak, latestResult, onSaveNote, onSpeakText, settings.activeContextProfile],
  );

  // Execute Milestone 3.2C voice commands (consequential actions require explicit confirmation)
  useEffect(() => {
    if (!voiceCapturedCommand || processedVoiceIdRef.current === voiceCapturedCommand.id) return;
    processedVoiceIdRef.current = voiceCapturedCommand.id;

    // Never execute queued or incoming Ask/voice commands while Privacy Shutdown is active
    if (privacyShutdownActive) {
      setLastVoiceStatus('Privacy shutdown is active. Start the camera manually to resume.');
      return;
    }

    const rawText = voiceCapturedCommand.text;
    const cmd = parseVoiceCommand32C(rawText);

    if (cmd.kind === 'wake_ping') {
      setLastVoiceStatus('KAREN listening — ask about what you see or give a command.');
      if (effectiveAutoSpeak) onSpeakText('Yes, I am listening.');
      return;
    }
    if (cmd.kind === 'stop_speaking') {
      onStopSpeaking();
      setLastVoiceStatus('Speech stopped.');
      return;
    }
    if (cmd.kind === 'repeat_last') {
      const ok = onRepeatLastAnswer ? onRepeatLastAnswer() : false;
      setLastVoiceStatus(
        ok ? 'Repeating last answer.' : 'No previous spoken answer available to repeat yet.',
      );
      return;
    }
    if (cmd.kind === 'set_mode') {
      if (cmd.mode === 'camera_hud') {
        modeCtrl.switchToCameraHUD();
        setLastVoiceStatus('Switched to Camera HUD mode.');
        if (effectiveAutoSpeak) onSpeakText('Camera HUD mode.');
      } else {
        modeCtrl.switchToFullScreenVision();
        setLastVoiceStatus('Switched to Full-Screen Vision mode.');
        if (effectiveAutoSpeak) onSpeakText('Full-screen vision mode.');
      }
      return;
    }
    if (cmd.kind === 'stop_vision') {
      if (cmd.requiresConfirmation) {
        setPendingVoiceConfirm({
          kind: 'stop_vision',
          summary: 'Stop live vision scanning and frame transmission?',
        });
        setLastVoiceStatus('Confirm to stop vision.');
        if (effectiveAutoSpeak) onSpeakText('Please confirm if you want me to stop vision.');
        return;
      }
      frameManager.stopTransmission();
      setAutoScanEnabled(false);
      setLastVoiceStatus('Vision analysis stopped.');
      if (effectiveAutoSpeak) onSpeakText('Vision stopped.');
      return;
    }
    if (cmd.kind === 'resume_vision') {
      setPrivacyShutdownActive(false);
      frameManager.resumeTransmission();
      setAutoScanEnabled(true);
      setLastVoiceStatus('Vision analysis resumed.');
      if (effectiveAutoSpeak) onSpeakText('Vision resumed.');
      return;
    }
    if (cmd.kind === 'show_memories') {
      setLastVoiceStatus('Opening saved memories.');
      onNavigate?.('memory');
      return;
    }
    if (cmd.kind === 'remember_this') {
      const preview = cmd.text || latestResult?.sceneSummary || 'latest visual observation';
      setPendingVoiceConfirm({
        kind: 'remember_this',
        summary: `Save "${preview}" to approved memories?`,
        text: cmd.text || undefined,
      });
      setLastVoiceStatus('Confirm before saving to persistent memory.');
      if (effectiveAutoSpeak) onSpeakText('Please confirm to save this memory.');
      return;
    }
    if (cmd.kind === 'save_note') {
      setPendingVoiceConfirm({
        kind: 'save_note',
        category: cmd.category,
        text: cmd.text || undefined,
        summary: `Save to ${cmd.category} notes?`,
      });
      setLastVoiceStatus(`Confirm to save ${cmd.category} note.`);
      if (effectiveAutoSpeak) onSpeakText(`Please confirm to save this ${cmd.category} note.`);
      return;
    }
    if (cmd.kind === 'find_notes') {
      void api
        .searchArchive({ query: cmd.query, mode: 'all' })
        .then((res) => {
          const total = res.notes.length + res.memories.length;
          const summary =
            total === 0
              ? cmd.query
                ? `No saved notes matched "${cmd.query}".`
                : 'You have no saved notes yet.'
              : `Found ${res.notes.length} note(s) and ${res.memories.length} memory item(s)${
                  res.notes[0] ? `. Latest: "${res.notes[0].title}".` : '.'
                }`;
          setLastVoiceStatus(summary);
          if (effectiveAutoSpeak) onSpeakText(summary);
        })
        .catch(() => setHudError('Could not search notes right now.'));
      return;
    }
    if (cmd.kind === 'recall_yesterday') {
      void api
        .searchArchive({ query: '', mode: 'yesterday' })
        .then((res) => {
          const summary =
            res.conversations.length === 0
              ? 'I found no saved conversations from yesterday.'
              : `Yesterday had ${res.conversations.length} conversation(s): ${res.conversations
                  .slice(0, 3)
                  .map((c) => c.title)
                  .join(', ')}.`;
          setLastVoiceStatus(summary);
          if (effectiveAutoSpeak) onSpeakText(summary);
        })
        .catch(() => setHudError('Could not check yesterday’s conversations right now.'));
      return;
    }
    if (cmd.kind === 'vision_query') {
      if (!camera.cameraActive && !uploadedFrame && onAskConversation) {
        setLastVoiceStatus(`Start the camera to inspect visually, or sent to chat: "${rawText}"`);
        onAskConversation(rawText);
        return;
      }
      setLastVoiceStatus(`Voice query: "${cmd.label}"`);
      void frameManager.analyzeFrame({ question: cmd.question, force: true, speak: true });
      return;
    }

    // Route general conversational questions to chat even when the camera is open;
    // only capture/send frames when the user explicitly asks about visible content.
    const hasVisual = camera.cameraActive || Boolean(uploadedFrame);
    if (!shouldRouteToVision(rawText, hasVisual)) {
      if (onAskConversation) {
        setLastVoiceStatus(`Sent to KAREN conversation: "${rawText}"`);
        onAskConversation(rawText);
      } else {
        setLastVoiceStatus('General question received — open Conversation to chat with KAREN.');
      }
      return;
    }

    setLastVoiceStatus(`Asked about camera view: "${rawText}"`);
    void frameManager.analyzeFrame({ question: rawText, force: true, speak: true });
  }, [
    camera.cameraActive,
    effectiveAutoSpeak,
    frameManager,
    latestResult?.sceneSummary,
    modeCtrl,
    onAskConversation,
    onNavigate,
    onRepeatLastAnswer,
    onSpeakText,
    onStopSpeaking,
    privacyShutdownActive,
    uploadedFrame,
    voiceCapturedCommand,
  ]);

  const handleConfirmPendingVoice = async () => {
    const pending = pendingVoiceConfirm;
    if (!pending) return;
    setPendingVoiceConfirm(null);
    if (pending.kind === 'stop_vision') {
      frameManager.stopTransmission();
      setAutoScanEnabled(false);
      setLastVoiceStatus('Vision analysis stopped.');
      if (effectiveAutoSpeak) onSpeakText('Vision stopped.');
      return;
    }
    if (pending.kind === 'remember_this') {
      await handleSaveObservationAsMemory(pending.text);
      return;
    }
    if (pending.kind === 'save_note') {
      await handleSaveObservationAsNote(pending.category, pending.text);
    }
  };

  const handleUploadFrame = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    try {
      if (!file) return;
      camera.setCameraError(null);
      setHudError(null);
      const maxDim = settings.lowBandwidthMode ? 640 : 960;
      const quality = settings.lowBandwidthMode ? 0.62 : 0.8;
      const prepared = await processImageFile(file, maxDim, quality);
      camera.stopCamera();
      setUploadedPreviewUrl(prepared.dataUrl);
      setUploadedFrame({
        base64: prepared.base64,
        width: prepared.width,
        height: prepared.height,
      });
      if (privacyShutdownActive) {
        try {
          await api.hudPrivacyReset(settings.hudServerUrl, pairingToken);
          setPrivacyShutdownActive(false);
          onPrivacyLockChange?.(false);
        } catch (err) {
          setHudError(formatUserFriendlyError(err, 'general'));
          return;
        }
      }
      frameManager.resumeTransmission();
    } catch (err) {
      camera.setCameraError(err instanceof Error ? err.message : 'Unable to load image.');
    } finally {
      e.target.value = '';
    }
  };

  const handleVoiceAskClick = () => {
    if (privacyShutdownActive || transcribing) return;
    onStartVoiceQuestion();
  };

  const handleAskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (privacyShutdownActive) return;
    const q = questionInput.trim();
    if (!q) return;
    setQuestionInput('');
    setHudTextInputOpen(false);
    if (!shouldRouteToVision(q, hasVisualSource) && onAskConversation) {
      onAskConversation(q);
      return;
    }
    void frameManager.analyzeFrame({ question: q, force: true, speak: true });
  };

  const handleSaveHudSettings = async () => {
    setSettingsNotice(null);
    const check = normalizeServerBaseUrl(serverUrlDraft);
    if (!check.valid) {
      setSettingsNotice(check.error ?? 'Invalid server address.');
      return;
    }
    try {
      await onUpdateSettings({
        hudServerUrl: check.normalized,
        hudIntervalSec: clampHudCaptureIntervalSec(intervalDraft),
      });
      try {
        window.localStorage.setItem(HUD_TOKEN_STORAGE_KEY, pairingToken.trim());
      } catch {
        // ignore storage errors
      }
      setSettingsNotice('HUD settings saved.');
      void refreshHudConfig();
    } catch (err) {
      setSettingsNotice(err instanceof Error ? err.message : 'Failed to save settings.');
    }
  };

  const handleRotatePairingToken = async () => {
    setSettingsNotice(null);
    try {
      const res = await api.rotateHudToken(settings.hudServerUrl);
      setPairingToken(res.token);
      setGeneratedTokenNotice(res.token);
      try {
        window.localStorage.setItem(HUD_TOKEN_STORAGE_KEY, res.token);
      } catch {
        // ignore
      }
      void refreshHudConfig();
    } catch (err) {
      setSettingsNotice(err instanceof Error ? err.message : 'Could not enable pairing token.');
    }
  };

  const handleClearPairingToken = async () => {
    setSettingsNotice(null);
    try {
      await api.clearHudToken(settings.hudServerUrl);
      setPairingToken('');
      setGeneratedTokenNotice(null);
      try {
        window.localStorage.removeItem(HUD_TOKEN_STORAGE_KEY);
      } catch {
        // ignore
      }
      void refreshHudConfig();
    } catch (err) {
      setSettingsNotice(err instanceof Error ? err.message : 'Could not clear pairing token.');
    }
  };

  // Only render bounding boxes that passed strict validation from the real vision model
  const verifiedBoxes = (latestResult?.objects ?? []).filter(
    (obj) => obj.box && validateHudBoundingBox(obj.box) !== null,
  );
  const detectedLabels = (latestResult?.objects ?? []).slice(0, 8);
  const hasVisualSource = camera.cameraActive || Boolean(uploadedPreviewUrl);
  const cameraStatusLabel = describeCameraStatusLabel(
    camera.engineStatus,
    camera.facing,
    camera.permissionState,
  );

  const wsBadgeText = privacyShutdownActive
    ? 'Halted'
    : !isOnline
      ? 'Offline · local preview OK'
      : socket.wsState === 'connected'
        ? 'AI Live'
        : socket.wsState === 'auth_required'
          ? 'Token needed'
          : socket.wsState === 'connecting'
            ? 'Connecting'
            : 'AI Retry';

  const voiceHudState = deriveVoiceHudState({
    listening,
    recognising: transcribing,
    thinking: frameManager.analyzing,
    speaking,
    speechPaused,
    isOnline,
    micPermission,
    privacyLocked: privacyShutdownActive,
  });

  const voiceBadgeTone =
    voiceHudState.state === 'listening'
      ? 'border-emerald-500/40 bg-emerald-950/55 text-emerald-200'
      : voiceHudState.state === 'recognising' || voiceHudState.state === 'thinking'
        ? 'border-[#C5A46D]/40 bg-[#171B23]/55 text-[#D6BA88]'
        : voiceHudState.state === 'speaking'
          ? 'border-indigo-500/40 bg-indigo-950/55 text-indigo-200'
          : voiceHudState.state === 'paused' || voiceHudState.state === 'connection_lost'
            ? 'border-amber-500/40 bg-[#1D1912]/55 text-amber-200'
            : voiceHudState.state === 'mic_disabled'
              ? 'border-rose-500/40 bg-rose-950/55 text-rose-200'
              : 'border-[#E6E8ED]/14 bg-[#12161E]/70 text-[#C9CED8]';

  const statusTone = privacyShutdownActive
    ? 'text-emerald-200 border-emerald-500/35 bg-emerald-950/45'
    : !isOnline || socket.wsState === 'auth_required'
      ? 'text-amber-200 border-amber-500/35 bg-[#1D1912]/50'
      : socket.wsState === 'connected'
        ? 'text-emerald-200 border-emerald-500/35 bg-emerald-950/45'
        : 'text-[#E6E8ED] border-[#E6E8ED]/20 bg-[#12161E]/70';

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {/* Top Dual-Mode Controller Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#E6E8ED]/14 bg-[#090B10]/80 p-0.5">
            <button
              type="button"
              onClick={modeCtrl.switchToCameraHUD}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                displayMode === 'camera_hud'
                  ? 'bg-[#C5A46D]/20 text-[#D6BA88]'
                  : 'text-[#9299A5] hover:text-[#E6E8ED]'
              }`}
              data-testid="hud-mode-camera"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Camera HUD</span>
            </button>
            <button
              type="button"
              onClick={modeCtrl.switchToFullScreenVision}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                displayMode === 'fullscreen_vision'
                  ? 'bg-[#C5A46D]/20 text-[#D6BA88]'
                  : 'text-[#9299A5] hover:text-[#E6E8ED]'
              }`}
              data-testid="hud-mode-vision"
            >
              <LayoutPanelLeft className="h-3.5 w-3.5" />
              <span>Full-Screen Vision</span>
            </button>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${statusTone}`}
            data-testid="hud-ws-status"
          >
            {isOnline && socket.wsState === 'connected' ? (
              <Wifi className="h-3 w-3" />
            ) : (
              <WifiOff className="h-3 w-3" />
            )}
            <span>{wsBadgeText}</span>
          </span>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              camera.cameraActive && !camera.cameraPaused
                ? 'border-[#C5A46D]/40 bg-[#171B23]/50 text-[#D6BA88]'
                : 'border-[#E6E8ED]/14 bg-[#12161E]/70 text-[#C9CED8]'
            }`}
            data-testid="hud-camera-status"
          >
            {camera.cameraActive && !camera.cameraPaused && (
              <span className="h-1.5 w-1.5 rounded-full bg-[#C5A46D] animate-pulse" />
            )}
            <span>{cameraStatusLabel}</span>
          </span>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${voiceBadgeTone}`}
            data-testid="hud-voice-status"
          >
            <Mic className="h-3 w-3" />
            <span>{voiceHudState.label}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => modeCtrl.toggleDisplayMode()}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-[#E6E8ED]/14 bg-[#12161E] px-3 py-1.5 text-xs font-medium text-[#E6E8ED] hover:border-[#C5A46D]/40 hover:text-[#D6BA88]"
            data-testid="hud-mode-toggle"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Toggle Mode</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E8ED]/14 bg-[#12161E] px-3 py-1.5 text-xs font-medium text-[#E6E8ED] hover:border-[#C5A46D]/40 hover:text-[#D6BA88]"
            data-testid="hud-settings-toggle"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Setup</span>
          </button>

          <button
            type="button"
            onClick={() => void handlePrivacyShutdown()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-900/60"
            data-testid="hud-privacy-shutdown"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            <span>Privacy Off</span>
          </button>
        </div>
      </div>

      {/* Phase 3.2A Context Profile Selector (NEVER auto-activates camera or microphone) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E6E8ED]/10 bg-[#0B0E14] px-3 py-2">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Assistant context profile"
        >
          {CONTEXT_PROFILE_LIST.map((profile) => {
            const active = settings.activeContextProfile === profile.id;
            return (
              <button
                key={profile.id}
                type="button"
                onClick={() => void handleSelectProfile(profile.id)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#C5A46D]/20 text-[#D6BA88] ring-1 ring-inset ring-[#C5A46D]/40'
                    : 'text-[#9299A5] hover:bg-[#1E232E]/70 hover:text-[#E6E8ED]'
                }`}
                data-testid={`hud-profile-${profile.id}`}
              >
                {profile.shortLabel}
              </button>
            );
          })}
        </div>

        <p className="text-[11px] text-[#9299A5]">
          {activeProfileSpec.quietTextOnly && (
            <span className="mr-1.5 font-semibold text-amber-300">Quiet mode ·</span>
          )}
          {activeProfileSpec.privacyNotice}
        </p>
      </div>

      {/* Secure-Context / Error Alerts */}
      {!camera.secureContext && (
        <div className="rounded-xl border border-amber-500/35 bg-[#1D1912]/25 px-4 py-3 text-xs text-amber-100">
          <p className="font-semibold">HTTPS required for live Android camera access</p>
          <p className="mt-1 text-amber-200/90">
            Android Chrome blocks <code className="font-mono">getUserMedia</code> on plain HTTP LAN
            addresses. Open KAREN over HTTPS (or USB <code className="font-mono">adb reverse</code>
            ), or tap <strong>Test with Image</strong> to verify HUD overlays now.
          </p>
        </div>
      )}

      {camera.cameraError && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-100">
          {camera.cameraError}
        </div>
      )}

      {hudError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-[#1D1912]/25 px-4 py-2.5 text-xs text-amber-100">
          <span>{hudError}</span>
          <button
            type="button"
            onClick={() => setHudError(null)}
            aria-label="Dismiss error"
            className="text-amber-200 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {voiceError && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-950/25 px-4 py-2.5 text-xs text-rose-100">
          {voiceError}
        </div>
      )}

      {pendingVoiceConfirm && (
        <div
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#C5A46D]/45 bg-[#171B23]/35 px-4 py-3 text-xs text-[#E6E8ED]"
          data-testid="hud-voice-confirm"
        >
          <span>
            <strong className="font-semibold text-[#D6BA88]">Voice confirmation:</strong>{' '}
            {pendingVoiceConfirm.summary}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleConfirmPendingVoice()}
              className="rounded-lg bg-[#C5A46D] px-3 py-1.5 text-xs font-semibold text-[#090B10] hover:bg-[#D6BA88]"
              data-testid="hud-voice-confirm-accept"
            >
              Confirm
            </button>
            <button
              type="button"
              onClick={() => setPendingVoiceConfirm(null)}
              className="rounded-lg border border-[#E6E8ED]/22 px-3 py-1.5 text-xs font-medium text-[#E6E8ED] hover:bg-[#1E232E]"
              data-testid="hud-voice-confirm-cancel"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Setup / Auth / Camera Architecture Drawer */}
      {settingsOpen && (
        <div className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#E6E8ED]">
              Android Camera Engine, Security &amp; HTTPS Setup
            </h3>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="rounded-md p-1 text-[#9299A5] hover:bg-[#1E232E] hover:text-[#E6E8ED]"
              aria-label="Close setup panel"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#C9CED8]">
                  KAREN Server Address (optional)
                </label>
                <input
                  type="url"
                  value={serverUrlDraft}
                  onChange={(e) => setServerUrlDraft(e.target.value)}
                  placeholder="Leave blank for same origin (recommended)"
                  className="mt-1 w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-xs text-[#E6E8ED] placeholder:text-[#9299A5] focus:border-[#C5A46D] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#C9CED8]">
                  Frame capture interval (seconds, 2–30)
                </label>
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={intervalDraft}
                  onChange={(e) => setIntervalDraft(Number(e.target.value))}
                  className="mt-1 w-32 rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-xs font-mono text-[#E6E8ED] focus:border-[#C5A46D] focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[#C9CED8]">
                <input
                  type="checkbox"
                  checked={settings.hudHideSensitiveNotifications}
                  onChange={(e) =>
                    void onUpdateSettings({ hudHideSensitiveNotifications: e.target.checked })
                  }
                  className="rounded border-[#E6E8ED]/22 bg-[#12161E] accent-[#C5A46D]"
                />
                <span>Hide sensitive reminder banners while in Mobile HUD mode</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleSaveHudSettings()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#C5A46D]/20 px-3.5 py-2 text-xs font-semibold text-[#D6BA88] hover:bg-[#C5A46D]/30"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Save HUD Settings</span>
                </button>
                {settingsNotice && (
                  <span className="text-xs text-[#C5A46D]">{settingsNotice}</span>
                )}
              </div>
            </div>

            <div className="space-y-3">
              <div className="rounded-lg border border-[#E6E8ED]/10 bg-[#090B10]/70 p-3 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#E6E8ED]">
                  <KeyRound className="h-3.5 w-3.5 text-[#C5A46D]" />
                  <span>
                    Pairing Token Auth:{' '}
                    {hudConfig?.authEnabled ? (
                      <span className="text-emerald-300">Enabled ({hudConfig.tokenPreview})</span>
                    ) : (
                      <span className="text-[#9299A5]">Off (single-device local mode)</span>
                    )}
                  </span>
                </div>
                <input
                  type="password"
                  value={pairingToken}
                  onChange={(e) => {
                    setPairingToken(e.target.value);
                    try {
                      window.localStorage.setItem(HUD_TOKEN_STORAGE_KEY, e.target.value.trim());
                    } catch {
                      // ignore
                    }
                  }}
                  placeholder="Enter pairing token if enabled on server"
                  className="w-full rounded-md border border-[#E6E8ED]/14 bg-[#12161E] px-2.5 py-1.5 text-xs font-mono text-[#E6E8ED] placeholder:text-[#9299A5] focus:border-[#C5A46D] focus:outline-none"
                />
                {generatedTokenNotice && (
                  <p className="rounded bg-[#171B23]/60 px-2 py-1 text-[11px] font-mono text-[#D6BA88] break-all">
                    New token (save on phone): {generatedTokenNotice}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRotatePairingToken()}
                    className="rounded-md border border-[#C5A46D]/35 bg-[#C5A46D]/12 px-2.5 py-1 text-[11px] font-medium text-[#D6BA88] hover:bg-[#C5A46D]/20"
                  >
                    Generate / Rotate Token
                  </button>
                  {hudConfig?.authEnabled && (
                    <button
                      type="button"
                      onClick={() => void handleClearPairingToken()}
                      className="rounded-md border border-[#E6E8ED]/14 px-2.5 py-1 text-[11px] text-[#C9CED8] hover:bg-[#1E232E]"
                    >
                      Disable Token Auth
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-[#9299A5]">
                  Permission: <span className="font-mono text-[#C9CED8]">{camera.permissionState}</span> · Live video tracks: <span className="font-mono text-[#C9CED8]">{camera.activeTrackCount}</span>
                </p>
                {usageSnapshot && (
                  <p className="border-t border-[#E6E8ED]/10 pt-2 text-[11px] font-mono text-[#9299A5]">
                    Today: {usageSnapshot.requestCount}/{usageSnapshot.dailyRequestLimit} req · $
                    {usageSnapshot.estimatedUsd.toFixed(4)}/${usageSnapshot.dailySpendLimitUsd.toFixed(2)}
                    {settings.lowBandwidthMode ? ' · Low-BW' : ''}
                  </p>
                )}
              </div>

              <div className="rounded-lg border border-[#E6E8ED]/10 bg-[#090B10]/70 p-3 text-[11px] leading-relaxed text-[#C9CED8]">
                <p className="font-semibold text-[#D6BA88]">
                  CameraX vs Web/PWA Camera Architecture
                </p>
                <p className="mt-1 text-[#9299A5]">
                  This project is an installable HTTPS PWA (React + Vite + Express). It uses WebRTC{' '}
                  <code className="font-mono">getUserMedia</code> with CameraX-style lifecycle
                  controls (explicit permission, rear/front switch, background suspend &amp;
                  foreground recovery, instant track release). Native CameraX is required only when
                  packaged as an Android APK (via Capacitor/Kotlin wrapper) for screen-off
                  foreground-service control.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MAIN DUAL-MODE STAGE — single persistent <video> mount so mode switching NEVER restarts camera */}
      <div
        className={
          displayMode === 'fullscreen_vision'
            ? 'grid gap-4 lg:grid-cols-12 lg:items-start'
            : 'block'
        }
      >
        {/* Camera Viewport (Monocular HUD OR Top/Left Stage in Full-Screen Vision) */}
        <div
          className={`relative overflow-hidden rounded-2xl border border-[#E6E8ED]/10 bg-[#05080f] ${
            displayMode === 'camera_hud'
              ? 'min-h-[64vh] w-full sm:min-h-[70vh]'
              : 'min-h-[300px] w-full sm:min-h-[360px] lg:col-span-7 lg:min-h-[540px]'
          }`}
          data-testid="hud-viewport"
        >
          {/* Persistent live video element */}
          <video
            ref={camera.videoRef}
            muted
            playsInline
            autoPlay
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
              camera.cameraActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
            } ${camera.facing === 'user' ? 'scale-x-[-1]' : ''}`}
          />

          {/* Uploaded image fallback with bounding boxes aligned strictly to image bounds */}
          {!camera.cameraActive && uploadedPreviewUrl && (
            <div
              className={`absolute inset-0 flex items-center justify-center bg-[#05080f] px-3 ${
                displayMode === 'camera_hud' ? 'pt-12 pb-44 sm:pb-40' : 'pt-12 pb-4'
              }`}
            >
              <div className="relative inline-flex max-h-full max-w-full items-center justify-center">
                <img
                  src={uploadedPreviewUrl}
                  alt="Selected frame for HUD visual analysis"
                  className={`block w-auto max-w-full rounded-lg object-contain ${
                    displayMode === 'camera_hud'
                      ? 'max-h-[38vh] sm:max-h-[44vh]'
                      : 'max-h-[44vh] lg:max-h-[460px]'
                  }`}
                />
                {verifiedBoxes.map((obj, idx) => {
                  const box = obj.box!;
                  const rect = boxToPercentRect(box);
                  return (
                    <div
                      key={`${obj.label}-${idx}`}
                      style={rect}
                      className="pointer-events-none absolute border-2 border-[#C5A46D]/90 bg-[#C5A46D]/8"
                      data-testid="hud-bounding-box"
                    >
                      <span className="absolute -top-5 left-0 rounded bg-[#C5A46D] px-1.5 py-0.5 text-[10px] font-semibold text-[#090B10] whitespace-nowrap">
                        {obj.label}
                        {typeof obj.confidence === 'number'
                          ? ` ${Math.round(obj.confidence * 100)}%`
                          : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Idle placeholder when no stream or image is active */}
          {!hasVisualSource && (
            <div
              className={`absolute inset-0 flex flex-col items-center justify-center px-6 text-center ${
                displayMode === 'camera_hud' ? 'pb-32 pt-12 sm:pb-24' : 'pb-6 pt-12'
              }`}
            >
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#C5A46D]/30 bg-[#C5A46D]/10 text-[#C5A46D]">
                {privacyShutdownActive ? (
                  <ShieldCheck className="h-8 w-8 text-emerald-300" />
                ) : (
                  <Camera className="h-8 w-8" />
                )}
              </div>
              <h3 className="mt-4 font-display text-lg font-semibold text-[#E6E8ED]">
                {privacyShutdownActive
                  ? 'Privacy Shutdown Active'
                  : 'KAREN Mobile Vision HUD'}
              </h3>
              <p className="mt-1.5 max-w-md text-xs text-[#9299A5]">
                {privacyShutdownActive
                  ? 'Camera tracks, microphone, and frame transmission are halted. Start the camera manually when ready.'
                  : 'Local camera preview works even offline. Images are never saved to disk by default, and camera permission is only requested when you tap Start Camera.'}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleStartCamera()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#C5A46D] px-4 py-2.5 text-xs font-semibold text-[#090B10] hover:bg-[#D6BA88]"
                  data-testid="hud-start-camera"
                >
                  <Camera className="h-4 w-4" />
                  <span>Start Camera</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#E6E8ED]/14 bg-[#12161E]/90 px-4 py-2.5 text-xs font-medium text-[#E6E8ED] hover:border-[#C5A46D]/40 hover:text-[#D6BA88]"
                  data-testid="hud-upload-trigger"
                >
                  <Upload className="h-4 w-4" />
                  <span>Test with Image</span>
                </button>
              </div>
            </div>
          )}

          {/* Hidden file input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => void handleUploadFrame(e)}
            className="hidden"
          />

          {/* Monocular Reticle Brackets (shown only over active camera/image feed) */}
          {displayMode === 'camera_hud' && hasVisualSource && (
            <div
              className="pointer-events-none absolute inset-x-4 bottom-24 top-12 sm:inset-x-6"
              aria-hidden="true"
            >
              <div className="absolute left-0 top-0 h-7 w-7 border-l-2 border-t-2 border-[#C5A46D]/75" />
              <div className="absolute right-0 top-0 h-7 w-7 border-r-2 border-t-2 border-[#C5A46D]/75" />
              <div className="absolute bottom-0 left-0 h-7 w-7 border-b-2 border-l-2 border-[#C5A46D]/75" />
              <div className="absolute bottom-0 right-0 h-7 w-7 border-b-2 border-r-2 border-[#C5A46D]/75" />
              <div className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#C5A46D]/35" />
              <div className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#D6BA88]/80" />
            </div>
          )}

          {/* Verified Bounding Boxes for live camera stream (never fabricated) */}
          {camera.cameraActive &&
            verifiedBoxes.map((obj, idx) => {
              const box = obj.box!;
              const rect = boxToPercentRect(box);
              return (
                <div
                  key={`${obj.label}-${idx}`}
                  style={rect}
                  className="pointer-events-none absolute border-2 border-[#C5A46D]/90 bg-[#C5A46D]/8"
                  data-testid="hud-bounding-box"
                >
                  <span className="absolute -top-5 left-0 rounded bg-[#C5A46D] px-1.5 py-0.5 text-[10px] font-semibold text-[#090B10] whitespace-nowrap">
                    {obj.label}
                    {typeof obj.confidence === 'number'
                      ? ` ${Math.round(obj.confidence * 100)}%`
                      : ''}
                  </span>
                </div>
              );
            })}

          {/* Top Floating HUD Branding & Telemetry Row */}
          <div className="pointer-events-none absolute left-3 right-3 top-3 z-10 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
              <span className="shrink-0 rounded-md border border-[#C5A46D]/30 bg-[#090B10]/85 px-2 py-1 font-display text-[10px] font-bold tracking-widest text-[#D6BA88] backdrop-blur-sm">
                KAREN · {displayMode === 'camera_hud' ? 'HUD' : 'VISION'}
              </span>
              {voiceHudState.state !== 'idle' && (
                <span
                  className={`shrink-0 rounded-md px-2 py-1 font-mono text-[10px] backdrop-blur-sm ${
                    voiceHudState.state === 'listening'
                      ? 'bg-emerald-500/25 text-emerald-100'
                      : voiceHudState.state === 'speaking'
                        ? 'bg-indigo-500/30 text-indigo-100'
                        : voiceHudState.state === 'mic_disabled'
                          ? 'bg-rose-500/30 text-rose-100'
                          : voiceHudState.state === 'connection_lost' || voiceHudState.state === 'paused'
                            ? 'bg-amber-500/30 text-amber-100'
                            : 'bg-[#C5A46D]/25 text-[#E6E8ED]'
                  }`}
                >
                  {voiceHudState.label}
                </span>
              )}
              {camera.cameraPaused && hasVisualSource && (
                <span className="shrink-0 rounded-md bg-amber-500/30 px-2 py-1 font-mono text-[10px] text-amber-100 backdrop-blur-sm">
                  Paused
                </span>
              )}
              {settings.lowBandwidthMode && (
                <span className="shrink-0 rounded-md bg-[#12161E]/85 px-2 py-1 font-mono text-[10px] text-[#C9CED8] backdrop-blur-sm">
                  Low-BW
                </span>
              )}
            </div>

            {latestResult ? (
              <span className="shrink-0 rounded-md bg-[#090B10]/80 px-2 py-1 font-mono text-[10px] text-[#C9CED8] backdrop-blur-sm">
                {new Date(latestResult.analyzedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                <span className="hidden sm:inline">
                  {' · '}
                  {latestResult.durationMs}ms
                </span>
              </span>
            ) : camera.resolutionLabel ? (
              <span className="shrink-0 rounded-md bg-[#090B10]/80 px-2 py-1 font-mono text-[10px] text-[#C9CED8] backdrop-blur-sm">
                {camera.resolutionLabel}
              </span>
            ) : null}
          </div>

          {/* Camera HUD Mode Bottom Overlay */}
          {displayMode === 'camera_hud' && (
            <div className="absolute bottom-3 left-3 right-3 space-y-2">
              {/* Floating Text Question Box (toggled by Text button inside Camera HUD mode) */}
              {hudTextInputOpen && !privacyShutdownActive && (
                <form
                  onSubmit={handleAskSubmit}
                  className="flex gap-2 rounded-xl border border-[#C5A46D]/35 bg-[#090B10]/90 p-2 backdrop-blur-md"
                >
                  <input
                    type="text"
                    value={questionInput}
                    onChange={(e) => setQuestionInput(e.target.value)}
                    placeholder="Ask KAREN about what you see..."
                    disabled={privacyShutdownActive}
                    autoFocus
                    className="min-w-0 flex-1 rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-1.5 text-xs text-[#E6E8ED] placeholder:text-[#9299A5] focus:border-[#C5A46D] focus:outline-none disabled:opacity-45"
                    data-testid="hud-inline-question-input"
                  />
                  <button
                    type="submit"
                    disabled={
                      privacyShutdownActive ||
                      frameManager.analyzing ||
                      !questionInput.trim() ||
                      !hasVisualSource
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-[#C5A46D] px-3 py-1.5 text-xs font-semibold text-[#090B10] hover:bg-[#D6BA88] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Ask</span>
                  </button>
                </form>
              )}

              {/* Floating Observation Card (real AI observations only) */}
              {(latestResult || interimTranscript || lastRecognizedText || lastVoiceStatus) && (
                <div className="rounded-xl border border-[#C5A46D]/25 bg-[#090B10]/80 px-3.5 py-2.5 backdrop-blur-md">
                  {(interimTranscript || lastRecognizedText) && (
                    <p className="mb-1 text-[11px] font-medium text-emerald-300">
                      {interimTranscript
                        ? `Heard: "${interimTranscript}"`
                        : `Last heard: "${lastRecognizedText}"`}
                    </p>
                  )}
                  {lastVoiceStatus && !interimTranscript && (
                    <p className="mb-1 text-[11px] text-[#C5A46D]/90">{lastVoiceStatus}</p>
                  )}
                  {latestResult && (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[#D6BA88]">
                          {latestResult.sceneSummary}
                        </p>
                        <span className="text-[10px] text-[#9299A5]">
                          AI observation · verify critical details
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#E6E8ED]">
                        {latestResult.observation}
                      </p>
                      {detectedLabels.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {detectedLabels.map((obj, i) => (
                            <span
                              key={`${obj.label}-${i}`}
                              className="rounded border border-[#C5A46D]/30 bg-[#C5A46D]/12 px-2 py-0.5 text-[10px] font-medium text-[#E6E8ED]"
                            >
                              {obj.label}
                              {obj.box ? ' · boxed' : ''}
                            </span>
                          ))}
                        </div>
                      )}
                      {latestResult.ocrText && (
                        <p className="mt-2 rounded bg-[#12161E]/90 px-2 py-1 font-mono text-[11px] text-[#E6E8ED]">
                          Text: {latestResult.ocrText}
                        </p>
                      )}
                      {(onSaveMemory || onSaveNote) && (
                        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#E6E8ED]/10 pt-2">
                          {onSaveMemory && (
                            <button
                              type="button"
                              onClick={() => void handleSaveObservationAsMemory()}
                              disabled={saveBusy !== null}
                              className="inline-flex items-center gap-1 rounded border border-[#C5A46D]/35 bg-[#C5A46D]/12 px-2 py-1 text-[10px] font-medium text-[#D6BA88] hover:bg-[#C5A46D]/20 disabled:opacity-50"
                              data-testid="hud-save-observation"
                            >
                              <BookmarkPlus className="h-3 w-3" />
                              <span>{saveBusy === 'memory' ? 'Saving...' : 'Save observation'}</span>
                            </button>
                          )}
                          {onSaveNote && (
                            <button
                              type="button"
                              onClick={() => void handleSaveObservationAsNote()}
                              disabled={saveBusy !== null}
                              className="inline-flex items-center gap-1 rounded border border-[#E6E8ED]/14 bg-[#12161E]/90 px-2 py-1 text-[10px] font-medium text-[#E6E8ED] hover:bg-[#1E232E] disabled:opacity-50"
                              data-testid="hud-save-note"
                            >
                              <NotebookPen className="h-3 w-3" />
                              <span>
                                {saveBusy === 'note'
                                  ? 'Saving...'
                                  : settings.activeContextProfile === 'supermarket'
                                    ? 'Save to Shop note'
                                    : settings.activeContextProfile === 'college' ||
                                        settings.activeContextProfile === 'library'
                                      ? 'Save to College note'
                                      : 'Save note'}
                              </span>
                            </button>
                          )}
                          {saveFeedback && (
                            <span className="text-[10px] text-emerald-300">{saveFeedback}</span>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Bottom Floating Controls */}
              <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-[#E6E8ED]/14 bg-[#090B10]/85 px-2.5 py-2 backdrop-blur-md">
                <div className="flex flex-wrap items-center gap-1.5">
                  {camera.cameraActive ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleTogglePause()}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#1E232E] px-2.5 py-1.5 text-xs font-medium text-[#E6E8ED] hover:bg-[#262C38]"
                      >
                        {camera.cameraPaused ? (
                          <Play className="h-3.5 w-3.5" />
                        ) : (
                          <Pause className="h-3.5 w-3.5" />
                        )}
                        <span className="hidden sm:inline">
                          {camera.cameraPaused ? 'Resume' : 'Pause'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void camera.switchCamera()}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#1E232E] px-2.5 py-1.5 text-xs font-medium text-[#E6E8ED] hover:bg-[#262C38]"
                        title="Switch between rear and front camera"
                        data-testid="hud-switch-camera"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">
                          {camera.facing === 'environment' ? 'Rear' : 'Front'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleStopVision()}
                        className="inline-flex items-center gap-1 rounded-lg bg-rose-950/70 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/70"
                        title="Stop vision and release camera"
                        data-testid="hud-stop-vision"
                      >
                        <Square className="h-3 w-3 fill-current" />
                        <span className="hidden sm:inline">Stop Vision</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleStartCamera()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#C5A46D] px-3 py-1.5 text-xs font-semibold text-[#090B10] hover:bg-[#D6BA88]"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        <span>Start</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#1E232E] px-2.5 py-1.5 text-xs font-medium text-[#E6E8ED] hover:bg-[#262C38]"
                        aria-label="Upload image frame"
                        title="Upload image frame"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Upload</span>
                      </button>
                    </>
                  )}

                  {hasVisualSource && (
                    <button
                      type="button"
                      onClick={() =>
                        void frameManager.analyzeFrame({ force: true, speak: true })
                      }
                      disabled={frameManager.analyzing || (camera.cameraPaused && !uploadedFrame)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#C5A46D]/40 bg-[#C5A46D]/18 px-2.5 py-1.5 text-xs font-semibold text-[#E6E8ED] hover:bg-[#C5A46D]/28 disabled:opacity-50"
                      data-testid="hud-scan-now"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{frameManager.analyzing ? 'Scanning' : 'Scan'}</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {speaking && onInterruptAndListen && (
                    <button
                      type="button"
                      onClick={onInterruptAndListen}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1.5 text-xs font-semibold text-[#090B10] hover:bg-amber-300"
                      title="Interrupt KAREN and ask a new question"
                      data-testid="hud-barge-in"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Interrupt</span>
                    </button>
                  )}
                  {speaking && (
                    <button
                      type="button"
                      onClick={onStopSpeaking}
                      className="rounded-lg bg-rose-950/75 p-1.5 text-rose-200 hover:bg-rose-900/75"
                      title="Stop speaking"
                      aria-label="Stop speaking"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                    </button>
                  )}
                  {!speaking && lastSpokenText && onRepeatLastAnswer && (
                    <button
                      type="button"
                      onClick={() => void onRepeatLastAnswer()}
                      className="rounded-lg bg-[#1E232E] p-1.5 text-[#E6E8ED] hover:bg-[#262C38]"
                      title="Repeat previous answer"
                      aria-label="Repeat previous answer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (!privacyShutdownActive) setHudTextInputOpen((v) => !v);
                    }}
                    disabled={privacyShutdownActive}
                    className={`rounded-lg p-1.5 disabled:cursor-not-allowed disabled:opacity-45 ${
                      hudTextInputOpen && !privacyShutdownActive
                        ? 'bg-[#C5A46D]/25 text-[#D6BA88]'
                        : 'bg-[#1E232E] text-[#E6E8ED] hover:bg-[#262C38]'
                    }`}
                    title={
                      privacyShutdownActive
                        ? 'Disabled during Privacy Shutdown'
                        : 'Type a question about this frame'
                    }
                    aria-label="Text question"
                    data-testid="hud-text-question-toggle"
                  >
                    <MessageSquare className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateSettings({ visionAutoSpeak: !settings.visionAutoSpeak })
                    }
                    className="rounded-lg bg-[#1E232E] p-1.5 text-[#E6E8ED] hover:bg-[#262C38]"
                    title={
                      effectiveAutoSpeak ? 'Mute spoken HUD replies' : 'Enable spoken HUD replies'
                    }
                    aria-label={
                      effectiveAutoSpeak ? 'Mute spoken HUD replies' : 'Enable spoken HUD replies'
                    }
                  >
                    {effectiveAutoSpeak ? (
                      <Volume2 className="h-4 w-4 text-[#C5A46D]" />
                    ) : (
                      <VolumeX className="h-4 w-4 text-[#9299A5]" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleVoiceAskClick}
                    disabled={transcribing || privacyShutdownActive}
                    aria-disabled={transcribing || privacyShutdownActive}
                    title={
                      privacyShutdownActive
                        ? 'Disabled while Privacy Shutdown is active. Start the camera to resume.'
                        : 'Ask KAREN with voice'
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${
                      listening
                        ? 'bg-emerald-400 text-[#090B10]'
                        : 'bg-[#C5A46D]/20 text-[#E6E8ED] hover:bg-[#C5A46D]/30'
                    }`}
                    data-testid="hud-voice-ask"
                  >
                    {listening ? (
                      <MicOff className="h-3.5 w-3.5" />
                    ) : (
                      <Mic className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {privacyShutdownActive
                        ? 'Ask'
                        : transcribing
                          ? 'Recognising'
                          : listening
                            ? 'Listening'
                            : 'Ask'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Full-Screen Vision Analysis Panel (below preview on mobile, side-by-side on desktop) */}
        {displayMode === 'fullscreen_vision' && (
          <div className="space-y-4 lg:col-span-5" data-testid="hud-vision-panel">
            {/* Controls & Vision Frame Manager */}
            <div className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {camera.cameraActive ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleTogglePause()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E232E] px-3 py-2 text-xs font-medium text-[#E6E8ED] hover:bg-[#262C38]"
                    >
                      {camera.cameraPaused ? (
                        <Play className="h-3.5 w-3.5" />
                      ) : (
                        <Pause className="h-3.5 w-3.5" />
                      )}
                      <span>{camera.cameraPaused ? 'Resume' : 'Pause'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void camera.switchCamera()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E232E] px-3 py-2 text-xs font-medium text-[#E6E8ED] hover:bg-[#262C38]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{camera.facing === 'environment' ? 'Rear cam' : 'Front cam'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStopVision()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-950/70 px-3 py-2 text-xs font-medium text-rose-200 hover:bg-rose-900/70"
                    >
                      <CameraOff className="h-3.5 w-3.5" />
                      <span>Stop Vision</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleStartCamera()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#C5A46D] px-3.5 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#D6BA88]"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      <span>Start Camera</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E8ED]/14 bg-[#12161E] px-3 py-2 text-xs font-medium text-[#E6E8ED] hover:bg-[#1E232E]"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>Upload Frame</span>
                    </button>
                  </>
                )}

                <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-[#C9CED8]">
                  <input
                    type="checkbox"
                    checked={autoScanEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setAutoScanEnabled(next);
                      if (next) frameManager.resumeTransmission();
                      else frameManager.stopTransmission();
                    }}
                    className="rounded border-[#E6E8ED]/22 bg-[#12161E] accent-[#C5A46D]"
                  />
                  <span>Auto ({settings.hudIntervalSec}s)</span>
                </label>
              </div>

              {/* Adjustable capture interval + frame telemetry */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E6E8ED]/10 bg-[#090B10]/60 px-3 py-2 text-[11px] text-[#9299A5]">
                <div className="flex items-center gap-2">
                  <span>Interval:</span>
                  <select
                    value={settings.hudIntervalSec}
                    onChange={(e) =>
                      void onUpdateSettings({ hudIntervalSec: Number(e.target.value) })
                    }
                    className="rounded border border-[#E6E8ED]/14 bg-[#12161E] px-1.5 py-0.5 font-mono text-[11px] text-[#E6E8ED]"
                    aria-label="Frame capture interval"
                  >
                    {[2, 3, 4, 5, 6, 8, 10, 15, 20, 30].map((sec) => (
                      <option key={sec} value={sec}>
                        {sec}s
                      </option>
                    ))}
                  </select>
                </div>
                <span className="font-mono text-[10px]">
                  Last: {frameManager.frameStats.lastSuccessAt
                    ? new Date(frameManager.frameStats.lastSuccessAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })
                    : '—'}{' '}
                  · {formatFrameBytes(frameManager.frameStats.lastFrameBytes)} · Tracks: {camera.activeTrackCount}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {activeProfileSpec.quickPrompts.map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    onClick={() =>
                      void frameManager.analyzeFrame({
                        question: q.prompt,
                        force: true,
                        speak: true,
                      })
                    }
                    disabled={privacyShutdownActive || frameManager.analyzing || !hasVisualSource}
                    className="rounded-lg border border-[#E6E8ED]/14 bg-[#12161E] px-2.5 py-1.5 text-[11px] font-medium text-[#E6E8ED] hover:border-[#C5A46D]/40 hover:text-[#D6BA88] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {q.label}
                  </button>
                ))}
              </div>

              <form onSubmit={handleAskSubmit} className="flex gap-2">
                <input
                  type="text"
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  disabled={privacyShutdownActive}
                  placeholder={
                    privacyShutdownActive
                      ? 'Privacy shutdown active — start camera to resume'
                      : 'Ask KAREN about this frame...'
                  }
                  className="min-w-0 flex-1 rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 text-xs text-[#E6E8ED] placeholder:text-[#9299A5] focus:border-[#C5A46D] focus:outline-none disabled:cursor-not-allowed disabled:opacity-45"
                />
                <button
                  type="button"
                  onClick={handleVoiceAskClick}
                  disabled={transcribing || privacyShutdownActive}
                  aria-disabled={transcribing || privacyShutdownActive}
                  aria-label="Voice question"
                  className={`rounded-lg px-3 py-2 disabled:cursor-not-allowed disabled:opacity-45 ${
                    listening
                      ? 'bg-emerald-400 text-[#090B10]'
                      : 'border border-[#E6E8ED]/14 bg-[#12161E] text-[#D6BA88] hover:bg-[#1E232E]'
                  }`}
                >
                  {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
                <button
                  type="submit"
                  disabled={
                    privacyShutdownActive ||
                    frameManager.analyzing ||
                    !questionInput.trim() ||
                    !hasVisualSource
                  }
                  aria-label="Send visual question"
                  className="rounded-lg bg-[#C5A46D] px-3 py-2 text-[#090B10] hover:bg-[#D6BA88] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9299A5]">
                <span>
                  Voice:{' '}
                  <strong className="text-[#E6E8ED]">
                    {voiceHudState.label}
                  </strong>
                  {' · '}
                  <span className="text-[#9299A5]">
                    {activeProfileSpec.quietTextOnly
                      ? 'Muted (Library)'
                      : settings.visionAutoSpeak
                        ? 'Auto-speak on'
                        : 'Muted'}
                  </span>
                </span>
                <div className="flex items-center gap-2">
                  {speaking && onInterruptAndListen && (
                    <button
                      type="button"
                      onClick={onInterruptAndListen}
                      className="font-semibold text-amber-300 hover:underline"
                    >
                      Interrupt &amp; Ask
                    </button>
                  )}
                  {speaking && onPauseSpeaking && onResumeSpeaking && (
                    <button
                      type="button"
                      onClick={speechPaused ? onResumeSpeaking : onPauseSpeaking}
                      className="text-[#C9CED8] hover:text-[#D6BA88]"
                    >
                      {speechPaused ? 'Resume' : 'Pause'}
                    </button>
                  )}
                  {speaking ? (
                    <button
                      type="button"
                      onClick={onStopSpeaking}
                      className="font-medium text-rose-300 hover:underline"
                    >
                      Stop
                    </button>
                  ) : (
                    <>
                      {lastSpokenText && onRepeatLastAnswer && (
                        <button
                          type="button"
                          onClick={() => void onRepeatLastAnswer()}
                          className="text-[#C9CED8] hover:text-[#D6BA88]"
                        >
                          Repeat
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateSettings({ visionAutoSpeak: !settings.visionAutoSpeak })
                        }
                        className="text-[#C9CED8] hover:text-[#D6BA88]"
                      >
                        {effectiveAutoSpeak ? 'Mute' : 'Unmute'}
                      </button>
                    </>
                  )}
                </div>
              </div>
              {lastRecognizedText && (
                <p className="rounded-md bg-[#090B10]/70 px-2.5 py-1.5 text-[11px] text-emerald-300">
                  Recognised: &ldquo;{lastRecognizedText}&rdquo;
                </p>
              )}
            </div>

            {/* Active Observation Card */}
            <div className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#E6E8ED]">
                  Latest Visual Observation
                </h3>
                <span className="text-[10px] text-[#9299A5]">
                  AI observation · verify critical details
                </span>
              </div>

              {latestResult ? (
                <div className="space-y-2 text-xs">
                  <p className="font-semibold text-[#D6BA88]">{latestResult.sceneSummary}</p>
                  <p className="leading-relaxed text-[#E6E8ED]">{latestResult.observation}</p>
                  {latestResult.spatialNote && (
                    <p className="text-[11px] text-[#9299A5]">
                      Spatial layout:{' '}
                      <span className="text-[#C9CED8]">{latestResult.spatialNote}</span>
                    </p>
                  )}
                  {latestResult.ocrText && (
                    <div className="rounded-lg bg-[#090B10] p-2.5 font-mono text-[11px] text-[#E6E8ED]">
                      {latestResult.ocrText}
                    </div>
                  )}
                  {latestResult.objects.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {latestResult.objects.map((obj, idx) => (
                        <span
                          key={`${obj.label}-${idx}`}
                          className="rounded-md border border-[#C5A46D]/30 bg-[#C5A46D]/10 px-2 py-0.5 text-[11px] text-[#E6E8ED]"
                        >
                          {obj.label}
                          {typeof obj.confidence === 'number'
                            ? ` · ${Math.round(obj.confidence * 100)}%`
                            : ''}
                          {obj.box ? ' · boxed' : ''}
                        </span>
                      ))}
                    </div>
                  )}
                  {latestResult.uncertain && (
                    <p className="text-[11px] text-amber-300">
                      Confidence note: part of this scene is unclear or obscured.
                    </p>
                  )}
                  {(onSaveMemory || onSaveNote) && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-[#E6E8ED]/10 pt-2.5">
                      {onSaveMemory && (
                        <button
                          type="button"
                          onClick={() => void handleSaveObservationAsMemory()}
                          disabled={saveBusy !== null}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#C5A46D]/35 bg-[#C5A46D]/12 px-2.5 py-1.5 text-[11px] font-medium text-[#D6BA88] hover:bg-[#C5A46D]/20 disabled:opacity-50"
                        >
                          <BookmarkPlus className="h-3.5 w-3.5" />
                          <span>{saveBusy === 'memory' ? 'Saving...' : 'Save observation'}</span>
                        </button>
                      )}
                      {onSaveNote && (
                        <button
                          type="button"
                          onClick={() => void handleSaveObservationAsNote()}
                          disabled={saveBusy !== null}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E8ED]/14 bg-[#12161E] px-2.5 py-1.5 text-[11px] font-medium text-[#E6E8ED] hover:bg-[#1E232E] disabled:opacity-50"
                        >
                          <NotebookPen className="h-3.5 w-3.5" />
                          <span>{saveBusy === 'note' ? 'Saving...' : 'Save note'}</span>
                        </button>
                      )}
                      {saveFeedback && (
                        <span className="text-[11px] text-emerald-300">{saveFeedback}</span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[#9299A5]">
                  No observations yet. Start the camera or upload a frame and tap a quick command.
                </p>
              )}
            </div>

            {/* Recent Observations (in-memory only) */}
            <div className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#E6E8ED]">
                  Recent Observations
                </h3>
                {recentObservations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRecentObservations([])}
                    className="inline-flex items-center gap-1 text-[11px] text-[#9299A5] hover:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Clear</span>
                  </button>
                )}
              </div>
              {recentObservations.length === 0 ? (
                <p className="text-xs text-[#9299A5]">
                  Observations stay in session memory only (never recorded to disk).
                </p>
              ) : (
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {recentObservations.map((obs) => (
                    <div
                      key={obs.id}
                      className="rounded-lg border border-[#E6E8ED]/10 bg-[#090B10]/60 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[#D6BA88] truncate">
                          {obs.sceneSummary}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-[#9299A5]">
                          {new Date(obs.analyzedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#C9CED8] line-clamp-2">
                        {obs.observation}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Compact Voice Command Reference Strip */}
      <div className="rounded-xl border border-[#E6E8ED]/10 bg-[#0B0E14] px-4 py-2.5 text-[11px] text-[#9299A5]">
        <span className="font-semibold text-[#C9CED8]">Voice commands:</span>{' '}
        &ldquo;what am I looking at?&rdquo; · &ldquo;describe this&rdquo; · &ldquo;explain this&rdquo; · &ldquo;read this text&rdquo; · &ldquo;repeat that&rdquo; · &ldquo;stop speaking&rdquo; · &ldquo;switch to camera HUD&rdquo; · &ldquo;switch to full-screen mode&rdquo; · &ldquo;stop vision&rdquo; (confirm) · &ldquo;remember this&rdquo; (confirm)
      </div>
    </div>
  );
}
