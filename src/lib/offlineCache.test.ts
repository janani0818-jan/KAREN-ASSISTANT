import assert from 'node:assert/strict';
import test from 'node:test';
import { loadOfflineArchive, saveOfflineArchive } from './offlineCache.ts';
import type { Conversation, MemoryItem, NoteItem, ReminderItem, TaskItem } from '../types.ts';

function withLocalStorage(run: () => void): void {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let storedValue: string | null = null;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: () => storedValue,
        setItem: (_key: string, value: string) => {
          storedValue = value;
        },
      },
    },
  });
  try {
    run();
  } finally {
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
}

test('offline archive caches active safe organizer data but excludes disabled, expired, and sensitive items', () => {
  withLocalStorage(() => {
    const memory = (overrides: Partial<MemoryItem>): MemoryItem => ({
      id: 'm1',
      content: 'KAREN uses a local-first architecture.',
      category: 'project',
      includeInContext: true,
      source: 'manual',
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
      ...overrides,
    });
    const note: NoteItem = {
      id: 'n1',
      title: 'Safe note',
      content: 'Local cached data supports offline assistance.',
      category: 'engineering',
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
    };
    const task = (notes: string): TaskItem => ({
      id: notes ? 't-secret' : 't-safe',
      title: 'Review project',
      notes,
      priority: 'medium',
      dueDate: null,
      completed: false,
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
    });
    const reminder: ReminderItem = {
      id: 'r1',
      title: 'Review project',
      remindAt: '2026-12-30T15:00:00.000Z',
      priority: 'medium',
      dismissed: false,
      createdAt: '2026-12-30T10:00:00.000Z',
    };
    const conversation = (id: string): Conversation => ({
      id,
      title: id,
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
      messageCount: 0,
    });

    saveOfflineArchive({
      memories: [
        memory({}),
        memory({ id: 'm-disabled', includeInContext: false }),
        memory({ id: 'm-deleted', deletedAt: '2026-12-29T10:00:00.000Z' }),
        memory({ id: 'm-expired', expiresAt: '2000-01-01T00:00:00.000Z' }),
        memory({ id: 'm-secret', content: 'api_key: hidden-value' }),
      ],
      notes: [note, { ...note, id: 'n-secret', content: 'password: hidden-value' }],
      tasks: [task(''), task('password: hidden-value')],
      reminders: [reminder, { ...reminder, id: 'r-secret', title: 'api_key: hidden-value' }],
      conversations: [conversation('saved'), conversation('offline_temporary')],
    });

    const archive = loadOfflineArchive();
    assert.ok(archive);
    assert.deepEqual(archive.memories.map((item) => item.id), ['m1']);
    assert.deepEqual(archive.notes.map((item) => item.id), ['n1']);
    assert.deepEqual(archive.tasks.map((item) => item.id), ['t-safe']);
    assert.deepEqual(archive.reminders.map((item) => item.id), ['r1']);
    assert.deepEqual(archive.conversations.map((item) => item.id), ['saved']);
  });
});
