import {
  isNonCommandContext,
  stripLeadingWakePhrase,
  stripPoliteCommandPrefix,
  trimTrailingPunctuation,
  WAKE_ONLY_REGEX,
} from './commandSafety.ts';
import type { CloudNoteCategory, ContextProfileId, MemoryCategory } from '../types.ts';

/** Blueprint volumetric constants (synchronized verbatim with firebase-blueprint.json & firestore.rules). */
export const CLOUD_LIMITS = {
  MAX_TAGS: 8,
  MAX_TAG_LEN: 40,
  MAX_MEMORY_LEN: 2000,
  MAX_NOTE_TITLE: 120,
  MAX_NOTE_CONTENT: 8000,
  MAX_CONV_TITLE: 120,
  MAX_DISPLAY_NAME: 80,
  MAX_SPEND_LIMIT_USD: 500,
  MAX_REQUEST_LIMIT: 10000,
} as const;

export interface ContextProfileSpec {
  id: ContextProfileId;
  label: string;
  shortLabel: string;
  description: string;
  quietTextOnly: boolean;
  audioFirst: boolean;
  recommendedIntervalSec: number;
  privacyNotice: string;
  systemGuidance: string;
  quickPrompts: Array<{ label: string; prompt: string; saveNoteCategory?: CloudNoteCategory }>;
}

export const CONTEXT_PROFILES: Record<ContextProfileId, ContextProfileSpec> = {
  default: {
    id: 'default',
    label: 'Everyday Assistant',
    shortLabel: 'Default',
    description: 'Balanced voice and visual assistance with concise analytical replies.',
    quietTextOnly: false,
    audioFirst: false,
    recommendedIntervalSec: 4,
    privacyNotice: 'Camera and microphone remain off until you start them.',
    systemGuidance:
      'Active profile: Everyday Assistant. Balance crisp spoken clarity with practical detail.',
    quickPrompts: [
      { label: 'What am I looking at?', prompt: 'What am I looking at right now? Be concise and note uncertainty.' },
      { label: 'Read text', prompt: 'Read any clearly legible text verbatim and mark unclear parts as uncertain.' },
      { label: 'Explain this', prompt: 'Explain what is clearly visible in this frame and its practical context.' },
    ],
  },
  college: {
    id: 'college',
    label: 'College Study',
    shortLabel: 'College',
    description: 'Study helper: read visible notes, explain diagrams, and save approved study notes.',
    quietTextOnly: false,
    audioFirst: false,
    recommendedIntervalSec: 6,
    privacyNotice: 'Follow classroom recording policies. Only scan material you are permitted to capture.',
    systemGuidance:
      'Active profile: College Study. Focus on structured explanations of diagrams, formulas, whiteboard text, and textbook excerpts. Clearly mark unreadable symbols as uncertain.',
    quickPrompts: [
      {
        label: 'Read study material',
        prompt: 'Transcribe the clearly legible study material, headings, and formulas in this image. Mark blurry parts as uncertain.',
        saveNoteCategory: 'college',
      },
      {
        label: 'Explain diagram',
        prompt: 'Explain the visible diagram or chart step by step for a college student studying the topic.',
        saveNoteCategory: 'college',
      },
      {
        label: 'Quiz me briefly',
        prompt: 'Based only on the visible notes or page, give me 2 short review questions.',
      },
    ],
  },
  supermarket: {
    id: 'supermarket',
    label: 'Supermarket',
    shortLabel: 'Shop',
    description: 'Read product labels, displayed prices, compare ingredients, and save shopping notes.',
    quietTextOnly: false,
    audioFirst: false,
    recommendedIntervalSec: 5,
    privacyNotice: 'Point only at product labels or shelf tags; avoid capturing shoppers.',
    systemGuidance:
      'Active profile: Supermarket. Extract visible product names, weights, nutrition highlights, and displayed shelf prices accurately. Never guess hidden prices or unreadable digits.',
    quickPrompts: [
      {
        label: 'Read label & price',
        prompt: 'Read the product name, net weight, key label claims, and any clearly visible price tag. Mark missing or blurry values as uncertain.',
        saveNoteCategory: 'shopping',
      },
      {
        label: 'Compare products',
        prompt: 'Compare the clearly visible products side by side (size, displayed price, key visible ingredients).',
        saveNoteCategory: 'shopping',
      },
      {
        label: 'Check ingredients',
        prompt: 'Read only the clearly legible ingredient or allergen lines visible on the package.',
      },
    ],
  },
  outdoor: {
    id: 'outdoor',
    label: 'Outdoor',
    shortLabel: 'Outdoor',
    description: 'Concise audio-first scene descriptions and sign reading while safely stationary.',
    quietTextOnly: false,
    audioFirst: true,
    recommendedIntervalSec: 7,
    privacyNotice: 'Only read signs or scan surroundings when safely stationary. Avoid recording bystanders.',
    systemGuidance:
      'Active profile: Outdoor. Use ultra-concise, audio-first sentences (1-2 sentences max). Describe visible surroundings or signs neutrally and never infer traffic safety guarantees.',
    quickPrompts: [
      { label: 'Describe surroundings', prompt: 'In 2 crisp spoken sentences, describe the clearly visible surroundings right in front of me.' },
      { label: 'Read visible sign', prompt: 'Read only the clearly legible text on the sign in front of me.' },
      { label: 'What place is this?', prompt: 'Describe what type of visible place or building this appears to be, clearly stating any uncertainty.' },
    ],
  },
  library: {
    id: 'library',
    label: 'Library (Quiet)',
    shortLabel: 'Library',
    description: 'Silent text-only replies for quiet spaces, material reading, and concept explanations.',
    quietTextOnly: true,
    audioFirst: false,
    recommendedIntervalSec: 8,
    privacyNotice: 'Spoken audio is muted by default. Respect library rules.',
    systemGuidance:
      'Active profile: Library (Quiet Mode). Output concise, well-structured text explanations optimized for silent reading. Never tell the user to speak aloud.',
    quickPrompts: [
      {
        label: 'Read page silently',
        prompt: 'Transcribe the clearly legible text on this page cleanly for silent reading.',
        saveNoteCategory: 'college',
      },
      {
        label: 'Explain concept',
        prompt: 'Explain the main concept shown here in 3 crisp bullet points.',
        saveNoteCategory: 'college',
      },
      {
        label: 'Key takeaway',
        prompt: 'Summarize the core takeaway from this visible excerpt in 1-2 sentences.',
        saveNoteCategory: 'college',
      },
    ],
  },
};

