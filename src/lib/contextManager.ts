import type { ChatMessage } from '../types.ts';

export type ContextLanguageCode = 'en-US' | 'ta-IN' | 'ja-JP';

export interface VisualContextSnapshot {
  summary: string;
  observation: string;
  ocrText?: string;
  capturedAt: string;
  sourceMode: 'ip_webcam' | 'browser_webcam' | 'uploaded_image';
}

export interface ConversationContextEnvelope {
  conversationId: string;
  activeTopicHint: string | null;
  preferredLanguage: ContextLanguageCode | null;
  languageSwitched: boolean;
  isFollowUp: boolean;
  resolvedReferenceType: 'none' | 'prior_topic' | 'visual_object' | 'language_switch';
  attachedVisualContext: VisualContextSnapshot | null;
  visualContextExpired: boolean;
  messages: ChatMessage[];
  contextCompacted: boolean;
  droppedMessageCount: number;
  resetApplied: boolean;
}

export const DEFAULT_VISUAL_CONTEXT_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_CONTEXT_EXPIRATION_MS = 2 * 60 * 60 * 1000; // 2 hours
export const DEFAULT_MAX_CONTEXT_MESSAGES = 10;
export const DEFAULT_MAX_CONTEXT_CHARS = 7000;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when', 'where',
  'have', 'your', 'about', 'can', 'you', 'please', 'karen', 'are', 'was', 'were',
  'into', 'how', 'does', 'did', 'will', 'would', 'should', 'could', 'now', 'explain',
  'tell', 'more', 'give', 'just', 'then', 'that', 'it', 'they', 'them', 'there',
]);

