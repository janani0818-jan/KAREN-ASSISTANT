import {
  hasExplicitVisualContext,
  isNonCommandContext,
  stripLeadingWakePhrase,
  stripPoliteCommandPrefix,
  trimTrailingPunctuation,
  WAKE_ONLY_REGEX,
} from './commandSafety.ts';
import { parsePhase32Command } from './standaloneLogic.ts';
import type { CloudNoteCategory } from '../types.ts';

export type SupportedVoiceLanguageCode =
  | 'en-US'
  | 'en-GB'
  | 'en-IN'
  | 'en-AU'
  | 'ta-IN'
  | 'ja-JP';

export interface VoiceLanguageOption {
  code: SupportedVoiceLanguageCode;
  label: string;
  nativeName: string;
  sttPromptHint: string;
  verificationStatus: 'primary' | 'verify_on_device';
  note: string;
}

/**
 * Supported speech recognition / synthesis languages for Milestone 3.2C.
 * Tamil and Japanese are honestly marked as requiring on-device verification
 * because provider support varies by Android browser, OS pack, and network.
 */
export const SUPPORTED_VOICE_LANGUAGES: readonly VoiceLanguageOption[] = [
  {
    code: 'en-US',
    label: 'English (United States)',
    nativeName: 'English (US)',
    sttPromptHint: 'English (United States)',
    verificationStatus: 'primary',
    note: 'Primary supported language for STT and TTS.',
  },
  {
    code: 'en-GB',
    label: 'English (United Kingdom)',
    nativeName: 'English (UK)',
    sttPromptHint: 'English (United Kingdom)',
    verificationStatus: 'primary',
    note: 'Supported by server STT and browser/neural voices.',
  },
  {
    code: 'en-IN',
    label: 'English (India)',
    nativeName: 'English (India)',
    sttPromptHint: 'English (India)',
    verificationStatus: 'primary',
    note: 'Tuned for Indian English accents; verify on your device.',
  },
  {
    code: 'en-AU',
    label: 'English (Australia)',
    nativeName: 'English (Australia)',
    sttPromptHint: 'English (Australia)',
    verificationStatus: 'primary',
    note: 'Supported for STT and English voices.',
  },
  {
    code: 'ta-IN',
    label: 'Tamil (India)',
    nativeName: 'தமிழ் (Tamil)',
    sttPromptHint: 'Tamil (ta-IN, Tamil script)',
    verificationStatus: 'verify_on_device',
    note: 'Device verification required — quality depends on installed Android voice/STT pack and server STT.',
  },
  {
    code: 'ja-JP',
    label: 'Japanese (Japan)',
    nativeName: '日本語 (Japanese)',
    sttPromptHint: 'Japanese (ja-JP)',
    verificationStatus: 'verify_on_device',
    note: 'Device verification required — quality depends on installed Android voice/STT pack and server STT.',
  },
] as const;

const ALLOWED_LANG_SET = new Set<string>(SUPPORTED_VOICE_LANGUAGES.map((l) => l.code));

export function sanitizeVoiceLanguage(raw?: string | null): SupportedVoiceLanguageCode {
  const trimmed = (raw ?? '').trim();
  if (ALLOWED_LANG_SET.has(trimmed)) {
    return trimmed as SupportedVoiceLanguageCode;
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('ta')) return 'ta-IN';
  if (lower.startsWith('ja')) return 'ja-JP';
  if (lower === 'en-gb') return 'en-GB';
  if (lower === 'en-in') return 'en-IN';
  if (lower === 'en-au') return 'en-AU';
  return 'en-US';
}

export function getVoiceLanguageOption(code?: string | null): VoiceLanguageOption {
  const safe = sanitizeVoiceLanguage(code);
  return (
    SUPPORTED_VOICE_LANGUAGES.find((item) => item.code === safe) ??
    SUPPORTED_VOICE_LANGUAGES[0]
  );
}

export type MicPermissionStatus = 'granted' | 'denied' | 'prompt' | 'unknown';

export type VoiceHudState =
  | 'listening'
  | 'recognising'
  | 'thinking'
  | 'speaking'
  | 'paused'
  | 'mic_disabled'
  | 'connection_lost'
  | 'idle';

