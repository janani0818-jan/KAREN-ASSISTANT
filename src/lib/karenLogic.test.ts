import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConversationContext,
  decodePcm16Base64ToFloat32,
  detectSensitiveContent,
  extractSpeakableSentence,
  formatUptime,
  isReminderDue,
  matchWakeWord,
  rankPreferredVoices,
  selectRelevantMemories,
  sortTasks,
  stripMarkdownForSpeech,
  validateApprovedUrl,
} from './karenLogic';
import type { MemoryItem, ReminderItem, TaskItem } from '../types';

test('detectSensitiveContent flags secrets and allows safe personal context', () => {
  assert.equal(detectSensitiveContent('My API key is sk-proj-1234567890abcdef123456').flagged, true);
  assert.equal(detectSensitiveContent('password: superSecretValue').flagged, true);
  assert.equal(detectSensitiveContent('-----BEGIN RSA PRIVATE KEY-----').flagged, true);
  assert.equal(detectSensitiveContent('Card 4111 1111 1111 1111').flagged, true);
  assert.equal(detectSensitiveContent('Prefer concise engineering summaries and Python examples.').flagged, false);
  assert.equal(detectSensitiveContent('Target laptop is Dell Inspiron 14 Snapdragon X Plus ARM64.').flagged, false);
});

test('matchWakeWord matches wake phrase variants and strips command punctuation', () => {
  assert.deepEqual(matchWakeWord('Hey KAREN, what is on my agenda today?'), {
    matched: true,
    command: 'what is on my agenda today?',
  });
  assert.deepEqual(matchWakeWord('Okay Karen - open GitHub'), {
    matched: true,
    command: 'open GitHub',
  });
  assert.deepEqual(matchWakeWord('Hey Karen'), {
    matched: true,
    command: '',
  });
  assert.deepEqual(matchWakeWord('We should test audio recognition later.'), {
    matched: false,
    command: '',
  });
});

test('validateApprovedUrl allows only http and https URLs', () => {
  assert.equal(validateApprovedUrl('https://github.com').valid, true);
  assert.equal(validateApprovedUrl('http://localhost:3000').valid, true);
  assert.equal(validateApprovedUrl('javascript:alert(1)').valid, false);
  assert.equal(validateApprovedUrl('file:///C:/Windows/System32').valid, false);
  assert.equal(validateApprovedUrl('not a url').valid, false);
});

test('sortTasks orders incomplete high-priority due items first', () => {
  const tasks: TaskItem[] = [
    {
      id: '1', title: 'Done high', notes: '', priority: 'high',
      dueDate: '2026-12-27', completed: true, createdAt: 'a', updatedAt: 'a',
    },
    {
      id: '2', title: 'Open low', notes: '', priority: 'low',
      dueDate: '2026-12-27', completed: false, createdAt: 'b', updatedAt: 'b',
    },
    {
      id: '3', title: 'Open high later', notes: '', priority: 'high',
      dueDate: '2026-12-30', completed: false, createdAt: 'c', updatedAt: 'c',
    },
    {
      id: '4', title: 'Open high sooner', notes: '', priority: 'high',
      dueDate: '2026-12-27', completed: false, createdAt: 'd', updatedAt: 'd',
    },
  ];
  assert.deepEqual(sortTasks(tasks).map((t) => t.id), ['4', '3', '2', '1']);
});

test('isReminderDue checks timestamp and dismissed state', () => {
  const now = new Date('2026-12-27T10:00:00Z');
  const due: ReminderItem = {
    id: 'r1', title: 'Standup', remindAt: '2026-12-27T09:59:00Z',
    priority: 'medium', dismissed: false, createdAt: 'a',
  };
  const future: ReminderItem = {
    id: 'r2', title: 'Later', remindAt: '2026-12-27T12:00:00Z',
    priority: 'low', dismissed: false, createdAt: 'b',
  };
  const dismissed: ReminderItem = { ...due, id: 'r3', dismissed: true };

  assert.equal(isReminderDue(due, now), true);
  assert.equal(isReminderDue(future, now), false);
  assert.equal(isReminderDue(dismissed, now), false);
});

