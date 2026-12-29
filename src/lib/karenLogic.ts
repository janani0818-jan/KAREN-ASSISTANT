import type { MemoryItem, Priority, ReminderItem, TaskItem } from '../types';

export interface SensitiveCheckResult {
  flagged: boolean;
  reason?: string;
}

const SENSITIVE_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
  {
    regex: /\b(sk-[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}|xox[baprs]-[0-9A-Za-z-]{10,})\b/,
    reason: 'Looks like an API key or access token.',
  },
  {
    regex: /\b(password|passwd|pwd|passcode|api[_\s-]?key|secret[_\s-]?key|access[_\s-]?token|private[_\s-]?key)\s*[:=]\s*\S+/i,
    reason: 'Contains a credential assignment (password, API key, or secret).',
  },
  {
    regex: /-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/i,
    reason: 'Contains a private cryptographic key.',
  },
  {
    regex: /\b(?:\d[ -]*?){13,16}\b/,
    reason: 'Looks like a payment card number.',
  },
  {
    regex: /\b\d{3}-\d{2}-\d{4}\b/,
    reason: 'Looks like a government ID number.',
  },
];

/**
 * Blocks passwords, API keys, private keys, and payment numbers from being saved
 * into KAREN's persistent memory store.
 */
export function detectSensitiveContent(text: string): SensitiveCheckResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { flagged: false };
  }
  for (const rule of SENSITIVE_PATTERNS) {
    if (rule.regex.test(trimmed)) {
      return { flagged: true, reason: rule.reason };
    }
  }
  return { flagged: false };
}

export interface WakeWordMatch {
  matched: boolean;
  command: string;
}

/**
 * Checks a live speech transcript for the configured wake phrase (default "hey karen")
 * and returns any trailing spoken command with leading punctuation stripped.
 */
export function matchWakeWord(transcript: string, wakePhrase = 'hey karen'): WakeWordMatch {
  const trimmed = (transcript ?? '').trim();
  if (!trimmed) return { matched: false, command: '' };

  const normalizedPhrase = wakePhrase.toLowerCase().trim() || 'hey karen';
  const variants = new Set<string>([normalizedPhrase]);

  if (normalizedPhrase === 'hey karen') {
    variants.add('hello there karen');
    variants.add('hey there karen');
    variants.add('hi there karen');
    variants.add('hello karen');
    variants.add('hi karen');
    variants.add('okay karen');
    variants.add('ok karen');
    variants.add('hey carin');
    variants.add('hey karin');
    variants.add('karen');
  }

  // Sort longest first so "hello karen" matches before bare "karen"
  const ordered = Array.from(variants).sort((a, b) => b.length - a.length);

  for (const phrase of ordered) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s,]+');
    // Match only at start of utterance (or after sentence punctuation) to ignore incidental mentions
    const anchored = new RegExp(`^(?:[.!?]\\s*)?${escaped}(?:[\\s,.:;!?-]+|$)`, 'i');
    const match = trimmed.match(anchored);
    if (match) {
      let command = trimmed.slice(match[0].length).replace(/^[\s,.:;!?-]+/, '').trim();
      // Strip a duplicate immediately repeated wake prefix so one utterance triggers once
      const dupMatch = command.match(anchored);
      if (dupMatch) {
        command = command.slice(dupMatch[0].length).replace(/^[\s,.:;!?-]+/, '').trim();
      }
      return { matched: true, command };
    }
  }

  return { matched: false, command: '' };
}

/**
 * Validates that approved website URLs strictly use http or https protocols.
 */
export function validateApprovedUrl(rawUrl: string): { valid: boolean; normalized?: string; error?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'URL is required.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { valid: false, error: 'Only http:// and https:// URLs are permitted.' };
    }
    return { valid: true, normalized: parsed.toString() };
  } catch {
    return { valid: false, error: 'Enter a valid full URL including https://.' };
  }
}

const PRIORITY_WEIGHT: Record<Priority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

/**
 * Sorts tasks with incomplete first, then highest priority, then earliest due date.
 */
