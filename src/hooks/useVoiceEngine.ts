import { useCallback, useEffect, useRef, useState } from 'react';
import { api, streamTts } from '../lib/api';
import {
  decodePcm16Base64ToFloat32,
  matchWakeWord,
  rankPreferredVoices,
  stripMarkdownForSpeech,
} from '../lib/karenLogic';
import { formatUserFriendlyError, isAbortError } from '../lib/errorMessages';
import {
  attachTrackEndedCleanup,
  createSpeechTurnBuffer,
  createTranscriptDeduplicator,
  isLikelySelfEcho,
  sanitizeVoiceLanguage,
  type MicPermissionStatus,
} from '../lib/voiceLogic';
import type { KarenSettings } from '../types';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function isMediaRecorderSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Failed to read recorded audio.'));
        return;
      }
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

function isInsideIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

function formatMicError(err: unknown): string {
  const name = (err as { name?: string })?.name ?? '';
  const inFrame = isInsideIframe();
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return inFrame
      ? 'Microphone access is blocked in this embedded preview. Allow microphone permission in your browser, or open the app in its own tab.'
      : 'Microphone access was denied. Enable microphone permission in your browser site settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was detected. Connect an audio input device and verify Windows sound settings.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is busy or unavailable because another application is holding it exclusively.';
  }
  if (name === 'SecurityError') {
    return inFrame
      ? 'Microphone capture is restricted by the preview frame policy. Open KAREN in a standalone browser tab.'
      : 'Microphone capture requires a secure HTTPS or localhost connection.';
  }
  return 'Could not access the microphone. Check browser permissions and audio input settings.';
}

interface UseVoiceEngineOptions {
  settings: KarenSettings;
  privacyLocked?: boolean;
  onCommandCaptured: (text: string, fromWakeWord: boolean) => void;
}