export const CONTEXT_PROFILE_LIST: ContextProfileSpec[] = [
  CONTEXT_PROFILES.default,
  CONTEXT_PROFILES.college,
  CONTEXT_PROFILES.supermarket,
  CONTEXT_PROFILES.outdoor,
  CONTEXT_PROFILES.library,
];

export type Phase32VoiceCommand =
  | { kind: 'wake_ping' }
  | { kind: 'vision_query'; label: string; question: string }
  | { kind: 'set_mode'; mode: 'camera_hud' | 'fullscreen_vision' }
  | { kind: 'stop_vision' }
  | { kind: 'resume_vision' }
  | { kind: 'remember_this'; text: string }
  | { kind: 'save_note'; category: CloudNoteCategory; text: string }
  | { kind: 'find_notes'; query: string }
  | { kind: 'recall_yesterday' }
  | { kind: 'show_memories' }
  | { kind: 'none' };

/**
 * Parses Phase 3.2 standalone Android voice commands across vision, memory, notes, and HUD mode control.
 * Always requires explicit user action for destructive or persistent saves.
 */
export function parsePhase32Command(rawTranscript: string): Phase32VoiceCommand {
  const original = (rawTranscript ?? '').trim();
  if (!original) return { kind: 'none' };

  if (WAKE_ONLY_REGEX.test(original)) {
    return { kind: 'wake_ping' };
  }

  const { stripped } = stripLeadingWakePhrase(original);
  const strippedNoTrail = trimTrailingPunctuation(stripped);
  const lower = strippedNoTrail.toLowerCase();
  if (!lower) return { kind: 'wake_ping' };

  if (isNonCommandContext(stripped)) {
    return { kind: 'none' };
  }

  const commandBody = stripPoliteCommandPrefix(lower);

  // Mode switching (anchored to avoid false triggers inside ordinary sentences)
  if (
    /^(?:(?:switch|change|go)\s+(?:to\s+)?(?:the\s+)?(?:camera\s+mode|camera\s+hud|hud\s+mode|hud)|camera\s+mode|camera\s+hud)$/.test(
      commandBody,
    )
  ) {
    return { kind: 'set_mode', mode: 'camera_hud' };
  }
  if (
    /^(?:(?:switch|change|go)\s+(?:to\s+)?(?:the\s+)?(?:full[\s-]?screen(?:\s+vision)?(?:\s+mode)?|vision\s+mode|split\s+mode)|full[\s-]?screen\s+mode)$/.test(
      commandBody,
    )
  ) {
    return { kind: 'set_mode', mode: 'fullscreen_vision' };
  }

  // Vision stop/resume (anchored strictly)
  if (/^(?:stop|pause|halt)\s+(?:the\s+)?(?:vision|scanning|camera\s+analysis)$/.test(commandBody)) {
    return { kind: 'stop_vision' };
  }
  if (/^(?:resume|start|restart)\s+(?:the\s+)?(?:vision|scanning|camera\s+analysis)$/.test(commandBody)) {
    return { kind: 'resume_vision' };
  }

  // Memory & Notes commands
  const saveCollegeMatch = strippedNoTrail.match(
    /^save\s+(?:this|that|it)?\s*(?:in|to|under)\s+(?:my\s+)?(college|study|shopping|general)\s+notes?(?:\s*[:,-]\s*(.+))?$/i,
  );
  if (saveCollegeMatch) {
    const rawCat = saveCollegeMatch[1].toLowerCase();
    const category: CloudNoteCategory =
      rawCat === 'shopping' ? 'shopping' : rawCat === 'general' ? 'general' : 'college';
    return { kind: 'save_note', category, text: (saveCollegeMatch[2] ?? '').trim() };
  }

  const rememberMatch = strippedNoTrail.match(/^remember(?:\s+(?:this|that))?(?:\s*[:,-]\s*(.+))?$/i);
  if (rememberMatch) {
    return { kind: 'remember_this', text: (rememberMatch[1] ?? '').trim() };
  }

  if (/^(?:what\s+did\s+we\s+(?:discuss|talk\s+about)\s+yesterday)$/.test(commandBody)) {
    return { kind: 'recall_yesterday' };
  }

  if (/^(?:show|open|list)\s+(?:my\s+)?(?:saved\s+)?memories$/.test(commandBody)) {
    return { kind: 'show_memories' };
  }

  const findNotesMatch = strippedNoTrail.match(
    /^(?:please\s+)?(?:find|search|show|open)\s+(?:my\s+)?(?:previous|saved)?\s*notes?(?:\s+(?:about|for|on)\s+(.+))?$/i,
  );
  if (findNotesMatch) {
    return { kind: 'find_notes', query: (findNotesMatch[1] ?? '').trim() };
  }

  // Visual queries — keep generic labels concise while preserving complete user-requested prompts
  if (/^what\s+(?:am\s+i|are\s+we)\s+looking\s+at\b/.test(commandBody)) {
    const isGeneric = /^what\s+(?:am\s+i|are\s+we)\s+looking\s+at(?:\s+right\s+now)?$/.test(commandBody);
    return {
      kind: 'vision_query',
      label: 'What am I looking at?',
      question: isGeneric
        ? 'What am I looking at right now? Identify clearly visible objects and note uncertainty.'
        : stripped.trim(),
    };
  }
  if (/^explain\s+(?:this\b|that\b|what\s+i\s+see\b|the\s+(?:diagram|chart|graph|image|photo|page|label|sign|board|whiteboard|circuit|equation|formula|text|table|scene|object)\b)/.test(commandBody)) {
    const isGeneric = /^explain\s+(?:this|that|what\s+i\s+see)$/.test(commandBody);
    return {
      kind: 'vision_query',
      label: 'Explain this',
      question: isGeneric
        ? 'Explain what is clearly visible here, its likely purpose, and call out anything uncertain.'
        : stripped.trim(),
    };
  }
  if (/^read\s+(?:this\b|that\b|it\b|the\s+(?:text|words|sign|label|page|board|whiteboard|paragraph|heading|price|receipt|card|slide|note|document)\b)/.test(commandBody)) {
    const isGeneric = /^read\s+(?:this|that|it|the\s+text|this\s+text|that\s+text)$/.test(commandBody);
    return {
      kind: 'vision_query',
      label: isGeneric ? 'Read this' : 'Read visible content',
      question: isGeneric
        ? 'Read only the clearly legible text visible verbatim. Mark blurry parts as uncertain.'
        : stripped.trim(),
    };
  }
  if (/^identify\s+(?:this\b|that\b|(?:the\s+)?(?:text|object|item|objects|items|product|label|sign|diagram|part|component)\b)/.test(commandBody)) {
    return {
      kind: 'vision_query',
      label: 'Identify visible content',
      question: stripped.trim(),
    };
  }

  return { kind: 'none' };
}