export interface VoiceHudStateInfo {
  state: VoiceHudState;
  label: string;
}

/**
 * Derives a single canonical voice status badge shared by Camera HUD,
 * Full-Screen Vision, and Voice Settings views.
 */
export function deriveVoiceHudState(params: {
  listening: boolean;
  recognising: boolean;
  thinking: boolean;
  speaking: boolean;
  speechPaused?: boolean;
  isOnline: boolean;
  micPermission: MicPermissionStatus;
  privacyLocked?: boolean;
  recorderSupported?: boolean;
  sttSupported?: boolean;
}): VoiceHudStateInfo {
  if (params.privacyLocked || params.micPermission === 'denied') {
    return { state: 'mic_disabled', label: 'Mic disabled' };
  }
  if (params.recorderSupported === false && params.sttSupported === false) {
    return { state: 'mic_disabled', label: 'Mic unavailable' };
  }
  if (params.speaking) {
    return params.speechPaused
      ? { state: 'paused', label: 'Speech paused' }
      : { state: 'speaking', label: 'Speaking' };
  }
  if (params.recognising) {
    return { state: 'recognising', label: 'Recognising...' };
  }
  if (params.listening) {
    return { state: 'listening', label: 'Listening...' };
  }
  if (!params.isOnline) {
    return { state: 'connection_lost', label: 'Connection lost' };
  }
  if (params.thinking) {
    return { state: 'thinking', label: 'Thinking...' };
  }
  return { state: 'idle', label: 'Voice ready' };
}

export function formatMicPermissionLabel(status: MicPermissionStatus): string {
  switch (status) {
    case 'granted':
      return 'Allowed';
    case 'denied':
      return 'Blocked';
    case 'prompt':
      return 'Ask on tap';
    default:
      return 'Unknown';
  }
}

export type VoiceCommand32C =
  | { kind: 'wake_ping' }
  | { kind: 'vision_query'; label: string; question: string }
  | { kind: 'repeat_last' }
  | { kind: 'stop_speaking' }
  | { kind: 'set_mode'; mode: 'camera_hud' | 'fullscreen_vision' }
  | { kind: 'stop_vision'; requiresConfirmation: boolean }
  | { kind: 'resume_vision' }
  | { kind: 'remember_this'; text: string; requiresConfirmation: boolean }
  | { kind: 'save_note'; category: CloudNoteCategory; text: string; requiresConfirmation: boolean }
  | { kind: 'find_notes'; query: string }
  | { kind: 'recall_yesterday' }
  | { kind: 'show_memories' }
  | { kind: 'none' };

/**
 * Parses all Milestone 3.2C commands (plus Phase 3.2A/B commands) deterministically.
 * Consequential commands (persistent memory saves, note saves, stopping vision via voice)
 * set `requiresConfirmation: true` so callers can prompt for explicit user confirmation.
 */
