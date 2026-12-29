import {
  isNonCommandContext,
  stripLeadingWakePhrase,
  stripPoliteCommandPrefix,
  trimTrailingPunctuation,
} from './commandSafety.ts';
import type { HudBoundingBox, HudDetectedObject } from '../types.ts';

export type HudVoiceCommand =
  | { kind: 'vision_query'; question: string; label: string }
  | { kind: 'set_mode'; mode: 'camera_hud' | 'fullscreen_vision' }
  | { kind: 'stop_vision' }
  | { kind: 'resume_vision' }
  | { kind: 'none' };

/**
 * Parses Phase 3.1 Mobile Vision HUD voice commands into deterministic actions.
 * Returns { kind: 'none' } for negated, quoted, meta-question, or unrecognized phrases.
 */
export function parseHudVoiceCommand(rawTranscript: string): HudVoiceCommand {
  const { stripped } = stripLeadingWakePhrase(rawTranscript);
  const cleanedRaw = trimTrailingPunctuation(stripped);
  const lower = cleanedRaw.toLowerCase();
  if (!lower) return { kind: 'none' };

  if (isNonCommandContext(stripped)) {
    return { kind: 'none' };
  }

  const commandBody = stripPoliteCommandPrefix(lower);

  // Mode switching commands (anchored to require unambiguous intent)
  if (
    /^(?:(?:switch|change|go)\s+(?:to\s+)?(?:the\s+)?(?:camera\s+hud|hud\s+mode|monocular\s+hud|hud)|camera\s+hud|hud\s+mode)$/.test(
      commandBody,
    )
  ) {
    return { kind: 'set_mode', mode: 'camera_hud' };
  }

  if (
    /^(?:(?:switch|change|go)\s+(?:to\s+)?(?:the\s+)?(?:full[\s-]?screen(?:\s+vision)?(?:\s+mode)?|vision\s+mode|split\s+mode)|full\s+screen|fullscreen|full\s+screen\s+mode|full-screen\s+mode|fullscreen\s+vision\s+mode)$/.test(
      commandBody,
    )
  ) {
    return { kind: 'set_mode', mode: 'fullscreen_vision' };
  }

  // Vision pause / stop / resume commands
  if (
    /^(?:stop|pause|halt|freeze)\s+(?:the\s+)?(?:vision|analysis|scanning|hud\s+analysis|camera\s+analysis)$/.test(
      commandBody,
    )
  ) {
    return { kind: 'stop_vision' };
  }

  if (
    /^(?:resume|start|restart|continue|unpause)\s+(?:the\s+)?(?:vision|analysis|scanning|hud\s+analysis|camera\s+analysis)$/.test(
      commandBody,
    )
  ) {
    return { kind: 'resume_vision' };
  }

  // Built-in visual intelligence queries (preserve full user prompt whenever specific detail is given)
  if (/^(?:what\s+(?:am\s+i|are\s+we)\s+looking\s+at|what\s+is\s+(?:this|in\s+front\s+of\s+me))$/.test(commandBody)) {
    return {
      kind: 'vision_query',
      label: 'What am I looking at?',
      question:
        'What am I looking at right now? Identify clearly visible objects, note their rough position in the frame, and summarize briefly.',
    };
  }

  if (/^describe\s+(?:the\s+)?(?:scene|view|surroundings|room|environment)(?:\b.*)?$/.test(commandBody)) {
    const isGeneric = /^describe\s+(?:the\s+)?(?:scene|view|surroundings|room|environment)$/.test(commandBody);
    return {
      kind: 'vision_query',
      label: 'Describe the scene',
      question: isGeneric
        ? 'Describe the visible scene, main objects, lighting, and overall environment in 2 concise sentences.'
        : stripped.trim(),
    };
  }

  if (/^(?:read|transcribe|scan)\s+(?:this|the|that)?\s*(?:text|words|sign|label|writing|paragraph|page)(?:\b.*)?$/.test(commandBody)) {
    const isGeneric = /^(?:read|transcribe|scan)\s+(?:this|the|that)?\s*(?:text|words|sign|label|writing)$/.test(
      commandBody,
    );
    return {
      kind: 'vision_query',
      label: 'Read the text',
      question: isGeneric
        ? 'Read only the clearly legible text visible in this frame verbatim. Mark any blurry or occluded characters as uncertain.'
        : stripped.trim(),
    };
  }

  if (/^explain\s+(?:this|what\s+i\s+see|what\s+is\s+here)(?:\b.*)?$/.test(commandBody)) {
    const isGeneric = /^explain\s+(?:this|what\s+i\s+see|what\s+is\s+here)$/.test(commandBody);
    return {
      kind: 'vision_query',
      label: 'Explain this',
      question: isGeneric
        ? 'Explain what is clearly visible in this frame, its likely purpose or context, and call out anything uncertain.'
        : stripped.trim(),
    };
  }

  return { kind: 'none' };
}

/**
 * Validates that a bounding box returned by the vision model consists of four finite
 * normalized coordinates [ymin, xmin, ymax, xmax] within [0, 1000] with positive area.
 * Invalid, collapsed, or out-of-range boxes are strictly rejected so the HUD never
 * renders fabricated coordinates.
 */
