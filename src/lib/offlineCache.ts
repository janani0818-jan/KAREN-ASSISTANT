import type { Conversation, MemoryItem, NoteItem, ReminderItem, TaskItem } from '../types';
import { detectSensitiveContent } from './karenLogic';
import { isMemoryExpired } from './memoryManager';

const CACHE_KEY = 'karen_offline_archive_v1';

export interface OfflineArchiveSnapshot {
  savedAt: string;
  memories: MemoryItem[];
  notes: NoteItem[];
  tasks: TaskItem[];
  reminders: ReminderItem[];
  conversations: Pick<Conversation, 'id' | 'title' | 'createdAt' | 'updatedAt' | 'messageCount'>[];
}

/**
 * Caches active, in-context memories and non-sensitive organizer data in localStorage
 * for read-only offline assistance when disconnected from the backend.
 * Never stores API keys, pairing tokens, audio recordings, or raw camera frames.
 */
export function saveOfflineArchive(snapshot: {
  memories: MemoryItem[];
  notes: NoteItem[];
  conversations: Conversation[];
  tasks?: TaskItem[];
  reminders?: ReminderItem[];
}): void {
  try {
    const payload: OfflineArchiveSnapshot = {
      savedAt: new Date().toISOString(),
      memories: snapshot.memories
        .filter((memory) =>
          !memory.deletedAt &&
          memory.includeInContext &&
          !isMemoryExpired(memory) &&
          !detectSensitiveContent(memory.content).flagged)
        .slice(0, 100),
      notes: snapshot.notes
        .filter((note) => !detectSensitiveContent(`${note.title}\n${note.content}`).flagged)
        .slice(0, 100),
      tasks: (snapshot.tasks ?? [])
        .filter((task) => !detectSensitiveContent(`${task.title}\n${task.notes}`).flagged)
        .slice(0, 100),
      reminders: (snapshot.reminders ?? [])
        .filter((reminder) => !detectSensitiveContent(reminder.title).flagged)
        .slice(0, 100),
      conversations: snapshot.conversations.filter((c) => !c.id.startsWith('offline_')).slice(0, 50).map((c) => ({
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
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
      conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
    };
  } catch {
    return null;
  }
}
