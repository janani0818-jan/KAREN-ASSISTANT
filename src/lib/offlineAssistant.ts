import { sortTasks } from './karenLogic.ts';
import { filterItemsByQuery } from './standaloneLogic.ts';
import type { MemoryItem, NoteItem, ReminderItem, TaskItem } from '../types.ts';

export interface OfflineAssistantData {
  memories: MemoryItem[];
  notes: NoteItem[];
  tasks: TaskItem[];
  reminders: ReminderItem[];
  privacyLocked?: boolean;
  now?: Date;
}

function extractSearchQuery(prompt: string): string {
  const match = prompt.match(/\b(?:about|for|on|regarding)\s+(.+?)[?.!]*$/i);
  if (match?.[1]) return match[1].trim();
  return prompt
    .replace(/\b(?:find|search|show|tell me|what do i know|what do you remember|my|saved|previous|notes?|memories|memory)\b/gi, '')
    .replace(/[?.!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function replyWithAgenda(data: OfflineAssistantData): string {
  const tasks = sortTasks(data.tasks).filter((task) => !task.completed).slice(0, 5);
  const reminders = data.reminders
    .filter((reminder) => !reminder.dismissed)
    .sort((a, b) => Date.parse(a.remindAt) - Date.parse(b.remindAt))
    .slice(0, 5);
  const lines = ['Your cached agenda:'];
  if (tasks.length) {
    lines.push(...tasks.map((task) => `Task: ${task.title}${task.dueDate ? ` (due ${task.dueDate})` : ''} · ${task.priority} priority`));
  } else {
    lines.push('No open tasks are available in the offline cache.');
  }
  if (reminders.length) {
    lines.push(...reminders.map((reminder) => {
      const time = new Date(reminder.remindAt);
      return `Reminder: ${reminder.title} (${Number.isNaN(time.getTime()) ? reminder.remindAt : time.toLocaleString()})`;
    }));
  } else {
    lines.push('No active reminders are available in the offline cache.');
  }
  return lines.join('\n');
}

function replyWithLocalSearch(prompt: string, data: OfflineAssistantData, kind: 'notes' | 'memories'): string {
  const query = extractSearchQuery(prompt);
  const matches = kind === 'notes'
    ? filterItemsByQuery(data.notes, query, (note) => `${note.title} ${note.content} ${note.category}`).slice(0, 5)
    : filterItemsByQuery(data.memories, query, (memory) => `${memory.content} ${memory.category} ${(memory.tags ?? []).join(' ')}`).slice(0, 5);

  if (!matches.length) {
    return `I couldn't find a matching ${kind === 'notes' ? 'note' : 'approved memory'} in the cached data on this device.`;
  }
  if (kind === 'notes') {
    return `Matching cached notes:\n${(matches as NoteItem[]).map((note) => `• ${note.title}: ${note.content.slice(0, 240)}`).join('\n')}`;
  }
  return `Matching approved memories:\n${(matches as MemoryItem[]).map((memory) => `• ${memory.content.slice(0, 260)}`).join('\n')}`;
}

export function generateOfflineAssistantReply(prompt: string, data: OfflineAssistantData): string {
  const cleanPrompt = prompt.trim();
  const lower = cleanPrompt.toLowerCase();
  const header = 'Offline mode · Answered only from this device. Live web, cloud AI, and sync are unavailable; this chat is not synced.';

  let answer: string;
  if (data.privacyLocked) {
    answer = 'Privacy Shutdown is active. KAREN will not read cached personal data until it is turned off.';
  } else if (/\b(task|tasks|agenda|todo|to-do|reminder|reminders)\b/.test(lower)) {
    answer = replyWithAgenda(data);
  } else if (/\b(note|notes)\b/.test(lower)) {
    answer = replyWithLocalSearch(cleanPrompt, data, 'notes');
  } else if (/\b(memory|memories|remember|recall)\b/.test(lower)) {
    answer = replyWithLocalSearch(cleanPrompt, data, 'memories');
  } else if (/\b(time|date|today)\b/.test(lower)) {
    answer = `This device's local time is ${(data.now ?? new Date()).toLocaleString()}.`;
  } else if (/^(hi|hello|hey|good morning|good afternoon|good evening)\b/i.test(cleanPrompt)) {
    answer = 'Hello. I’m available offline for cached tasks, reminders, notes, approved memories, and this device’s date and time.';
  } else {
    answer = 'Offline I can search cached notes and approved memories, show cached tasks and reminders, or tell you this device’s date and time. I can’t provide general AI answers or live web results until a connection returns.';
  }

  return `${header}\n\n${answer}`;
}

export function isNetworkUnavailableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /\b(failed to fetch|fetch failed|network(?: request)? failed|networkerror|connection refused|load failed|offline)\b/i.test(message);
}