function extractTopicKeywords(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/**
 * Detects an explicit language switch or continuation instruction in user text.
 */
export function detectLanguageDirective(text: string): ContextLanguageCode | null {
  const lower = (text || '').toLowerCase();
  if (
    /\b(?:in|to|into|using)\s+tamil\b/.test(lower) ||
    /தமிழில்/.test(text) ||
    /\btamil\s+language\b/.test(lower)
  ) {
    return 'ta-IN';
  }
  if (
    /\b(?:in|to|into|using)\s+japanese\b/.test(lower) ||
    /日本語で/.test(text) ||
    /\bjapanese\s+language\b/.test(lower)
  ) {
    return 'ja-JP';
  }
  if (
    /\b(?:in|to|into|using)\s+english\b/.test(lower) ||
    /\bswitch\s+back\s+to\s+english\b/.test(lower)
  ) {
    return 'en-US';
  }
  return null;
}

/**
 * Infers active reply language from recent Unicode script or explicit directives
 * within the same conversation boundary.
 */
export function inferActiveLanguage(
  userText: string,
  history: ChatMessage[],
): { language: ContextLanguageCode | null; switched: boolean } {
  const explicit = detectLanguageDirective(userText);
  if (explicit) {
    return { language: explicit, switched: true };
  }

  // Check if current turn uses Tamil or Japanese script directly
  if (/[\u0B80-\u0BFF]/.test(userText)) return { language: 'ta-IN', switched: false };
  if (/[\u3040-\u30FF\u4E00-\u9FAF]/.test(userText)) return { language: 'ja-JP', switched: false };

  // Walk backward through recent turns in this conversation only
  for (let i = history.length - 1; i >= Math.max(0, history.length - 6); i--) {
    const msg = history[i];
    if (msg.role === 'user') {
      const priorDir = detectLanguageDirective(msg.content);
      if (priorDir) return { language: priorDir, switched: false };
    }
    if (/[\u0B80-\u0BFF]/.test(msg.content)) return { language: 'ta-IN', switched: false };
    if (/[\u3040-\u30FF\u4E00-\u9FAF]/.test(msg.content)) return { language: 'ja-JP', switched: false };
  }

  return { language: null, switched: false };
}

/**
 * Detects whether the user's message is a contextual follow-up referring to
 * a prior answer or a recently analyzed visual object.
 */
export function classifyFollowUpReference(
  userText: string,
): 'none' | 'prior_topic' | 'visual_object' | 'language_switch' {
  const clean = (userText || '').trim().toLowerCase();
  if (!clean) return 'none';

  const hasLangSwitch = detectLanguageDirective(userText) !== null;
  if (
    hasLangSwitch &&
    /^(?:now\s+)?(?:please\s+)?(?:explain|continue|repeat|say|translate|answer|tell\s+me)\s+(?:this|that|it)?\s*(?:in|to|into)\s+(?:tamil|japanese|english)\b/.test(
      clean,
    )
  ) {
    return 'language_switch';
  }

  // Visual object follow-ups ("How does it work?", "What is it used for?", "Where is it made?")
  if (
    /^(?:how\s+does\s+(?:it|this|that)\s+work|what\s+is\s+(?:it|this|that)\s+(?:used\s+for|made\s+of|called)|is\s+(?:it|this|that)\s+(?:safe|expensive|recyclable|broken)|how\s+much\s+(?:does|is)\s+(?:it|this|that)|tell\s+me\s+more\s+about\s+(?:it|this|that|this\s+object)|where\s+(?:is|can\s+i\s+buy)\s+(?:it|this|that))\b/.test(
      clean,
    )
  ) {
    return 'visual_object';
  }

  // General conversational follow-ups ("Explain the second stage.", "Go deeper.", "Why?", "Elaborate.")
  if (
    /^(?:why|how\s+so|elaborate|go\s+deeper|continue|tell\s+me\s+more|give\s+an\s+example|summarize\s+(?:that|it)|what\s+about\s+(?:the\s+)?(?:first|second|third|fourth|next|last|previous)|explain\s+the\s+(?:first|second|third|fourth|next|last|previous|other)\b|and\s+(?:then|what\s+about|why)|in\s+simpler\s+terms|in\s+detail|step\s+by\s+step)\b/.test(
      clean,
    ) ||
    /\b(?:the\s+(?:first|second|third|fourth|next|last)\s+(?:stage|step|part|point|item|option|one|phase)|previous\s+(?:answer|topic|point|example))\b/.test(
      clean,
    )
  ) {
    return 'prior_topic';
  }

  if (hasLangSwitch) {
    return 'language_switch';
  }

  return 'none';
}

/**
 * Checks whether a cached visual context snapshot is still fresh (not stale/expired).
 */
export function isVisualContextValid(
  snapshot: VisualContextSnapshot | null | undefined,
  nowMs: number = Date.now(),
  ttlMs: number = DEFAULT_VISUAL_CONTEXT_TTL_MS,
): boolean {
  if (!snapshot || !snapshot.capturedAt) return false;
  const capturedMs = Date.parse(snapshot.capturedAt);
  if (Number.isNaN(capturedMs)) return false;
  return nowMs - capturedMs >= 0 && nowMs - capturedMs <= ttlMs;
}

/**
 * Builds a bounded, conversation-isolated, relevance-prioritized context envelope
 * for the Cloud AI Orchestrator. Never leaks messages across conversations or
 * attaches expired visual references.
 */
export function buildContextEnvelope(params: {
  conversationId: string;
  history: ChatMessage[];
  userText: string;
  visualContext?: VisualContextSnapshot | null;
  privacyLocked?: boolean;
  contextResetAt?: string | null;
  nowMs?: number;
  maxMessages?: number;
  maxChars?: number;
  visualTtlMs?: number;
  contextExpirationMs?: number;
}): ConversationContextEnvelope {
  const nowMs = params.nowMs ?? Date.now();
  const maxMessages = params.maxMessages ?? DEFAULT_MAX_CONTEXT_MESSAGES;
  const maxChars = params.maxChars ?? DEFAULT_MAX_CONTEXT_CHARS;
  const visualTtlMs = params.visualTtlMs ?? DEFAULT_VISUAL_CONTEXT_TTL_MS;
  const expirationMs = params.contextExpirationMs ?? DEFAULT_CONTEXT_EXPIRATION_MS;
  const resetMs = params.contextResetAt ? Date.parse(params.contextResetAt) : Number.NaN;

  // 1. Enforce strict conversation boundary & context reset / expiration cutoff
  const scoped = params.history.filter((msg) => {
    if (msg.conversationId !== params.conversationId) return false;
    if (!msg.content || !msg.content.trim()) return false;
    if (msg.error && !msg.content.trim()) return false;
    const msgMs = Date.parse(msg.createdAt);
    if (!Number.isNaN(resetMs) && !Number.isNaN(msgMs) && msgMs < resetMs) {
      return false;
    }
    if (!Number.isNaN(msgMs) && nowMs - msgMs > expirationMs) {
      return false;
    }
    return true;
  });

  const resetApplied = Boolean(params.contextResetAt && !Number.isNaN(resetMs));

  // 2. Detect language directive and follow-up reference type strictly within scoped history
  const langState = inferActiveLanguage(params.userText, scoped);
  const referenceType = classifyFollowUpReference(params.userText);
  const isFollowUp = referenceType !== 'none';

  // 3. Prior topic hint (taken from most recent user prompt with meaningful keywords)
  let activeTopicHint: string | null = null;
  if (isFollowUp && scoped.length > 0) {
    for (let i = scoped.length - 1; i >= 0; i--) {
      if (scoped[i].role === 'user') {
        const kw = extractTopicKeywords(scoped[i].content);
        if (kw.length > 0) {
          activeTopicHint = scoped[i].content.trim().slice(0, 140);
          break;
        }
      }
    }
  }

  // 4. Visual context validity (Privacy Shutdown ALWAYS suppresses visual context!)
  let attachedVisualContext: VisualContextSnapshot | null = null;
  let visualContextExpired = false;
  if (!params.privacyLocked && params.visualContext) {
    const valid = isVisualContextValid(params.visualContext, nowMs, visualTtlMs);
    const shouldAttach =
      valid &&
      (referenceType === 'visual_object' ||
        referenceType === 'language_switch' ||
        /\b(?:this\s+(?:object|item|image|photo|label|sign|diagram|page)|in\s+this\s+frame|what\s+i\s+see|looking\s+at)\b/i.test(
          params.userText,
        ));
    if (shouldAttach) {
      attachedVisualContext = params.visualContext;
    } else if (!valid) {
      visualContextExpired = true;
    }
  }

  // 5. Relevance-prioritized compaction (always keep last 4 turns; score older turns by keyword overlap)
  const alwaysKeepTail = Math.min(4, scoped.length);
  const tail = scoped.slice(scoped.length - alwaysKeepTail);
  const earlier = scoped.slice(0, scoped.length - alwaysKeepTail);

  let selected = [...tail];
  let charCount = tail.reduce((acc, m) => acc + m.content.length, 0);

  if (earlier.length > 0 && selected.length < maxMessages && charCount < maxChars) {
    const queryKeywords = new Set(extractTopicKeywords(params.userText));
    const scoredEarlier = earlier.map((msg, idx) => {
      let score = idx / Math.max(1, earlier.length); // mild recency bias
      if (queryKeywords.size > 0) {
        for (const tok of extractTopicKeywords(msg.content)) {
          if (queryKeywords.has(tok)) score += 2;
        }
      }
      if (isFollowUp && idx >= earlier.length - 2) {
        score += 1.5;
      }
      return { msg, idx, score };
    });

    scoredEarlier.sort((a, b) => b.score - a.score);
    const pickedIndices = new Set<number>();

    for (const candidate of scoredEarlier) {
      if (selected.length + pickedIndices.size >= maxMessages) break;
      const len = candidate.msg.content.length;
      if (charCount + len > maxChars) continue;
      pickedIndices.add(candidate.idx);
      charCount += len;
    }

    const orderedEarlier = earlier.filter((_, idx) => pickedIndices.has(idx));
    selected = [...orderedEarlier, ...tail];
  }

  if (selected.length > maxMessages) {
    selected = selected.slice(-Math.max(1, maxMessages));
    charCount = selected.reduce((acc, message) => acc + message.content.length, 0);
  }

  // Guarantee total char cap never overflows even on oversized tail turns
  while (selected.length > 2 && charCount > maxChars) {
    const removed = selected.shift();
    if (removed) charCount -= removed.content.length;
  }

  const droppedMessageCount = Math.max(0, scoped.length - selected.length);

  return {
    conversationId: params.conversationId,
    activeTopicHint,
    preferredLanguage: langState.language,
    languageSwitched: langState.switched,
    isFollowUp,
    resolvedReferenceType: referenceType,
    attachedVisualContext,
    visualContextExpired,
    messages: selected,
    contextCompacted: droppedMessageCount > 0,
    droppedMessageCount,
    resetApplied,
  };
}

/**
 * Formats concise system-instruction guidance from a ContextEnvelope without
 * duplicating full conversation turns.
 */
export function formatContextGuidance(envelope: ConversationContextEnvelope): string {
  const lines: string[] = [];

  if (envelope.contextCompacted) {
    lines.push(
      `Context pressure: ${envelope.droppedMessageCount} older conversation message(s) were left out to fit the active context. Use conversation or archival memory search when the user asks about details not present below.`,
    );
  }

  if (envelope.preferredLanguage === 'ta-IN') {
    lines.push(
      envelope.languageSwitched
        ? 'Language directive: Respond clearly in natural Tamil (தமிழ்) script from this turn onward until the user switches languages.'
        : 'Language continuity: Continue responding in natural Tamil (தமிழ்).',
    );
  } else if (envelope.preferredLanguage === 'ja-JP') {
    lines.push(
      envelope.languageSwitched
        ? 'Language directive: Respond clearly in natural Japanese (日本語) from this turn onward until the user switches languages.'
        : 'Language continuity: Continue responding in natural Japanese (日本語).',
    );
  } else if (envelope.preferredLanguage === 'en-US' && envelope.languageSwitched) {
    lines.push('Language directive: Switch back to natural English for this response.');
  }

  if (envelope.isFollowUp && envelope.activeTopicHint) {
    lines.push(`Follow-up context: The user is continuing the prior topic ("${envelope.activeTopicHint}"). Resolve references cleanly from this conversation.`);
  }

  if (envelope.attachedVisualContext) {
    const vc = envelope.attachedVisualContext;
    lines.push(
      `Recent explicitly-captured visual context (${vc.sourceMode}, ${vc.capturedAt}): Scene="${vc.summary}". Observation="${vc.observation}"${vc.ocrText ? ` VisibleText="${vc.ocrText}"` : ''}.`,
    );
  } else if (envelope.visualContextExpired) {
    lines.push('Visual context note: Previous camera frame expired; do not guess about what the user is currently holding unless a fresh frame is provided.');
  }

  return lines.join('\n');
}