export function validateHudBoundingBox(raw: unknown): HudBoundingBox | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const nums = raw.map((v) => (typeof v === 'number' ? v : Number.NaN));
  if (nums.some((n) => !Number.isFinite(n))) return null;

  const [ymin, xmin, ymax, xmax] = nums;
  if (ymin < 0 || xmin < 0 || ymax > 1000 || xmax > 1000) return null;
  if (ymax - ymin < 15 || xmax - xmin < 15) return null;

  return [
    Math.round(ymin),
    Math.round(xmin),
    Math.round(ymax),
    Math.round(xmax),
  ];
}

/**
 * Extracts and sanitizes a JSON block from a Gemini text response and produces
 * a strictly grounded HUD payload. If JSON is absent or malformed, falls back to
 * plain-text observation with objects: [] and zero invented bounding boxes.
 */
export function parseStructuredVisionPayload(rawText: string): {
  sceneSummary: string;
  observation: string;
  spatialNote?: string;
  ocrText?: string;
  objects: HudDetectedObject[];
  uncertain: boolean;
} {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    return {
      sceneSummary: 'Unclear frame',
      observation: 'No clear visual detail could be determined from this frame.',
      objects: [],
      uncertain: true,
    };
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');

  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const jsonSlice = candidate.slice(firstBrace, lastBrace + 1);
    try {
      const parsed = JSON.parse(jsonSlice) as Record<string, unknown>;
      const rawObjects = Array.isArray(parsed.objects) ? parsed.objects : [];
      const objects: HudDetectedObject[] = [];

      for (const entry of rawObjects.slice(0, 12)) {
        if (!entry || typeof entry !== 'object') continue;
        const obj = entry as Record<string, unknown>;
        const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 60) : '';
        if (!label) continue;

        const conf =
          typeof obj.confidence === 'number' && Number.isFinite(obj.confidence)
            ? Math.min(1, Math.max(0, obj.confidence))
            : undefined;
        const validBox = validateHudBoundingBox(obj.box);
        objects.push({
          label,
          ...(conf !== undefined ? { confidence: Number(conf.toFixed(2)) } : {}),
          ...(validBox ? { box: validBox } : {}),
        });
      }

      const sceneSummary =
        typeof parsed.sceneSummary === 'string' && parsed.sceneSummary.trim()
          ? parsed.sceneSummary.trim().slice(0, 180)
          : 'Scene observation';
      const observation =
        typeof parsed.observation === 'string' && parsed.observation.trim()
          ? parsed.observation.trim().slice(0, 900)
          : sceneSummary;
      const spatialNote =
        typeof parsed.spatialNote === 'string' && parsed.spatialNote.trim()
          ? parsed.spatialNote.trim().slice(0, 260)
          : undefined;
      const ocrText =
        typeof parsed.ocrText === 'string' && parsed.ocrText.trim()
          ? parsed.ocrText.trim().slice(0, 600)
          : undefined;
      const uncertain = Boolean(parsed.uncertain);

      return {
        sceneSummary,
        observation,
        ...(spatialNote ? { spatialNote } : {}),
        ...(ocrText ? { ocrText } : {}),
        objects,
        uncertain,
      };
    } catch {
      // Fall through to safe plain-text fallback with zero invented objects/boxes.
    }
  }

  return {
    sceneSummary: trimmed.split(/[.!?]\s/)[0].slice(0, 120) || 'Scene observation',
    observation: trimmed.slice(0, 900),
    objects: [],
    uncertain: /\b(unclear|uncertain|blurry|dark|hard to see|cannot tell|not visible)\b/i.test(trimmed),
  };
}

/**
 * Validates and normalizes an optional configurable KAREN backend server URL.
 * Empty string means "same origin" (recommended for hosted/proxied PWA usage).
 */
export function normalizeServerBaseUrl(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { valid: true, normalized: '' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalized: '', error: 'Enter a valid http:// or https:// server address.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, normalized: '', error: 'Only http:// and https:// server addresses are allowed.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host.includes('169.254.169.254')
  ) {
    return { valid: false, normalized: '', error: 'That address is not permitted.' };
  }

  // Strip trailing slash for clean endpoint concatenation
  const normalized = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  return { valid: true, normalized };
}

/**
 * Converts an optional HTTP(S) base URL + path into the matching WebSocket URL.
 */
export function buildHudWsUrl(
  baseUrl: string,
  wsPath: string,
  token: string,
  fallbackOrigin?: string,
): string {
  const origin = baseUrl.trim() || fallbackOrigin || 'http://localhost:3000';
  const parsed = new URL(origin);
  const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  const cleanPath = wsPath.startsWith('/') ? wsPath : `/${wsPath}`;
  const fullPath = `${parsed.pathname.replace(/\/+$/, '')}${cleanPath}`;
  const wsUrl = new URL(`${wsProto}//${parsed.host}${fullPath}`);
  if (token.trim()) {
    wsUrl.searchParams.set('token', token.trim());
  }
  return wsUrl.toString();
}

/**
 * Converts a normalized [ymin, xmin, ymax, xmax] (0..1000) box into CSS percentage styles.
 */
export function boxToPercentRect(box: HudBoundingBox): {
  top: string;
  left: string;
  width: string;
  height: string;
} {
  const [ymin, xmin, ymax, xmax] = box;
  return {
    top: `${(ymin / 10).toFixed(2)}%`,
    left: `${(xmin / 10).toFixed(2)}%`,
    width: `${((xmax - xmin) / 10).toFixed(2)}%`,
    height: `${((ymax - ymin) / 10).toFixed(2)}%`,
  };
}