/**
 * Rough conservative cost estimates (USD) for daily client/server spending cap tracking.
 */
export function estimateRequestCostUsd(kind: 'chat' | 'vision' | 'stt' | 'tts'): number {
  switch (kind) {
    case 'chat':
      return 0.0005;
    case 'vision':
      return 0.0012;
    case 'stt':
      return 0.0008;
    case 'tts':
      return 0.0006;
  }
}

export function checkDailyBudget(params: {
  requestCount: number;
  estimatedUsd: number;
  dailyRequestLimit: number;
  dailySpendLimitUsd: number;
  nextCostUsd: number;
}): { allowed: boolean; reason?: string } {
  if (params.requestCount >= params.dailyRequestLimit) {
    return {
      allowed: false,
      reason: `Daily request limit reached (${params.dailyRequestLimit} requests). Increase it in Settings or wait until tomorrow.`,
    };
  }
  if (params.dailySpendLimitUsd > 0 && params.estimatedUsd + params.nextCostUsd > params.dailySpendLimitUsd) {
    return {
      allowed: false,
      reason: `Daily spending limit reached ($${params.dailySpendLimitUsd.toFixed(2)}). Increase it in Settings or wait until tomorrow.`,
    };
  }
  return { allowed: true };
}

/**
 * Sanitizes tag lists so every cloud write matches firestore.rules strictly (<= 8 short strings).
 */