export function useVoiceEngine({
  settings,
  privacyLocked = false,
  onCommandCaptured,
}: UseVoiceEngineOptions) {
  const [recorderSupported] = useState(() => isMediaRecorderSupported());
  const [sttSupported] = useState(() => Boolean(getSpeechRecognitionCtor()));
  const [ttsSupported] = useState(
    () => typeof window !== 'undefined' && 'speechSynthesis' in window,
  );
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [wakeModeActive, setWakeModeActive] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [speechPaused, setSpeechPaused] = useState(false);
  const [micPermission, setMicPermission] = useState<MicPermissionStatus>('unknown');
  const [lastRecognizedText, setLastRecognizedText] = useState('');
  const [lastSpokenText, setLastSpokenText] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [voiceMode, setVoiceMode] = useState<'recorder' | 'speech_api' | 'none'>(() =>
    isMediaRecorderSupported() ? 'recorder' : getSpeechRecognitionCtor() ? 'speech_api' : 'none',
  );

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const wakeModeRef = useRef(false);
  const wakeRestartTimerRef = useRef<number | null>(null);
  const wakeErrorCountRef = useRef(0);
  const unmountedRef = useRef(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const discardOnStopRef = useRef(false);

  const micStreamRef = useRef<MediaStream | null>(null);
  const trackCleanupRef = useRef<(() => void) | null>(null);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const cleanupInProgressRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const frequencyDataRef = useRef<Uint8Array | null>(null);
  const levelRafRef = useRef<number | null>(null);

  // Silence auto-send tracking
  const recordStartMsRef = useRef(0);
  const hasSpokenRef = useRef(false);
  const speechAccumMsRef = useRef(0);
  const lastSpeechMsRef = useRef(0);

  // Neural TTS streaming playback engine (24kHz PCM + real AnalyserNode visualization)
  const ttsCtxRef = useRef<AudioContext | null>(null);
  const ttsAnalyserRef = useRef<AnalyserNode | null>(null);
  const ttsRafRef = useRef<number | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const ttsNextStartRef = useRef(0);
  const ttsQueueRef = useRef<string[]>([]);
  const ttsDrainingRef = useRef(false);
  const ttsGenerationRef = useRef(0);
  const ttsActiveModeRef = useRef<'neural' | 'browser' | null>(null);

  const speakingRef = useRef(false);
  const speechPausedRef = useRef(false);
  const speechTurnBufferRef = useRef(createSpeechTurnBuffer(1200));
  const lastSpokenTextRef = useRef('');
  const lastSpeechEndMsRef = useRef(0);
  const dedupRef = useRef(createTranscriptDeduplicator(2200));

  const onCommandRef = useRef(onCommandCaptured);
  const settingsRef = useRef(settings);
  const privacyLockedRef = useRef(privacyLocked);

  useEffect(() => {
    onCommandRef.current = onCommandCaptured;
  }, [onCommandCaptured]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    privacyLockedRef.current = privacyLocked;
  }, [privacyLocked]);

  useEffect(() => {
    speakingRef.current = speaking;
  }, [speaking]);

  useEffect(() => {
    speechPausedRef.current = speechPaused;
  }, [speechPaused]);

  // Query microphone permission WITHOUT triggering an unsolicited OS prompt
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;
    let cancelled = false;
    let permStatus: PermissionStatus | null = null;
    navigator.permissions
      .query({ name: 'microphone' as PermissionName })
      .then((res) => {
        if (cancelled) return;
        permStatus = res;
        setMicPermission(res.state as MicPermissionStatus);
        res.onchange = () => {
          if (!cancelled) setMicPermission(res.state as MicPermissionStatus);
        };
      })
      .catch(() => {
        if (!cancelled) setMicPermission('unknown');
      });
    return () => {
      cancelled = true;
      if (permStatus) permStatus.onchange = null;
    };
  }, []);

  // Populate real SpeechSynthesis voices ranked with natural English female voices first (fallback)
  useEffect(() => {
    if (!ttsSupported) return;
    const loadVoices = () => {
      const available = window.speechSynthesis.getVoices();
      if (available.length > 0) {
        setVoices(rankPreferredVoices(available));
      }
    };
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
    };
  }, [ttsSupported]);

  const stopTtsMeter = useCallback(() => {
    if (ttsRafRef.current !== null) {
      cancelAnimationFrame(ttsRafRef.current);
      ttsRafRef.current = null;
    }
    if (!micStreamRef.current) {
      frequencyDataRef.current = null;
      if (!unmountedRef.current) setMicLevel(0);
    }
  }, []);

  const ensureTtsContext = useCallback(() => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ttsCtxRef.current || ttsCtxRef.current.state === 'closed') {
      const ctx = new AudioCtx({ sampleRate: 24000 });
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      analyser.connect(ctx.destination);
      ttsCtxRef.current = ctx;
      ttsAnalyserRef.current = analyser;
    }
    if (ttsCtxRef.current.state === 'suspended') {
      ttsCtxRef.current.resume().catch(() => {});
    }
    return { ctx: ttsCtxRef.current, analyser: ttsAnalyserRef.current! };
  }, []);

  const startTtsMeter = useCallback(() => {
    const analyser = ttsAnalyserRef.current;
    if (!analyser || ttsRafRef.current !== null) return;
    const data = new Uint8Array(analyser.frequencyBinCount);
    frequencyDataRef.current = data;
    let frameCount = 0;
    const tick = () => {
      if (!ttsAnalyserRef.current) return;
      analyser.getByteFrequencyData(data);
      if (frameCount % 4 === 0 && !micStreamRef.current) {
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        setMicLevel(Math.min(1, (sum / (data.length * 255)) * 2.8));
      }
      frameCount++;
      ttsRafRef.current = requestAnimationFrame(tick);
    };
    ttsRafRef.current = requestAnimationFrame(tick);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (speakingRef.current) {
      lastSpeechEndMsRef.current = Date.now();
    }
    ttsGenerationRef.current += 1;
    ttsQueueRef.current = [];
    ttsDrainingRef.current = false;
    ttsActiveModeRef.current = null;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    for (const src of ttsSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore already-stopped nodes
      }
    }
    ttsSourcesRef.current = [];
    ttsNextStartRef.current = 0;
    if (ttsCtxRef.current && ttsCtxRef.current.state === 'suspended') {
      ttsCtxRef.current.resume().catch(() => {});
    }
    stopTtsMeter();
    if (ttsSupported) {
      window.speechSynthesis.cancel();
    }
    if (!unmountedRef.current) {
      setSpeaking(false);
      setSpeechPaused(false);
    }
  }, [stopTtsMeter, ttsSupported]);

  const pauseSpeaking = useCallback(() => {
    if (!speakingRef.current || speechPausedRef.current) return;
    if (ttsActiveModeRef.current === 'neural' && ttsCtxRef.current?.state === 'running') {
      ttsCtxRef.current.suspend().catch(() => {});
    } else if (ttsSupported) {
      try {
        window.speechSynthesis.pause();
      } catch {
        // ignore unsupported browsers
      }
    }
    if (!unmountedRef.current) setSpeechPaused(true);
  }, [ttsSupported]);

  const resumeSpeaking = useCallback(() => {
    if (!speakingRef.current || !speechPausedRef.current) return;
    if (ttsActiveModeRef.current === 'neural' && ttsCtxRef.current?.state === 'suspended') {
      ttsCtxRef.current.resume().catch(() => {});
    } else if (ttsSupported) {
      try {
        window.speechSynthesis.resume();
      } catch {
        // ignore unsupported browsers
      }
    }
    if (!unmountedRef.current) setSpeechPaused(false);
  }, [ttsSupported]);

  const speakWithBrowserFallback = useCallback(
    (cleanText: string): Promise<void> =>
      new Promise((resolve) => {
        if (!ttsSupported || !cleanText) {
          resolve();
          return;
        }
        ttsActiveModeRef.current = 'browser';
        const utterance = new SpeechSynthesisUtterance(cleanText);
        const currentSettings = settingsRef.current;
        const safeLang = sanitizeVoiceLanguage(currentSettings.sttLanguage);
        const available = window.speechSynthesis.getVoices();
        const langPrefix = safeLang.slice(0, 2).toLowerCase();
        const matchingLangVoices = available.filter((v) =>
          v.lang.toLowerCase().startsWith(langPrefix),
        );
        const rankedPool =
          safeLang.startsWith('en')
            ? rankPreferredVoices(available)
            : matchingLangVoices.length > 0
              ? matchingLangVoices
              : rankPreferredVoices(available);
        const chosen =
          (currentSettings.voiceName
            ? rankedPool.find((v) => v.name === currentSettings.voiceName)
            : null) ??
          rankedPool[0] ??
          null;

        utterance.lang = safeLang;
        if (chosen) utterance.voice = chosen;
        utterance.rate = currentSettings.voiceRate;
        utterance.pitch = currentSettings.voicePitch;
        utterance.onstart = () => {
          if (!unmountedRef.current) {
            setSpeaking(true);
            setSpeechPaused(false);
          }
        };
        utterance.onend = () => {
          lastSpeechEndMsRef.current = Date.now();
          resolve();
        };
        utterance.onerror = () => {
          lastSpeechEndMsRef.current = Date.now();
          resolve();
        };
        window.speechSynthesis.speak(utterance);
      }),
    [ttsSupported],
  );

  const speakChunkNeural = useCallback(
    async (cleanText: string, gen: number): Promise<boolean> => {
      const setup = ensureTtsContext();
      if (!setup) return false;
      const { ctx, analyser } = setup;

      const controller = new AbortController();
      ttsAbortRef.current = controller;
      let receivedAnyAudio = false;
      startTtsMeter();

      ttsActiveModeRef.current = 'neural';
      try {
        await streamTts(
          {
            text: cleanText,
            voice: settingsRef.current.neuralVoice || 'Kore',
            language: sanitizeVoiceLanguage(settingsRef.current.sttLanguage),
          },
          {
            onAudioChunk: (base64Pcm) => {
              if (gen !== ttsGenerationRef.current || unmountedRef.current) return;
              const samples = decodePcm16Base64ToFloat32(base64Pcm);
              if (samples.length === 0) return;

              receivedAnyAudio = true;
              if (!unmountedRef.current) setSpeaking(true);

              const buffer = ctx.createBuffer(1, samples.length, 24000);
              buffer.getChannelData(0).set(samples);

              const source = ctx.createBufferSource();
              source.buffer = buffer;
              source.playbackRate.value = Math.min(1.4, Math.max(0.75, settingsRef.current.voiceRate || 1.0));
              source.connect(analyser);

              const now = ctx.currentTime;
              const startAt = Math.max(now + 0.02, ttsNextStartRef.current);
              source.start(startAt);
              ttsNextStartRef.current = startAt + buffer.duration / source.playbackRate.value;
              ttsSourcesRef.current.push(source);
              source.onended = () => {
                ttsSourcesRef.current = ttsSourcesRef.current.filter((s) => s !== source);
              };
            },
          },
          controller.signal,
        );
      } catch {
        // Fallback handled by caller
        return receivedAnyAudio;
      } finally {
        if (ttsAbortRef.current === controller) {
          ttsAbortRef.current = null;
        }
      }

      return receivedAnyAudio;
    },
    [ensureTtsContext, startTtsMeter],
  );

  const drainSpeechQueue = useCallback(async () => {
    if (ttsDrainingRef.current) return;
    ttsDrainingRef.current = true;
    const gen = ttsGenerationRef.current;

    try {
      while (ttsQueueRef.current.length > 0 && gen === ttsGenerationRef.current && !unmountedRef.current) {
        const nextText = ttsQueueRef.current.shift() ?? '';
        const clean = stripMarkdownForSpeech(nextText);
        if (!clean) continue;

        if (!unmountedRef.current) setSpeaking(true);

        if (settingsRef.current.useNeuralTts) {
          const ok = await speakChunkNeural(clean, gen);
          if (!ok && gen === ttsGenerationRef.current) {
            await speakWithBrowserFallback(clean);
          }
        } else {
          await speakWithBrowserFallback(clean);
        }
      }

      // Wait until last scheduled Web Audio buffer finishes playing
      const ctx = ttsCtxRef.current;
      if (ctx && gen === ttsGenerationRef.current && ttsNextStartRef.current > ctx.currentTime) {
        const waitMs = Math.ceil((ttsNextStartRef.current - ctx.currentTime) * 1000) + 60;
        await new Promise((r) => window.setTimeout(r, waitMs));
      }
    } finally {
      if (gen === ttsGenerationRef.current) {
        ttsDrainingRef.current = false;
        ttsActiveModeRef.current = null;
        lastSpeechEndMsRef.current = Date.now();
        stopTtsMeter();
        if (!unmountedRef.current) {
          setSpeaking(false);
          setSpeechPaused(false);
        }
      }
    }
  }, [speakChunkNeural, speakWithBrowserFallback, stopTtsMeter]);

  const beginSpeechTurn = useCallback(() => {
    speechTurnBufferRef.current.beginTurn();
  }, []);

  const completeSpeechTurn = useCallback(() => {
    const committed = speechTurnBufferRef.current.completeTurn();
    lastSpokenTextRef.current = committed;
    if (!unmountedRef.current && committed) {
      setLastSpokenText(committed);
    }
  }, []);

  const enqueueSpeech = useCallback(
    (rawText: string) => {
      const clean = stripMarkdownForSpeech(rawText);
      if (!clean) return;
      const current = speechTurnBufferRef.current.appendChunk(clean);
      lastSpokenTextRef.current = current;
      if (!unmountedRef.current) setLastSpokenText(current);
      ttsQueueRef.current.push(clean);
      drainSpeechQueue().catch(() => {});
    },
    [drainSpeechQueue],
  );

  const speak = useCallback(
    (rawText: string) => {
      const clean = stripMarkdownForSpeech(rawText);
      if (!clean) return;
      stopSpeaking();
      const committed = speechTurnBufferRef.current.setSingleUtterance(clean);
      lastSpokenTextRef.current = committed;
      if (!unmountedRef.current) setLastSpokenText(committed);
      ttsQueueRef.current.push(clean);
      drainSpeechQueue().catch(() => {});
    },
    [drainSpeechQueue, stopSpeaking],
  );

  const repeatLastAnswer = useCallback(() => {
    const prev = speechTurnBufferRef.current.getLastCompletedText().trim();
    if (!prev) {
      if (!unmountedRef.current) {
        setVoiceError('There is no previous spoken answer to repeat yet.');
      }
      return false;
    }
    // Cancel any existing replay/queue before speaking the latest completed answer once
    stopSpeaking();
    ttsQueueRef.current.push(prev);
    drainSpeechQueue().catch(() => {});
    return true;
  }, [drainSpeechQueue, stopSpeaking]);

  const clearWakeRestartTimer = useCallback(() => {
    if (wakeRestartTimerRef.current !== null) {
      window.clearTimeout(wakeRestartTimerRef.current);
      wakeRestartTimerRef.current = null;
    }
  }, []);

  const releaseMicResources = useCallback(() => {
    if (levelRafRef.current !== null) {
      cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    // Detach ended listeners BEFORE stopping tracks so manual stop never looks like revocation
    if (trackCleanupRef.current) {
      const detach = trackCleanupRef.current;
      trackCleanupRef.current = null;
      detach();
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore already-stopped tracks
        }
      });
      micStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (!ttsRafRef.current) {
      frequencyDataRef.current = null;
      if (!unmountedRef.current) setMicLevel(0);
    }
  }, []);

  const attachAnalyserToStream = useCallback((stream: MediaStream, onAutoStopSilence?: () => void) => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    audioCtxRef.current = ctx;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.72;
    source.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);
    frequencyDataRef.current = data;
    let frameCount = 0;
    let lastTickMs = performance.now();

    const tick = () => {
      if (!audioCtxRef.current) return;
      const nowMs = performance.now();
      const dtMs = Math.min(100, nowMs - lastTickMs);
      lastTickMs = nowMs;

      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      const level = Math.min(1, (sum / (data.length * 255)) * 2.6);

      if (frameCount % 4 === 0) {
        setMicLevel(level);
      }

      // Hands-free end-of-speech detection once the user speaks and pauses naturally
      if (onAutoStopSilence && settingsRef.current.autoSendOnSilence) {
        if (level > 0.095) {
          speechAccumMsRef.current += dtMs;
          lastSpeechMsRef.current = nowMs;
          if (speechAccumMsRef.current >= 220) {
            hasSpokenRef.current = true;
          }
        }
        const elapsedMs = nowMs - recordStartMsRef.current;
        const quietMs = nowMs - lastSpeechMsRef.current;
        if (hasSpokenRef.current && elapsedMs > 1200 && quietMs > 1350) {
          onAutoStopSilence();
          return;
        }
      }

      frameCount++;
      levelRafRef.current = requestAnimationFrame(tick);
    };
    levelRafRef.current = requestAnimationFrame(tick);
  }, []);

  const abortActiveRecognition = useCallback(() => {
    wakeModeRef.current = false;
    clearWakeRestartTimer();
    wakeErrorCountRef.current = 0;
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // ignore
      }
    }
    if (!unmountedRef.current) {
      setWakeModeActive(false);
    }
  }, [clearWakeRestartTimer]);

  const stopListening = useCallback(
    (discardRecording = false) => {
      abortActiveRecognition();

      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        discardOnStopRef.current = discardRecording;
        try {
          recorder.stop();
        } catch {
          mediaRecorderRef.current = null;
          recordedChunksRef.current = [];
          releaseMicResources();
          if (!unmountedRef.current) {
            setListening(false);
            setInterimTranscript('');
          }
        }
        return;
      }

      releaseMicResources();
      if (!unmountedRef.current) {
        setListening(false);
        setInterimTranscript('');
      }
    },
    [abortActiveRecognition, releaseMicResources],
  );

  const startRecorderPushToTalk = useCallback(async () => {
    if (privacyLockedRef.current) {
      setVoiceError(formatUserFriendlyError(new Error('Privacy shutdown is active.'), 'mic'));
      return;
    }
    stopSpeaking();
    abortActiveRecognition();
    releaseMicResources();
    setVoiceError(null);
    setInterimTranscript('Listening...');
    setVoiceMode('recorder');
    discardOnStopRef.current = false;
    cleanupInProgressRef.current = false;
    recordedChunksRef.current = [];
    hasSpokenRef.current = false;
    speechAccumMsRef.current = 0;
    recordStartMsRef.current = performance.now();
    lastSpeechMsRef.current = performance.now();

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const errName = (err as { name?: string })?.name ?? '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setMicPermission('denied');
      }
      setInterimTranscript('');
      setListening(false);
      setVoiceError(formatMicError(err));
      return;
    }

    if (unmountedRef.current || privacyLockedRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      setInterimTranscript('');
      setListening(false);
      return;
    }

    setMicPermission('granted');
    micStreamRef.current = stream;

    // Handle unexpected OS permission revocation or mic disconnect while active
    trackCleanupRef.current = attachTrackEndedCleanup(stream, () => {
      if (cleanupInProgressRef.current) return;
      cleanupInProgressRef.current = true;
      discardOnStopRef.current = true;
      transcribeAbortRef.current?.abort();
      transcribeAbortRef.current = null;

      const activeRecorder = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      recordedChunksRef.current = [];
      if (activeRecorder && activeRecorder.state !== 'inactive') {
        try {
          activeRecorder.ondataavailable = null;
          activeRecorder.onstop = null;
          activeRecorder.stop();
        } catch {
          // ignore
        }
      }

      releaseMicResources();
      if (!unmountedRef.current) {
        setListening(false);
        setTranscribing(false);
        setInterimTranscript('');
        setMicPermission((prev) => (prev === 'granted' ? 'prompt' : prev));
        setVoiceError(
          'Microphone access was interrupted or revoked. Please allow microphone access and try again.',
        );
      }
      if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
        navigator.permissions
          .query({ name: 'microphone' as PermissionName })
          .then((res) => {
            if (!unmountedRef.current) setMicPermission(res.state as MicPermissionStatus);
          })
          .catch(() => {});
      }
      cleanupInProgressRef.current = false;
    });

    try {
      attachAnalyserToStream(stream, () => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
          stopListening(false);
        }
      });
    } catch {
      // Visualization failure should never block audio recording
    }

    const mimeType = pickSupportedAudioMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (err) {
      releaseMicResources();
      setInterimTranscript('');
      setListening(false);
      setVoiceError(
        err instanceof Error ? `Audio recorder could not start: ${err.message}` : 'Audio recorder could not start.',
      );
      return;
    }

    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        recordedChunksRef.current.push(event.data);
      }
    };

    recorder.onerror = () => {
      discardOnStopRef.current = true;
      releaseMicResources();
      mediaRecorderRef.current = null;
      recordedChunksRef.current = [];
      if (!unmountedRef.current) {
        setListening(false);
        setTranscribing(false);
        setInterimTranscript('');
        setVoiceError('Microphone recording encountered an error. Please try again.');
      }
    };

    recorder.onstop = async () => {
      const shouldDiscard = discardOnStopRef.current;
      const effectiveMime = recorder.mimeType || mimeType || 'audio/webm';
      const chunks = recordedChunksRef.current;
      recordedChunksRef.current = [];
      mediaRecorderRef.current = null;

      releaseMicResources();

      if (unmountedRef.current) return;
      setListening(false);

      if (shouldDiscard || chunks.length === 0) {
        setInterimTranscript('');
        return;
      }

      const blob = new Blob(chunks, { type: effectiveMime });
      if (blob.size < 400) {
        setInterimTranscript('');
        setVoiceError('Recording was too short. Speak clearly while the mic is active.');
        return;
      }

      setTranscribing(true);
      setVoiceError(null);
      setInterimTranscript('Transcribing...');

      const sttAbort = new AbortController();
      transcribeAbortRef.current = sttAbort;

      try {
        const audioBase64 = await blobToBase64(blob);
        if (sttAbort.signal.aborted || privacyLockedRef.current || unmountedRef.current) {
          return;
        }
        const { text } = await api.transcribeAudio(
          {
            audioBase64,
            mimeType: effectiveMime,
            language: sanitizeVoiceLanguage(settingsRef.current.sttLanguage),
          },
          { signal: sttAbort.signal },
        );

        if (sttAbort.signal.aborted || privacyLockedRef.current || unmountedRef.current) return;
        setTranscribing(false);

        const cleaned = text.trim();
        if (!cleaned) {
          setInterimTranscript('');
          setVoiceError('No speech was detected in the recording. Try speaking closer to your microphone.');
          return;
        }

        const msSinceSpeech = Date.now() - lastSpeechEndMsRef.current;
        if (isLikelySelfEcho(cleaned, lastSpokenTextRef.current, msSinceSpeech)) {
          setInterimTranscript('');
          return;
        }
        if (!dedupRef.current.shouldProcess(cleaned)) {
          setInterimTranscript('');
          return;
        }

        setLastRecognizedText(cleaned);
        setInterimTranscript('');
        onCommandRef.current(cleaned, false);
      } catch (err) {
        if (isAbortError(err) || sttAbort.signal.aborted || unmountedRef.current) {
          if (!unmountedRef.current) {
            setTranscribing(false);
            setInterimTranscript('');
          }
          return;
        }
        setTranscribing(false);
        setInterimTranscript('');
        setVoiceError(formatUserFriendlyError(err, 'stt'));
      } finally {
        if (transcribeAbortRef.current === sttAbort) {
          transcribeAbortRef.current = null;
        }
      }
    };

    try {
      recorder.start(200);
      setListening(true);
      setInterimTranscript(
        settingsRef.current.autoSendOnSilence
          ? 'Listening — pause when finished or tap Stop.'
          : 'Listening — tap Stop when finished speaking.',
      );
    } catch {
      releaseMicResources();
      mediaRecorderRef.current = null;
      setListening(false);
      setInterimTranscript('');
      setVoiceError('Could not start audio recording.');
    }
  }, [abortActiveRecognition, attachAnalyserToStream, releaseMicResources, stopListening, stopSpeaking]);

  // Live SpeechRecognition runs WITHOUT a competing getUserMedia stream
  const startSpeechRecognition = useCallback(
    (continuousWakeMode: boolean) => {
      if (privacyLockedRef.current) {
        setVoiceError(formatUserFriendlyError(new Error('Privacy shutdown is active.'), 'mic'));
        return;
      }
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setVoiceError(
          continuousWakeMode
            ? 'Wake-word mode requires browser SpeechRecognition (Chrome or Edge). Use push-to-talk instead.'
            : 'Voice input is unavailable in this browser.',
        );
        return;
      }

      stopSpeaking();
      abortActiveRecognition();
      releaseMicResources();
      setVoiceError(null);
      setInterimTranscript(continuousWakeMode ? `Listening for "${settingsRef.current.wakePhrase}"...` : 'Listening...');
      setVoiceMode('speech_api');

      const launchInstance = () => {
        if (unmountedRef.current) return;
        const recognition = new Ctor();
        recognition.lang = sanitizeVoiceLanguage(settingsRef.current.sttLanguage);
        recognition.continuous = continuousWakeMode;
        recognition.interimResults = true;
        recognitionRef.current = recognition;

        if (continuousWakeMode) {
          wakeModeRef.current = true;
          setWakeModeActive(true);
        }

        recognition.onresult = (event) => {
          wakeErrorCountRef.current = 0;
          // Suppress speaker feedback while KAREN is actively speaking aloud
          if (speakingRef.current && wakeModeRef.current) {
            return;
          }
          let interim = '';
          let finalChunk = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i];
            const text = result[0]?.transcript ?? '';
            if (result.isFinal) finalChunk += text;
            else interim += text;
          }
          setInterimTranscript((finalChunk || interim).trim());

          const captured = finalChunk.trim();
          if (captured) {
            const msSinceSpeech = Date.now() - lastSpeechEndMsRef.current;
            if (isLikelySelfEcho(captured, lastSpokenTextRef.current, msSinceSpeech)) {
              setInterimTranscript('');
              return;
            }
            if (wakeModeRef.current) {
              const match = matchWakeWord(captured, settingsRef.current.wakePhrase);
              if (match.matched && match.command) {
                if (!dedupRef.current.shouldProcess(match.command)) return;
                setLastRecognizedText(match.command);
                setInterimTranscript('');
                onCommandRef.current(match.command, true);
              } else if (match.matched) {
                speak('Listening.');
                setInterimTranscript('Wake word detected — speak your command...');
              }
            } else {
              if (!dedupRef.current.shouldProcess(captured)) {
                setInterimTranscript('');
                stopListening(true);
                return;
              }
              setLastRecognizedText(captured);
              setInterimTranscript('');
              stopListening(true);
              onCommandRef.current(captured, false);
            }
          }
        };

        recognition.onerror = (event) => {
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            const inFrame = isInsideIframe();
            setVoiceError(
              inFrame
                ? 'Live speech recognition is blocked inside this embedded preview. Use push-to-talk or open KAREN in a standalone tab.'
                : 'Microphone or speech service permission was denied. Enable microphone access in your browser settings.',
            );
            abortActiveRecognition();
            setListening(false);
            setInterimTranscript('');
          } else if (event.error === 'audio-capture') {
            setVoiceError('No working microphone was found for speech recognition.');
            abortActiveRecognition();
            setListening(false);
            setInterimTranscript('');
          } else if (event.error === 'network') {
            wakeErrorCountRef.current += 1;
            setVoiceError(
              'Browser speech recognition could not reach its speech service. Use push-to-talk instead.',
            );
            abortActiveRecognition();
            setListening(false);
            setInterimTranscript('');
          } else if (event.error === 'no-speech' && !wakeModeRef.current) {
            setVoiceError('No speech detected. Try push-to-talk again.');
            abortActiveRecognition();
            setListening(false);
            setInterimTranscript('');
          } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
            wakeErrorCountRef.current += 1;
            setVoiceError(`Voice input error: ${event.error}`);
          }
        };

        recognition.onend = () => {
          if (wakeModeRef.current && !unmountedRef.current) {
            if (wakeErrorCountRef.current >= 3) {
              setVoiceError('Wake listener stopped after repeated errors. Try push-to-talk instead.');
              abortActiveRecognition();
              setListening(false);
              setInterimTranscript('');
              return;
            }
            const delayMs = Math.min(2400, 600 * Math.pow(2, wakeErrorCountRef.current));
            wakeRestartTimerRef.current = window.setTimeout(() => {
              if (wakeModeRef.current && !unmountedRef.current) {
                launchInstance();
              }
            }, delayMs);
          } else {
            recognitionRef.current = null;
            if (!unmountedRef.current) {
              setListening(false);
              setWakeModeActive(false);
            }
          }
        };

        try {
          recognition.start();
          setListening(true);
        } catch {
          wakeErrorCountRef.current += 1;
          setVoiceError('Could not start browser speech recognition.');
          abortActiveRecognition();
          setListening(false);
          setInterimTranscript('');
        }
      };

      launchInstance();
    },
    [abortActiveRecognition, releaseMicResources, speak, stopListening, stopSpeaking],
  );

  const togglePushToTalk = useCallback(() => {
    if (transcribing || privacyLockedRef.current) {
      if (privacyLockedRef.current) {
        setVoiceError(formatUserFriendlyError(new Error('Privacy shutdown is active.'), 'mic'));
      }
      return;
    }
    if (listening && !wakeModeActive) {
      stopListening(false);
      return;
    }
    if (recorderSupported) {
      startRecorderPushToTalk().catch((err) => {
        setVoiceError(formatMicError(err));
        setListening(false);
        setInterimTranscript('');
      });
    } else {
      startSpeechRecognition(false);
    }
  }, [
    listening,
    recorderSupported,
    startRecorderPushToTalk,
    startSpeechRecognition,
    stopListening,
    transcribing,
    wakeModeActive,
  ]);

  const toggleWakeMode = useCallback(() => {
    if (transcribing || privacyLockedRef.current) return;
    if (wakeModeActive) {
      stopListening(true);
    } else {
      startSpeechRecognition(true);
    }
  }, [startSpeechRecognition, stopListening, transcribing, wakeModeActive]);

  // Barge-in: immediately silence KAREN and open microphone for the user's new request
  const interruptAndListen = useCallback(() => {
    if (transcribing || privacyLockedRef.current) return;
    stopSpeaking();
    dedupRef.current.reset();
    if (recorderSupported) {
      startRecorderPushToTalk().catch((err) => {
        setVoiceError(formatMicError(err));
        setListening(false);
        setInterimTranscript('');
      });
    } else {
      startSpeechRecognition(false);
    }
  }, [recorderSupported, startRecorderPushToTalk, startSpeechRecognition, stopSpeaking, transcribing]);

  // Immediate privacy shutdown: abort pending STT, discard audio, release mic tracks & stop speech
  const shutdownMicrophone = useCallback(() => {
    discardOnStopRef.current = true;
    transcribeAbortRef.current?.abort();
    transcribeAbortRef.current = null;
    stopListening(true);
    stopSpeaking();
    dedupRef.current.reset();
    if (!unmountedRef.current) {
      setTranscribing(false);
      setInterimTranscript('');
      setVoiceError(null);
    }
  }, [stopListening, stopSpeaking]);

  // Android foreground microphone restriction & audio-focus cleanup
  useEffect(() => {
    const handleBackground = () => {
      if (document.visibilityState === 'hidden') {
        stopListening(true);
        stopSpeaking();
      }
    };
    const handlePageHide = () => {
      stopListening(true);
      stopSpeaking();
    };
    document.addEventListener('visibilitychange', handleBackground);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleBackground);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [stopListening, stopSpeaking]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      discardOnStopRef.current = true;
      transcribeAbortRef.current?.abort();
      transcribeAbortRef.current = null;
      clearWakeRestartTimer();
      wakeModeRef.current = false;
      recognitionRef.current?.abort();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      releaseMicResources();
      ttsAbortRef.current?.abort();
      stopTtsMeter();
      ttsCtxRef.current?.close().catch(() => {});
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [clearWakeRestartTimer, releaseMicResources, stopTtsMeter]);

  return {
    recorderSupported,
    sttSupported,
    ttsSupported,
    voiceMode,
    voices,
    listening,
    transcribing,
    wakeModeActive,
    speaking,
    speechPaused,
    micPermission,
    lastRecognizedText,
    lastSpokenText,
    interimTranscript,
    voiceError,
    micLevel,
    frequencyDataRef,
    setVoiceError,
    togglePushToTalk,
    toggleWakeMode,
    interruptAndListen,
    shutdownMicrophone,
    stopListening: () => stopListening(true),
    beginSpeechTurn,
    completeSpeechTurn,
    speak,
    enqueueSpeech,
    pauseSpeaking,
    resumeSpeaking,
    repeatLastAnswer,
    stopSpeaking,
  };
}