export function parseVoiceCommand32C(rawTranscript: string): VoiceCommand32C {
  const original = (rawTranscript ?? '').trim();
  if (!original) return { kind: 'none' };

  if (WAKE_ONLY_REGEX.test(original)) {
    return { kind: 'wake_ping' };
  }

  const { stripped } = stripLeadingWakePhrase(original);
  const strippedNoTrail = trimTrailingPunctuation(stripped);
  const lower = strippedNoTrail.toLowerCase();

  if (!lower) {
    return { kind: 'wake_ping' };
  }

  // Never execute commands inside negations, corrections, quotes, or meta-questions
  if (isNonCommandContext(stripped)) {
    return { kind: 'none' };
  }

  const commandBody = stripPoliteCommandPrefix(lower);

  // Stop speaking immediately (also safe during barge-in, e.g. "stop speaking and tell me the time")
  if (
    /^(?:stop\s+(?:speaking|talking|reading\s+aloud)(?:\s+and\b.*)?|be\s+quiet|quiet|silence|mute\s+speech|cancel\s+speech)$/.test(
      commandBody,
    )
  ) {
    return { kind: 'stop_speaking' };
  }

  // Repeat previous answer (anchored strictly)
  if (
    /^(?:repeat\s+(?:that|this|it|again|last\s+answer|your\s+(?:last|previous)\s+(?:answer|reply|response))|say\s+(?:that|it)\s+again|pardon)$/.test(
      commandBody,
    )
  ) {
    return { kind: 'repeat_last' };
  }

  // Explicitly support "describe this" / "describe the objects on this table" while preserving qualifiers
  if (
    /^describe\s+(?:this\b|that\b|it\b|the\s+(?:scene|view|surroundings|room|environment|objects?|items?|diagram|chart|image|photo|text|board|table|desk|label|sign|page)\b|what\s+(?:i\s+see|am\s+i\s+looking\s+at)\b)/.test(
      commandBody,
    )
  ) {
    const isGeneric = /^describe\s+(?:this|that|it|the\s+scene|what\s+i\s+see|what\s+am\s+i\s+looking\s+at)$/.test(
      commandBody,
    );
    return {
      kind: 'vision_query',
      label: isGeneric ? 'Describe this' : 'Describe visible scene',
      question: isGeneric
        ? 'Describe what is clearly visible in this frame in 2 crisp sentences, noting any uncertainty.'
        : stripped.trim(),
    };
  }

  // Explicitly support "read this text" / "read this paragraph about photosynthesis" while preserving full prompt
  if (
    /^read\s+(?:this\b|the\b|that\b)(?:\s+.*)?(?:text|words|paragraph|page|sign|label|board|whiteboard|receipt|note|document|heading|ingredient|price|equation|formula|slide|writing|card)\b/.test(
      commandBody,
    )
  ) {
    const isGeneric = /^read\s+(?:this|the|that)\s+text$/.test(commandBody);
    return {
      kind: 'vision_query',
      label: isGeneric ? 'Read this text' : 'Read visible text',
      question: isGeneric
        ? 'Read only the clearly legible text visible verbatim. Mark blurry or cut-off parts as uncertain.'
        : stripped.trim(),
    };
  }

  // Handle "remember this." / "remember this: ..." reliably even with trailing STT punctuation
  const rememberMatch = strippedNoTrail.match(/^remember(?:\s+(?:this|that))?(?:\s*[:,-]\s*(.+))?$/i);
  if (rememberMatch) {
    return {
      kind: 'remember_this',
      text: (rememberMatch[1] ?? '').trim(),
      requiresConfirmation: true,
    };
  }

  // Reuse Phase 3.2 parser for remaining commands
  const base = parsePhase32Command(original);
  switch (base.kind) {
    case 'stop_vision':
      return { kind: 'stop_vision', requiresConfirmation: true };
    case 'remember_this':
      return { kind: 'remember_this', text: base.text, requiresConfirmation: true };
    case 'save_note':
      return {
        kind: 'save_note',
        category: base.category,
        text: base.text,
        requiresConfirmation: true,
      };
    case 'wake_ping':
    case 'vision_query':
    case 'set_mode':
    case 'resume_vision':
    case 'find_notes':
    case 'recall_yesterday':
    case 'show_memories':
    case 'none':
      return base;
  }
}

/**
 * Determines whether an utterance captured in Mobile HUD should trigger camera frame
 * analysis or route to normal text/voice conversation chat.
 * Camera availability alone NEVER forces general questions into vision analysis.
 */
export function shouldRouteToVision(
  rawTranscript: string,
  hasVisualSource: boolean,
): boolean {
  if (!hasVisualSource) return false;
  const cmd = parseVoiceCommand32C(rawTranscript);
  if (cmd.kind === 'vision_query') return true;
  if (cmd.kind !== 'none') return false;
  return hasExplicitVisualContext(rawTranscript);
}

export interface SpeechTurnBuffer {
  beginTurn: () => void;
  appendChunk: (text: string) => string;
  completeTurn: () => string;
  setSingleUtterance: (text: string) => string;
  getCurrentTurnText: () => string;
  getLastCompletedText: () => string;
  reset: () => void;
}

/**
 * Tracks spoken text strictly scoped to a single assistant turn so Repeat
 * replays ONLY the latest response and never concatenates prior turns.
 */
