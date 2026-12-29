import type {
  KarenSettings,
  MemoryItem,
  NoteItem,
  ProactiveSuggestion,
  ReminderItem,
  TaskItem,
} from '../types.ts';
import { isMemoryExpired } from './memoryManager.ts';

export interface ProactiveInput {
  settings: Pick<
    KarenSettings,
    | 'proactiveSuggestionsEnabled'
    | 'proactiveNotificationsEnabled'
    | 'proactiveRemindersEnabled'
    | 'proactiveProjectAssistEnabled'
    | 'proactiveMemoryRetrievalEnabled'
  >;
  privacyLocked: boolean;
  tasks: TaskItem[];
  reminders: ReminderItem[];
  memories: MemoryItem[];
  notes: NoteItem[];
  activeTopic?: string;
  nowMs?: number;
  timeZone?: string;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when', 'where',
  'have', 'your', 'about', 'can', 'you', 'plan', 'next', 'make', 'need',
]);

function extractTerms(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
}

export function formatReminderInTimeZone(iso: string, timeZone?: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(parsed));
  } catch {
    return new Date(parsed).toLocaleString();
  }
}

export function validateScheduledReminderIso(rawIso: string): {
  valid: boolean;
  iso?: string;
  reason?: string;
} {
  const trimmed = (rawIso ?? '').trim();
  const ms = Date.parse(trimmed);
  if (!trimmed || Number.isNaN(ms)) {
    return { valid: false, reason: 'Provide a valid ISO date/time for the reminder.' };
  }
  return { valid: true, iso: new Date(ms).toISOString() };
}

/**
 * Pure proactive assistance engine.
 * - Privacy Shutdown (`privacyLocked === true`) overrides ALL proactive activity and returns [].
 * - Respects all 5 granular user permission toggles independently.
 * - Never activates camera, microphone, or external actions without explicit user confirmation.
 */
export function generateProactiveSuggestions(input: ProactiveInput): ProactiveSuggestion[] {
  if (input.privacyLocked) return [];

  const { settings } = input;
  if (!settings.proactiveSuggestionsEnabled) return [];

  const nowMs = input.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const suggestions: ProactiveSuggestion[] = [];

  // 1. Scheduled reminders (due or within the next 6 hours)
  if (settings.proactiveRemindersEnabled) {
    const activeReminders = input.reminders
      .filter((r) => !r.dismissed)
      .sort((a, b) => Date.parse(a.remindAt) - Date.parse(b.remindAt));

    for (const rem of activeReminders) {
      const remMs = Date.parse(rem.remindAt);
      if (Number.isNaN(remMs)) continue;
      const diffMs = remMs - nowMs;
      if (diffMs <= 6 * 3600 * 1000) {
        const isOverdue = diffMs <= 0;
        suggestions.push({
          id: `pro_rem_${rem.id}`,
          kind: isOverdue && settings.proactiveNotificationsEnabled ? 'notification' : 'reminder',
          title: isOverdue ? `Reminder due: ${rem.title}` : `Upcoming: ${rem.title}`,
          body: `Scheduled for ${formatReminderInTimeZone(rem.remindAt, input.timeZone)}. Open Organiser to reschedule or mark done.`,
          priority: isOverdue ? 'high' : rem.priority,
          requiresConfirmation: false,
          createdAt: nowIso,
          relatedId: rem.id,
        });
        if (suggestions.length >= 2) break;
      }
    }
  }

  // 2. Project assistance (overdue or high-priority open tasks)
  if (settings.proactiveProjectAssistEnabled) {
    const openTasks = input.tasks.filter((t) => !t.completed);
    const todayStr = new Date(nowMs).toISOString().slice(0, 10);
    const urgent = openTasks.filter(
      (t) => t.priority === 'high' || (t.dueDate && t.dueDate <= todayStr),
    );
    const pick = urgent[0] ?? openTasks[0];
    if (pick) {
      const dueNote = pick.dueDate ? ` (due ${pick.dueDate})` : '';
      suggestions.push({
        id: `pro_task_${pick.id}`,
        kind: 'project_task',
        title: `Focus task: ${pick.title}`,
        body: `Priority ${pick.priority}${dueNote}. Ask KAREN to break this into next steps or review related notes.`,
        priority: pick.priority,
        requiresConfirmation: true,
        createdAt: nowIso,
        relatedId: pick.id,
      });
    }
  }

  // 3. Contextual memory retrieval (only when topic matches and memory is active/non-expired)
  if (settings.proactiveMemoryRetrievalEnabled && input.activeTopic) {
    const topicTerms = new Set(extractTerms(input.activeTopic));
    if (topicTerms.size > 0) {
      const matchingMem = input.memories.find((m) => {
        if (m.deletedAt || !m.includeInContext || isMemoryExpired(m, nowMs)) return false;
        const terms = extractTerms(m.content);
        return terms.some((t) => topicTerms.has(t));
      });
      if (matchingMem) {
        suggestions.push({
          id: `pro_mem_${matchingMem.id}`,
          kind: 'memory_context',
          title: `Related memory (${matchingMem.category.replace('_', ' ')})`,
          body: matchingMem.content.slice(0, 160),
          priority: 'low',
          requiresConfirmation: false,
          createdAt: nowIso,
          relatedId: matchingMem.id,
        });
      }
    }
  }

  // 4. Optional proactive notification summary for note follow-up (strictly gated)
  if (settings.proactiveNotificationsEnabled && suggestions.length < 3 && input.notes.length > 0) {
    const recentNote = input.notes[0];
    const noteAgeMs = nowMs - Date.parse(recentNote.updatedAt);
    if (!Number.isNaN(noteAgeMs) && noteAgeMs >= 0 && noteAgeMs <= 48 * 3600 * 1000) {
      suggestions.push({
        id: `pro_note_${recentNote.id}`,
        kind: 'notification',
        title: `Recent note: ${recentNote.title}`,
        body: `Updated in ${recentNote.category}. Tap to review or summarize with KAREN.`,
        priority: 'low',
        requiresConfirmation: false,
        createdAt: nowIso,
        relatedId: recentNote.id,
      });
    }
  }

  return suggestions.slice(0, 4);
}