test('selectRelevantMemories excludes disabled items and scores keyword matches', () => {
  const memories: MemoryItem[] = [
    {
      id: 'm1', content: 'Building Android Wi-Fi camera stream for Phase 2', category: 'project',
      includeInContext: true, source: 'manual', createdAt: '2026-12-20', updatedAt: '2026-12-20',
    },
    {
      id: 'm2', content: 'Disabled note about camera lenses', category: 'project',
      includeInContext: false, source: 'manual', createdAt: '2026-12-21', updatedAt: '2026-12-21',
    },
    {
      id: 'm3', content: 'Prefer concise bullet-free conversational answers', category: 'preference',
      includeInContext: true, source: 'manual', createdAt: '2026-12-22', updatedAt: '2026-12-22',
    },
    {
      id: 'm4', content: 'Favorite coffee roast is Ethiopian light roast', category: 'personal',
      includeInContext: true, source: 'manual', createdAt: '2026-12-23', updatedAt: '2026-12-23',
    },
  ];
  const selected = selectRelevantMemories(memories, 'How should we design the Android camera phase?', 2);
  assert.equal(selected.length, 2);
  assert.equal(selected[0].id, 'm1');
  assert.equal(selected[1].id, 'm3');
});

test('rankPreferredVoices prioritizes natural English female voices', () => {
  const voices = [
    { name: 'Generic Male Voice', lang: 'en-US' },
    { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US' },
    { name: 'Deutsche Stimme', lang: 'de-DE' },
  ];
  const ranked = rankPreferredVoices(voices);
  assert.equal(ranked[0].name, 'Microsoft Aria Online (Natural) - English (United States)');
  assert.equal(ranked[2].name, 'Deutsche Stimme');
});

test('buildConversationContext keeps latest turns without dropping the prompt', () => {
  const history = Array.from({ length: 10 }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `msg-${i}`,
  }));
  const trimmed = buildConversationContext(history, 4);
  assert.equal(trimmed.length, 4);
  assert.equal(trimmed[0].content, 'msg-6');
  assert.equal(trimmed[3].content, 'msg-9');
});

test('formatUptime formats seconds cleanly', () => {
  assert.equal(formatUptime(90), '1m');
  assert.equal(formatUptime(3720), '1h 2m');
  assert.equal(formatUptime(90060), '1d 1h 1m');
});

test('stripMarkdownForSpeech cleans formatting and links for natural TTS', () => {
  const raw = '**Hello** — check [MDN](https://developer.mozilla.org) and `code`!\n```js\nconst x=1;\n```';
  assert.equal(stripMarkdownForSpeech(raw), 'Hello — check MDN and code! Code block omitted.');
});

test('extractSpeakableSentence splits completed sentences cleanly during streaming', () => {
  const s1 = extractSpeakableSentence('The capital of Japan is Tokyo. Population is');
  assert.equal(s1.sentence, 'The capital of Japan is Tokyo.');
  assert.equal(s1.remainder, 'Population is');

  const s2 = extractSpeakableSentence('Still generating words');
  assert.equal(s2.sentence, '');
  assert.equal(s2.remainder, 'Still generating words');

  const s3 = extractSpeakableSentence('Final partial line', true);
  assert.equal(s3.sentence, 'Final partial line');
  assert.equal(s3.remainder, '');
});

test('decodePcm16Base64ToFloat32 decodes signed 16-bit LE samples accurately', () => {
  const buf = Buffer.alloc(6);
  buf.writeInt16LE(0, 0);
  buf.writeInt16LE(16384, 2);
  buf.writeInt16LE(-16384, 4);
  const samples = decodePcm16Base64ToFloat32(buf.toString('base64'));
  assert.equal(samples.length, 3);
  assert.equal(samples[0], 0);
  assert.ok(Math.abs(samples[1] - 0.5) < 0.001);
  assert.ok(Math.abs(samples[2] + 0.5) < 0.001);
});
