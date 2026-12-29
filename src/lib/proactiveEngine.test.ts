import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  formatReminderInTimeZone,
  generateProactiveSuggestions,
  validateScheduledReminderIso,
} from './proactiveEngine.ts';
import type { MemoryItem, NoteItem, ReminderItem, TaskItem } from '../types.ts';

const NOW = Date.parse('2026-12-29T12:00:00.000Z');

const SAMPLE_TASKS: TaskItem[] = [
  {
    id: 't1',
    title: 'Benchmark SLAM loop closure',
    notes: '',
    priority: 'high',
    dueDate: '2026-12-29',
    completed: false,
    createdAt: '2026-12-28T10:00:00.000Z',
    updatedAt: '2026-12-28T10:00:00.000Z',
  },
];

const SAMPLE_REMINDERS: ReminderItem[] = [
  {
    id: 'r1',
    title: 'Standup with robotics lab',
    remindAt: '2026-12-29T11:30:00.000Z',
    priority: 'medium',
    dismissed: false,
    createdAt: '2026-12-28T08:00:00.000Z',
  },
];

const SAMPLE_MEMORIES: MemoryItem[] = [
  {
    id: 'm1',
    content: 'Robotics project uses ROS 2 Humble and LiDAR calibration notes.',
    category: 'project',
    includeInContext: true,
    source: 'manual',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    retentionPolicy: 'permanent',
    expiresAt: null,
  },
  {
    id: 'm2',
    content: 'Expired robotics note should never be surfaced.',
    category: 'project',
    includeInContext: true,
    source: 'manual',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    retentionPolicy: '7d',
    expiresAt: '2026-12-10T00:00:00.000Z',
  },
];

const SAMPLE_NOTES: NoteItem[] = [
  {
    id: 'n1',
    title: 'Sensor Wiring Draft',
    content: 'Check voltage regulator before connecting IMU.',
    category: 'Engineering',
    createdAt: '2026-12-29T08:00:00.000Z',
    updatedAt: '2026-12-29T08:00:00.000Z',
  },
];

describe('Milestone 3.2D.4 — Proactive Intelligence & Permission Controls', () => {
  it('suppresses ALL proactive suggestions during Privacy Shutdown', () => {
    const out = generateProactiveSuggestions({
      settings: {
        proactiveSuggestionsEnabled: true,
        proactiveNotificationsEnabled: true,
        proactiveRemindersEnabled: true,
        proactiveProjectAssistEnabled: true,
        proactiveMemoryRetrievalEnabled: true,
      },
      privacyLocked: true,
      tasks: SAMPLE_TASKS,
      reminders: SAMPLE_REMINDERS,
      memories: SAMPLE_MEMORIES,
      notes: SAMPLE_NOTES,
      activeTopic: 'robotics LiDAR calibration',
      nowMs: NOW,
    });
    assert.deepEqual(out, []);
  });

  it('respects individual permission toggles independently', () => {
    const onlyReminders = generateProactiveSuggestions({
      settings: {
        proactiveSuggestionsEnabled: true,
        proactiveNotificationsEnabled: false,
        proactiveRemindersEnabled: true,
        proactiveProjectAssistEnabled: false,
        proactiveMemoryRetrievalEnabled: false,
      },
      privacyLocked: false,
      tasks: SAMPLE_TASKS,
      reminders: SAMPLE_REMINDERS,
      memories: SAMPLE_MEMORIES,
      notes: SAMPLE_NOTES,
      activeTopic: 'robotics LiDAR',
      nowMs: NOW,
    });
    assert.equal(onlyReminders.length, 1);
    assert.equal(onlyReminders[0].kind, 'reminder');

    const masterOff = generateProactiveSuggestions({
      settings: {
        proactiveSuggestionsEnabled: false,
        proactiveNotificationsEnabled: true,
        proactiveRemindersEnabled: true,
        proactiveProjectAssistEnabled: true,
        proactiveMemoryRetrievalEnabled: true,
      },
      privacyLocked: false,
      tasks: SAMPLE_TASKS,
      reminders: SAMPLE_REMINDERS,
      memories: SAMPLE_MEMORIES,
      notes: SAMPLE_NOTES,
      nowMs: NOW,
    });
    assert.deepEqual(masterOff, []);
  });

  it('surfaces active matching memories and skips expired memories', () => {
    const out = generateProactiveSuggestions({
      settings: {
        proactiveSuggestionsEnabled: true,
        proactiveNotificationsEnabled: false,
        proactiveRemindersEnabled: false,
        proactiveProjectAssistEnabled: false,
        proactiveMemoryRetrievalEnabled: true,
      },
      privacyLocked: false,
      tasks: [],
      reminders: [],
      memories: SAMPLE_MEMORIES,
      notes: [],
      activeTopic: 'robotics lidar calibration',
      nowMs: NOW,
    });
    assert.equal(out.length, 1);
    assert.equal(out[0].relatedId, 'm1');
  });

  it('formats and validates reminders across explicit time zones', () => {
    const formatted = formatReminderInTimeZone('2026-12-29T12:00:00.000Z', 'Asia/Tokyo');
    assert.match(formatted, /9:00|21:00/);
    assert.equal(validateScheduledReminderIso('2026-12-29T12:00:00Z').valid, true);
    assert.equal(validateScheduledReminderIso('not-a-date').valid, false);
  });
});
