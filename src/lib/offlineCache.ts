import type { Conversation, MemoryItem, NoteItem } from '../types';

const CACHE_KEY = 'karen_offline_archive_v1';

export interface OfflineArchiveSnapshot {
  savedAt: string;
  memories: MemoryItem[];
  notes: NoteItem[];
  conversations: Pick<Conversation, 'id' | 'title' | 'createdAt' | 'updatedAt' | 'messageCount'>[];
}

/**
 * Caches non-sensitive approved memories, saved notes, and conversation titles in localStorage
 * for read-only offline viewing when disconnected from the backend.
 * Never stores API keys, pairing tokens, audio recordings, or raw camera frames.
 */
export function saveOfflineArchive(snapshot: {
  memories: MemoryItem[];
  notes: NoteItem[];
  conversations: Conversation[];
}): void {
  try {
    const payload: OfflineArchiveSnapshot = {
      savedAt: new Date().toISOString(),
      memories: snapshot.memories.slice(0, 100),
      notes: snapshot.notes.slice(0, 100),
      conversations: snapshot.conversations.slice(0, 50).map((c) => ({
        id: c.id,
        title: c.title,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        messageCount: c.messageCount,
      })),
    };
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private-mode restrictions
  }
}

export function loadOfflineArchive(): OfflineArchiveSnapshot | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineArchiveSnapshot>;
    if (!parsed || typeof parsed.savedAt !== 'string') return null;
    return {
      savedAt: parsed.savedAt,
      memories: Array.isArray(parsed.memories) ? parsed.memories : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
    };
  } catch {
    return null;
  }
}
