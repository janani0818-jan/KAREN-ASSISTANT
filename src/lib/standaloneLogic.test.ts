import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkDailyBudget,
  CONTEXT_PROFILES,
  estimateRequestCostUsd,
  filterItemsByQuery,
  filterYesterdayItems,
  parsePhase32Command,
  sanitizeTags,
} from './standaloneLogic.ts';

test('parsePhase32Command handles all Phase 3.2 voice commands accurately', () => {
  assert.equal(parsePhase32Command('Hey KAREN').kind, 'wake_ping');
  assert.equal(parsePhase32Command('What am I looking at?').kind, 'vision_query');
  assert.equal(parsePhase32Command('Explain this').kind, 'vision_query');
  assert.equal(parsePhase32Command('Read this').kind, 'vision_query');
  assert.deepEqual(parsePhase32Command('KAREN, remember this: exam is Friday'), {
    kind: 'remember_this',
    text: 'exam is Friday',
  });
  assert.deepEqual(parsePhase32Command('Save this in my college notes'), {
    kind: 'save_note',
    category: 'college',
    text: '',
  });
  assert.equal(parsePhase32Command('Find my previous notes about optics').kind, 'find_notes');
  assert.equal(parsePhase32Command('What did we discuss yesterday?').kind, 'recall_yesterday');
  assert.equal(parsePhase32Command('Show my saved memories').kind, 'show_memories');
  assert.deepEqual(parsePhase32Command('Switch camera mode'), {
    kind: 'set_mode',
    mode: 'camera_hud',
  });
  assert.deepEqual(parsePhase32Command('Switch full-screen mode'), {
    kind: 'set_mode',
    mode: 'fullscreen_vision',
  });
  assert.equal(parsePhase32Command('Stop vision').kind, 'stop_vision');
});

test('context profiles keep Library quiet and Outdoor audio-first', () => {
  assert.equal(CONTEXT_PROFILES.library.quietTextOnly, true);
  assert.equal(CONTEXT_PROFILES.outdoor.audioFirst, true);
  assert.equal(CONTEXT_PROFILES.college.quietTextOnly, false);
  assert.ok(CONTEXT_PROFILES.supermarket.quickPrompts.some((p) => p.saveNoteCategory === 'shopping'));
});

test('checkDailyBudget enforces request count and spending limits', () => {
  const visionCost = estimateRequestCostUsd('vision');
  assert.equal(
    checkDailyBudget({
      requestCount: 10,
      estimatedUsd: 0.05,
      dailyRequestLimit: 100,
      dailySpendLimitUsd: 1.0,
      nextCostUsd: visionCost,
    }).allowed,
    true,
  );
  assert.equal(
    checkDailyBudget({
      requestCount: 100,
      estimatedUsd: 0.05,
      dailyRequestLimit: 100,
      dailySpendLimitUsd: 1.0,
      nextCostUsd: visionCost,
    }).allowed,
    false,
  );
  assert.equal(
    checkDailyBudget({
      requestCount: 5,
      estimatedUsd: 0.9995,
      dailyRequestLimit: 100,
      dailySpendLimitUsd: 1.0,
      nextCostUsd: visionCost,
    }).allowed,
    false,
  );
});

test('sanitizeTags caps list to 8 unique lowercase strings within 40 chars', () => {
  const tags = sanitizeTags('Optics, Physics, optics, a, b, c, d, e, f, g, h');
  assert.equal(tags.length, 8);
  assert.equal(tags[0], 'optics');
  assert.equal(tags[1], 'physics');
});

test('filterItemsByQuery and filterYesterdayItems retrieve matching memories/notes', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  const sample = [
    { id: '1', text: 'Snapdragon X Plus ARM64 wheel notes', tags: ['college'], createdAt: '2026-12-27T09:00:00Z' },
    { id: '2', text: 'Grocery oat milk price $3.99', tags: ['shopping'], createdAt: '2026-12-28T08:00:00Z' },
  ];
  assert.deepEqual(
    filterItemsByQuery(sample, 'snapdragon college', (x) => x.text).map((x) => x.id),
    ['1'],
  );
  assert.deepEqual(
    filterYesterdayItems(sample, now).map((x) => x.id),
    ['1'],
  );
});
