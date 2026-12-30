import type { ChatMessage } from '../types.ts';
import { detectSensitiveContent } from './karenLogic.ts';

const MAX_EXCERPT_CHARS = 320;
const MAX_NEW_EXCERPTS = 8;
const DEFAULT_MAX_DIGEST_CHARS = 2400;

function formatExcerpt(message: ChatMessage): string | null {
  const content = message.content.replace(/\s+/g, ' ').trim();
  if (!content || detectSensitiveContent(content).flagged) return null;
  const excerpt = content.length > MAX_EXCERPT_CHARS
    ? `${content.slice(0, MAX_EXCERPT_CHARS - 1).trimEnd()}…`
    : content;
  const role = message.role === 'user' ? 'User' : 'KAREN';
  return `${role} (${message.createdAt}): ${excerpt}`;
}

/**
 * Keeps a small, local extractive digest of older turns without sending them to another model.
 */
export function updateConversationDigest(
  previousDigest: string,
  omittedMessages: ChatMessage[],
  maxChars = DEFAULT_MAX_DIGEST_CHARS,
): string {
  const existingLines = previousDigest
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const seen = new Set(existingLines);
  const additions: string[] = [];

  for (const message of omittedMessages) {
    const excerpt = formatExcerpt(message);
    if (!excerpt || seen.has(excerpt)) continue;
    seen.add(excerpt);
    additions.push(excerpt);
  }

  const selectedAdditions =
    additions.length > MAX_NEW_EXCERPTS
      ? [additions[0], ...additions.slice(-(MAX_NEW_EXCERPTS - 1))]
      : additions;
  const lines = [...existingLines, ...selectedAdditions];
  const boundedLimit = Math.max(256, Math.floor(maxChars));
  while (lines.length > 1 && lines.join('\n').length > boundedLimit) {
    lines.shift();
  }
  const digest = lines.join('\n');
  return digest.length <= boundedLimit ? digest : digest.slice(-boundedLimit);
}