export function createSpeechTurnBuffer(maxChars = 1200): SpeechTurnBuffer {
  let currentTurnText = '';
  let lastCompletedText = '';
  let turnActive = false;

  const clampText = (value: string): string => {
    const clean = value.replace(/\s+/g, ' ').trim();
    if (clean.length <= maxChars) return clean;
    return clean.slice(0, maxChars).trim();
  };

  return {
    beginTurn() {
      currentTurnText = '';
      turnActive = true;
    },
    appendChunk(text: string) {
      const clean = text.replace(/\s+/g, ' ').trim();
      if (!clean) return currentTurnText;
      if (!turnActive) {
        currentTurnText = '';
        turnActive = true;
      }
      currentTurnText = clampText(currentTurnText ? `${currentTurnText} ${clean}` : clean);
      // Keep lastCompletedText updated for interrupted mid-stream turns only if user presses Repeat
      return currentTurnText;
    },
    completeTurn() {
      turnActive = false;
      if (currentTurnText) {
        lastCompletedText = currentTurnText;
      }
      return lastCompletedText;
    },
    setSingleUtterance(text: string) {
      const clean = clampText(text);
      turnActive = false;
      if (clean) {
        currentTurnText = clean;
        lastCompletedText = clean;
      }
      return lastCompletedText;
    },
    getCurrentTurnText() {
      return currentTurnText;
    },
    getLastCompletedText() {
      return lastCompletedText || currentTurnText;
    },
    reset() {
      currentTurnText = '';
      lastCompletedText = '';
      turnActive = false;
    },
  };
}

export interface TrackLike {
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

export interface StreamLike {
  getTracks: () => TrackLike[];
}

/**
 * Registers one-shot `ended` listeners on live MediaStream tracks so unexpected
 * permission revocation stops recording cleanly without duplicate cleanup.
 * Calling the returned disposer detaches all listeners BEFORE manual track.stop().
 */
export function attachTrackEndedCleanup(
  stream: StreamLike,
  onUnexpectedEnd: () => void,
): () => void {
  let active = true;
  let handled = false;
  const tracks = stream.getTracks();

  const onEnded = () => {
    if (!active || handled) return;
    handled = true;
    detach();
    onUnexpectedEnd();
  };

  const detach = () => {
    if (!active) return;
    active = false;
    for (const track of tracks) {
      try {
        track.removeEventListener('ended', onEnded);
      } catch {
        // ignore detached tracks
      }
    }
  };

  for (const track of tracks) {
    track.addEventListener('ended', onEnded);
  }

  return detach;
}

export interface TranscriptDeduplicator {
  shouldProcess: (transcript: string, nowMs?: number) => boolean;
  reset: () => void;
}

/**
 * Prevents duplicate voice commands when Android STT emits repeated final events
 * or a user double-taps Stop & Transcribe within a short window.
 */
export function createTranscriptDeduplicator(windowMs = 2200): TranscriptDeduplicator {
  let lastNormalized = '';
  let lastTimestampMs = 0;

  return {
    shouldProcess(transcript: string, nowMs: number = Date.now()) {
      const normalized = transcript
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!normalized) return false;
      if (normalized === lastNormalized && nowMs - lastTimestampMs < windowMs) {
        return false;
      }
      lastNormalized = normalized;
      lastTimestampMs = nowMs;
      return true;
    },
    reset() {
      lastNormalized = '';
      lastTimestampMs = 0;
    },
  };
}

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * Heuristic speaker-echo filter: ignores short transcripts captured while or right after
 * KAREN speaks if almost every word matches what KAREN just spoke aloud.
 */
export function isLikelySelfEcho(
  transcript: string,
  lastSpokenText: string,
  msSinceSpeechEnded: number,
  echoWindowMs = 1800,
): boolean {
  if (!lastSpokenText.trim()) return false;
  if (msSinceSpeechEnded > echoWindowMs) return false;

  const heardWords = tokenizeWords(transcript);
  if (heardWords.length < 3) return false;

  const spokenSet = new Set(tokenizeWords(lastSpokenText));
  if (spokenSet.size === 0) return false;

  let overlap = 0;
  for (const w of heardWords) {
    if (spokenSet.has(w)) overlap += 1;
  }

  // Require >= 75% word overlap so real user barge-in commands still pass cleanly
  return overlap / heardWords.length >= 0.75;
}