export function sanitizeTags(raw: string[] | string): string[] {
  const list = Array.isArray(raw) ? raw : raw.split(',');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const clean = String(item).trim().toLowerCase().slice(0, CLOUD_LIMITS.MAX_TAG_LEN);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
    if (out.length >= CLOUD_LIMITS.MAX_TAGS) break;
  }
  return out;
}

export function sanitizeMemoryText(text: string): string {
  return text.trim().slice(0, CLOUD_LIMITS.MAX_MEMORY_LEN);
}

export function sanitizeNoteFields(title: string, content: string): { title: string; content: string } {
  return {
    title: title.trim().slice(0, CLOUD_LIMITS.MAX_NOTE_TITLE) || 'Untitled Note',
    content: content.trim().slice(0, CLOUD_LIMITS.MAX_NOTE_CONTENT),
  };
}

export function formatCloudMemoryCategoryLabel(category: MemoryCategory): string {
  switch (category) {
    case 'visual_observation':
      return 'Visual observation';
    case 'college_note':
      return 'College note';
    case 'shopping_note':
      return 'Shopping note';
    case 'preference':
      return 'Preference';
    case 'project':
      return 'Project';
    case 'personal':
      return 'Personal';
    case 'context':
    default:
      return 'Context';
  }
}

export function filterItemsByQuery<T extends { createdAt?: string; tags?: string[] }>(
  items: T[],
  query: string,
  getText: (item: T) => string,
): T[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return items;
  return items.filter((item) => {
    const haystack = `${getText(item)} ${(item.tags ?? []).join(' ')}`.toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

/**
 * Returns items whose createdAt timestamp falls on yesterday's local calendar day.
 */
export function filterYesterdayItems<T extends { createdAt: string; updatedAt?: string }>(
  items: T[],
  now: Date = new Date(),
): T[] {
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  const targetDay = y.toISOString().slice(0, 10);
  return items.filter(
    (item) =>
      item.createdAt.slice(0, 10) === targetDay ||
      (item.updatedAt && item.updatedAt.slice(0, 10) === targetDay),
  );
}
