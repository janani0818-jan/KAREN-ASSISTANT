import assert from 'node:assert/strict';
import test from 'node:test';
import { generateOfflineAssistantReply, isNetworkUnavailableError } from './offlineAssistant.ts';
import type { MemoryItem, NoteItem, ReminderItem, TaskItem } from '../types.ts';

const data = {
  memories: [{
    id: 'm1',
    content: 'The KAREN project uses a local-first TypeScript architecture.',
    category: 'project',
    includeInContext: true,
    source: 'manual',
    createdAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
  } as MemoryItem],
  notes: [{
    id: 'n1',
    title: 'Offline design',
    content: 'Use cached local data for tasks, notes, and approved memories.',
    category: 'engineering',
    createdAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
  } as NoteItem],
  tasks: [{
    id: 't1',
    title: 'Test offline chat',
    notes: '',
    priority: 'high',
    dueDate: null,
    completed: false,
    createdAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
  } as TaskItem],
  reminders: [{
    id: 'r1',
    title: 'Review cached data',
    remindAt: '2026-12-30T15:00:00.000Z',
    priority: 'medium',
    dismissed: false,
    createdAt: '2026-12-30T10:00:00.000Z',
  } as ReminderItem],
  now: new Date('2026-12-30T14:00:00.000Z'),
};

test('offline assistant answers local agenda queries from cache without cloud claims', () => {
  const answer = generateOfflineAssistantReply('Show my agenda', data);
  assert.match(answer, /Test offline chat/);
  assert.match(answer, /Review cached data/);
  assert.match(answer, /only from this device/);
});

test('offline assistant searches only cached notes and approved memories', () => {
  assert.match(generateOfflineAssistantReply('Find my notes about cached data', data), /Offline design/);
  assert.match(generateOfflineAssistantReply('What do you remember about KAREN?', data), /local-first TypeScript/);
});

test('offline assistant is explicit about unavailable general AI and live services', () => {
  const answer = generateOfflineAssistantReply('Explain quantum computing', data);
  assert.match(answer, /can’t provide general AI answers/);
  assert.doesNotMatch(answer, /Quantum computing is/);
});

test('Privacy Shutdown prevents offline answers from reading cached personal data', () => {
  const answer = generateOfflineAssistantReply('Show my agenda', { ...data, privacyLocked: true });
  assert.match(answer, /Privacy Shutdown is active/);
  assert.doesNotMatch(answer, /Test offline chat|Review cached data/);
});

test('network failures are recognized without treating ordinary server errors as offline', () => {
  assert.equal(isNetworkUnavailableError(new TypeError('Failed to fetch')), true);
  assert.equal(isNetworkUnavailableError(new TypeError('fetch failed')), true);
  assert.equal(isNetworkUnavailableError(new Error('Network request failed')), true);
  assert.equal(isNetworkUnavailableError(new Error('Request failed (500)')), false);
  assert.equal(isNetworkUnavailableError(new TypeError('Cannot read properties of undefined')), false);
});