export function sortTasks(tasks: TaskItem[]): TaskItem[] {
  return [...tasks].sort((a, b) => {
    if (a.completed !== b.completed) {
      return a.completed ? 1 : -1;
    }
    const priorityDiff = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
    if (priorityDiff !== 0) {
      return priorityDiff;
    }
    if (a.dueDate && b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }
    if (a.dueDate) return -1;
    if (b.dueDate) return 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

/**
 * Returns true if an active (undismissed) reminder is scheduled at or before `now`.
 */
export function isReminderDue(reminder: ReminderItem, now: Date = new Date()): boolean {
  if (reminder.dismissed) return false;
  const dueMs = Date.parse(reminder.remindAt);
  if (Number.isNaN(dueMs)) return false;
  return dueMs <= now.getTime();
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when', 'where',
  'have', 'your', 'about', 'can', 'you', 'please', 'karen', 'are', 'was', 'were',
  'into', 'how', 'does', 'did', 'will', 'would', 'should', 'could',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

/**
 * Retrieves the most relevant enabled memories for a prompt, prioritizing keyword overlap
 * while keeping user preferences readily available within the maxCount budget.
 */
export function selectRelevantMemories(
  memories: MemoryItem[],
  query: string,
  maxCount = 6,
): MemoryItem[] {
  const enabled = memories.filter((m) => m.includeInContext);
  if (enabled.length === 0) return [];

  const queryTokens = new Set(tokenize(query));

  const scored = enabled.map((memory) => {
    let score = memory.category === 'preference' ? 2 : 0;
    const memTokens = tokenize(memory.content);
    for (const token of memTokens) {
      if (queryTokens.has(token)) {
        score += 3;
      }
    }
    return { memory, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.memory.updatedAt.localeCompare(a.memory.updatedAt);
  });

  return scored.slice(0, maxCount).map((entry) => entry.memory);
}

/**
 * Trims conversation history to the latest `maxMessages` turns while always keeping
 * at least the newest message intact.
 */
export function buildConversationContext<T extends { role: 'user' | 'assistant'; content: string }>(
  messages: T[],
  maxMessages = 14,
): T[] {
  if (maxMessages <= 0) return messages.slice(-1);
  if (messages.length <= maxMessages) return [...messages];
  return messages.slice(messages.length - maxMessages);
}

export interface VoiceLike {
  name: string;
  lang: string;
  default?: boolean;
}

const FEMALE_VOICE_HINTS = [
  'aria', 'jenny', 'zira', 'samantha', 'victoria', 'karen', 'moira', 'tessa',
  'libby', 'sonia', 'hazel', 'susan', 'emma', 'amy', 'ava', 'serena', 'allison',
  'google uk english female', 'google us english', 'natural', 'neural', 'female',
];

/**
 * Scores and sorts browser SpeechSynthesis voices so natural English female voices appear first.
 */
export function rankPreferredVoices<T extends VoiceLike>(voices: T[]): T[] {
  const scoreVoice = (voice: T): number => {
    const name = voice.name.toLowerCase();
    const lang = voice.lang.toLowerCase();
    let score = 0;

    if (lang.startsWith('en-gb') || lang.startsWith('en-us') || lang.startsWith('en-in')) {
      score += 35;
    } else if (lang.startsWith('en')) {
      score += 24;
    } else {
      score -= 10;
    }

    if (name.includes('google uk english female')) score += 45;
    if (name.includes('aria') || name.includes('jenny') || name.includes('sonia')) score += 40;
    if (name.includes('natural') || name.includes('online') || name.includes('neural')) score += 25;
    if (name.includes('samantha') || name.includes('zira') || name.includes('karen')) score += 30;
    if (name.includes('female')) score += 25;

    for (const hint of FEMALE_VOICE_HINTS) {
      if (name.includes(hint)) {
        score += 5;
      }
    }

    if (name.includes('male') && !name.includes('female')) score -= 25;
    if (voice.default) score += 2;
    return score;
  };

  return [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a));
}

export function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

/**
 * Cleans markdown syntax so spoken TTS output sounds natural and free of symbols.
 */
export function stripMarkdownForSpeech(rawText: string): string {
  return rawText
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_>~]+/g, '')
    .replace(/^\s*[-+•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts the next complete speakable sentence from a streaming text buffer so
 * KAREN can start speaking before the full reply finishes generating.
 */
export function extractSpeakableSentence(
  buffer: string,
  flushAll = false,
): { sentence: string; remainder: string } {
  if (flushAll) {
    return { sentence: stripMarkdownForSpeech(buffer), remainder: '' };
  }
  const match = buffer.match(/([\s\S]+?[.!?])(\s+|$)/);
  if (!match) {
    return { sentence: '', remainder: buffer };
  }
  const candidate = match[1];
  // Wait for a complete phrase when the sentence is very short (e.g. "Dr." or "1.")
  if (candidate.trim().length < 18 && !match[2]) {
    return { sentence: '', remainder: buffer };
  }
  const consumedLen = match[0].length;
  return {
    sentence: stripMarkdownForSpeech(candidate),
    remainder: buffer.slice(consumedLen),
  };
}

/**
 * Decodes base64-encoded 16-bit signed little-endian PCM into normalized Float32 audio samples.
 */
export function decodePcm16Base64ToFloat32(base64: string): Float32Array {
  let binary: string;
  if (typeof atob === 'function') {
    binary = atob(base64);
  } else {
    binary = Buffer.from(base64, 'base64').toString('binary');
  }
  const byteLen = binary.length;
  const sampleCount = Math.floor(byteLen / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const lo = binary.charCodeAt(i * 2);
    const hi = binary.charCodeAt(i * 2 + 1);
    let val = (hi << 8) | lo;
    if (val >= 0x8000) val -= 0x10000;
    out[i] = val / 32768;
  }
  return out;
}
