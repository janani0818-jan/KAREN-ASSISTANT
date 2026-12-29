/**
 * Shared wake-phrase, negation-safety, and prompt-preservation helpers
 * used across Phase 3.1, Phase 3.2A, and Milestone 3.2C parsers.
 */

export const LEADING_WAKE_PREFIX_REGEX =
  /^(?:(?:hello|hey|ok|okay|hi)(?:[\s,]+there)?[\s,]+)?karen(?:[\s,.:!?-]+|$)/i;

export const WAKE_ONLY_REGEX =
  /^(?:(?:hello|hey|ok|okay|hi)(?:[\s,]+there)?[\s,]+)?karen[\s,.:!?-]*$/i;

/**
 * Strips an optional leading wake phrase ("Hello KAREN", "Hey KAREN", "Hi KAREN",
 * "Okay KAREN", "KAREN") once, without altering incidental mentions inside sentences.
 */
export function stripLeadingWakePhrase(rawTranscript: string): {
  stripped: string;
  hadWakePrefix: boolean;
} {
  const original = (rawTranscript ?? '').trim();
  if (!original) return { stripped: '', hadWakePrefix: false };
  const match = original.match(LEADING_WAKE_PREFIX_REGEX);
  if (!match) {
    return { stripped: original, hadWakePrefix: false };
  }
  const remainder = original.slice(match[0].length).trim();
  return { stripped: remainder, hadWakePrefix: true };
}

/**
 * Detects negation, correction, quotation, or meta-question contexts where
 * command keywords should NOT execute actions.
 */
export function isNonCommandContext(rawText: string): boolean {
  const text = (rawText ?? '').trim();
  if (!text) return true;
  const lower = text.toLowerCase().replace(/\s+/g, ' ').trim();

  // Quoted references to a command phrase (e.g., `When I say "stop vision"`)
  if (
    /["'“”‘’][^"'“”‘’]*\b(?:stop\s+vision|pause\s+vision|resume\s+vision|start\s+vision|stop\s+speaking|stop\s+talking|repeat\s+that|switch\s+to|camera\s+hud|full[\s-]?screen|disable\s+(?:the\s+)?camera|remember\s+this)\b[^"'“”‘’]*["'“”‘’]/i.test(
      text,
    )
  ) {
    return true;
  }

  // Meta-questions about what a command means or how it works
  if (
    /\bwhat\s+(?:does|would)\s+.+\bmean\b/.test(lower) ||
    /^(?:what\s+(?:does|is|are|would|happens?\s+(?:if|when))|how\s+(?:does|do|can|would|to)|why\s+(?:does|do|did|would|is)|when\s+(?:should|does|do|i\s+say)|explain\s+(?:what|how|why)|define\b|meaning\s+of\b|did\s+i\s+say\b|i\s+(?:said|meant|was\s+talking\s+about|was\s+explaining|asked\s+about)\b)/.test(
      lower,
    )
  ) {
    return true;
  }

  // Direct negation / correction intent
  if (
    /^(?:please\s+)?(?:do\s+not|don['’]?t|never|no[,\s]+(?:do\s+not|don['’]?t)?)\b/.test(lower) ||
    /\b(?:did\s+not|didn['’]?t|do\s+not|don['’]?t|does\s+not|doesn['’]?t|cannot|can['’]?t|should\s+not|shouldn['’]?t|would\s+not|wouldn['’]?t|not\s+going\s+to|didn['’]?t\s+mean\s+to|did\s+not\s+mean\s+to|don['’]?t\s+want\s+to|do\s+not\s+want\s+to|never\s+(?:stop|pause|disable|halt|switch|turn\s+off)|instead\s+of|rather\s+than|without\s+(?:stopping|pausing|disabling|turning\s+off)|avoid\s+(?:stopping|pausing|disabling))\b/.test(
      lower,
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Strips polite conversational lead-in for matching control commands strictly
 * without modifying the original user text used for vision prompts or chat.
 */
export function stripPoliteCommandPrefix(normalizedLower: string): string {
  return normalizedLower
    .replace(/^(?:please|kindly|can\s+you(?:\s+please)?|could\s+you(?:\s+please)?|would\s+you(?:\s+please)?)\s+/i, '')
    .trim();
}

/**
 * Removes trailing sentence punctuation while preserving internal wording and Unicode text.
 */
export function trimTrailingPunctuation(text: string): string {
  return text.trim().replace(/[.?!,;:]+$/g, '').trim();
}

/**
 * Explicit visual reference markers for distinguishing camera/image queries from
 * general conversational questions when the Mobile HUD camera is open.
 */
const EXPLICIT_VISUAL_CONTEXT_REGEX =
  /\b(?:in\s+front\s+of\s+me|what\s+(?:am\s+i|are\s+we|i['’]?m)\s+looking\s+at|what\s+(?:do\s+)?you\s+see|what\s+i\s+see|in\s+this\s+(?:image|photo|picture|frame|view|scene|camera|screen|shot|video|feed)|on\s+(?:this|the|my)\s+(?:table|desk|board|whiteboard|page|book|notebook|label|sign|box|screen|shelf|tag|package|paper|wall|door|floor|receipt|bottle|card|slide)|visible\s+(?:here|in\s+the\s+image|in\s+this\s+frame|text|objects?|words?|items?|labels?|signs?)|looking\s+at|pointing\s+at|holding|camera\s+view|look\s+at\s+(?:this|that|it)|check\s+(?:this|that)\s+(?:out|object|label|text|price|sign|item|diagram|page)|this\s+(?:object|item|thing|text|sign|label|diagram|chart|graph|page|product|box|bottle|circuit|device|equation|formula|paragraph|sentence|word|price|error|cable|board|photo|picture|image|scene|room|document|note|paper|handwriting|ingredient|plant|animal|part|component)|that\s+(?:object|sign|label|text|diagram|chart|board|product|building|item))\b/i;

/**
 * Clearly general conversational questions that should ALWAYS route to chat
 * even when the Mobile HUD camera stream is open.
 */
const GENERAL_CHAT_QUESTION_REGEX =
  /^(?:what\s+can\s+you\s+do|who\s+are\s+you|tell\s+me\s+about\s+yourself|how\s+are\s+you|what['’]?s\s+your\s+name|what\s+is\s+your\s+name|thank\s+you|thanks|good\s+(?:morning|afternoon|evening|night)|hello|hi|hey)\b/i;

export function hasExplicitVisualContext(rawTranscript: string): boolean {
  const { stripped } = stripLeadingWakePhrase(rawTranscript);
  const text = stripped.trim();
  if (!text) return false;
  if (GENERAL_CHAT_QUESTION_REGEX.test(text)) return false;
  return EXPLICIT_VISUAL_CONTEXT_REGEX.test(text);
}
