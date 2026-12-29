export type ErrorContext = 'chat' | 'stt' | 'tts' | 'vision' | 'mic' | 'general';

const DEFAULT_TIMEOUT_MESSAGE =
  "KAREN couldn't complete that response right now. Please try again.";

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: string; message?: string };
  return (
    e.name === 'AbortError' ||
    e.code === 'ABORT_ERR' ||
    /^(?:request aborted|aborted|the operation was aborted)/i.test(e.message ?? '')
  );
}

export function isTimeoutError(err: unknown): boolean {
  if (!err) return false;
  const raw = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : '';
  return (
    name === 'TimeoutError' ||
    /MODEL_FIRST_CHUNK_TIMEOUT|STREAM_TIMEOUT|TIMED?\s*OUT|ETIMEDOUT|DEADLINE_EXCEEDED/i.test(raw)
  );
}

/**
 * Strips potential secrets, tokens, and excessive detail so diagnostic logs
 * remain safe for development inspection without leaking sensitive data.
 */
export function sanitizeDiagnosticError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  return raw
    .replace(/\b(sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,}|ghp_[0-9A-Za-z]{16,}|xox[baprs]-[0-9A-Za-z-]{10,})\b/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/([?&](?:key|token|api_key|access_token)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

/**
 * Centralized error-to-message mapper for KAREN AI.
 * Never exposes raw internal codes (e.g. MODEL_FIRST_CHUNK_TIMEOUT), stack traces,
 * API keys, or sensitive request details to end users.
 */
export function formatUserFriendlyError(err: unknown, context: ErrorContext = 'general'): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const name = err && typeof err === 'object' ? String((err as { name?: string }).name ?? '') : '';

  if (isAbortError(err)) {
    return context === 'chat'
      ? 'Response cancelled.'
      : context === 'vision'
        ? 'Frame analysis cancelled.'
        : 'Request cancelled.';
  }

  // Privacy shutdown / lock
  if (/privacy\s+shutdown|privacy\s+lock/i.test(raw)) {
    return context === 'stt' || context === 'mic'
      ? 'Privacy shutdown is active. Resume camera access in Mobile HUD to re-enable the microphone.'
      : 'Privacy shutdown is active. Restart the camera manually to resume.';
  }

  // Microphone DOM errors
  if (context === 'mic' || /NotAllowedError|PermissionDeniedError|NotFoundError|NotReadableError|TrackStartError|SecurityError/i.test(name)) {
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Microphone access was denied. Allow microphone permission in your browser settings and try again.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No microphone was detected. Connect a microphone and try again.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Your microphone is busy or being used by another app. Close other audio apps and retry.';
    }
    if (name === 'SecurityError') {
      return 'Microphone access requires a secure HTTPS or localhost connection.';
    }
    if (/track.*ended|revoked|interrupted/i.test(raw)) {
      return 'Microphone access was interrupted. Allow microphone permission and tap Speak to try again.';
    }
  }

  // API key / auth provider errors
  if (/403|PERMISSION_DENIED|API_KEY_INVALID|GEMINI_API_KEY is not configured/i.test(raw)) {
    if (/not configured/i.test(raw)) {
      return 'The AI service is not configured yet on the server. Check Settings > Secrets and try again.';
    }
    return 'The AI provider rejected the server API configuration. Please verify GEMINI_API_KEY in Settings > Secrets.';
  }

  // Rate limits & quota
  if (/429|RESOURCE_EXHAUSTED|rate\s+limit|daily\s+(?:request|spending)\s+limit/i.test(raw)) {
    if (/daily\s+(?:request|spending)\s+limit/i.test(raw)) {
      return raw;
    }
    if (context === 'stt') {
      return 'Transcription rate limit reached. Wait a moment and try speaking again.';
    }
    return 'KAREN is temporarily busy due to a rate limit. Please wait a moment and try again.';
  }

  // Missing model
  if (/404|NOT_FOUND/i.test(raw)) {
    return 'The selected AI model is currently unavailable. Switch models in Settings > AI Configuration.';
  }

  // Internal timeout errors
  if (isTimeoutError(err)) {
    if (context === 'stt') {
      return "KAREN couldn't transcribe that audio in time. Please try speaking again.";
    }
    if (context === 'tts') {
      return 'Voice synthesis timed out. Switching to fallback voice if available.';
    }
    if (context === 'vision') {
      return "KAREN couldn't analyze that frame in time. Please try again.";
    }
    return DEFAULT_TIMEOUT_MESSAGE;
  }

  // Server 5xx errors
  if (/\b(?:HTTP\s*)?5(?:00|02|03|04)\b|Internal\s+Server\s+Error|Bad\s+Gateway|Service\s+Unavailable/i.test(raw)) {
    return 'KAREN encountered a server issue right now. Please try again in a moment.';
  }

  // Network / connectivity failures
  if (/Failed to fetch|NetworkError|ECONNREFUSED|ENOTFOUND|ECONNRESET|fetch failed|socket hang up/i.test(raw)) {
    return "KAREN couldn't reach the server right now. Check your internet connection and try again.";
  }

  // Guard against leaking stack traces, uppercase internal constants, or JSON blobs
  if (
    !raw.trim() ||
    /\b[A-Z][A-Z0-9_]{5,}\b/.test(raw) ||
    raw.includes('at ') && raw.includes('\n') ||
    /^\s*[\[{]/.test(raw) ||
    raw.length > 260
  ) {
    if (context === 'stt') {
      return "KAREN couldn't transcribe that audio right now. Please try again.";
    }
    if (context === 'tts') {
      return 'Voice playback is temporarily unavailable.';
    }
    if (context === 'vision') {
      return "KAREN couldn't analyze that camera view right now. Please try again.";
    }
    return DEFAULT_TIMEOUT_MESSAGE;
  }

  return raw.trim();
}
