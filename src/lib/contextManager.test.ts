import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildContextEnvelope,
  classifyFollowUpReference,
  detectLanguageDirective,
  formatContextGuidance,
  isVisualContextValid,
  type VisualContextSnapshot,
} from './contextManager.ts';
import type { ChatMessage } from '../types.ts';

function msg(
  id: string,
  conversationId: string,
  role: 'user' | 'assistant',
  content: string,
  createdAt: string,
): ChatMessage {
  return { id, conversationId, role, content, createdAt };
}

describe('Milestone 3.2D.1 — Context Intelligence Manager', () => {
  const now = Date.parse('2026-12-29T12:00:00.000Z');

  it('resolves follow-up questions on the previous topic (Example 1: photosynthesis)', () => {
    const history = [
      msg('m1', 'c1', 'user', 'Explain photosynthesis.', '2026-12-29T11:55:00.000Z'),
      msg('m2', 'c1', 'assistant', 'Photosynthesis has two stages: light-dependent reactions and the Calvin cycle.', '2026-12-29T11:55:10.000Z'),
    ];

    const env = buildContextEnvelope({
      conversationId: 'c1',
      history,
      userText: 'Explain the second stage.',
      nowMs: now,
    });

    assert.equal(env.isFollowUp, true);
    assert.equal(env.resolvedReferenceType, 'prior_topic');
    assert.equal(env.activeTopicHint, 'Explain photosynthesis.');
    assert.equal(env.messages.length, 2);
    assert.match(formatContextGuidance(env), /photosynthesis/i);
  });

  it('attaches recent explicit visual context for follow-ups and rejects stale/expired frames (Example 2)', () => {
    const freshVisual: VisualContextSnapshot = {
      summary: 'Ultrasonic distance sensor HC-SR04',
      observation: 'A blue PCB with two cylindrical transducers labeled T and R.',
      capturedAt: '2026-12-29T11:58:00.000Z',
      sourceMode: 'browser_webcam',
    };
    const expiredVisual: VisualContextSnapshot = {
      ...freshVisual,
      capturedAt: '2026-12-29T11:20:00.000Z', // 40 min old (> 10 min TTL)
    };

    assert.equal(isVisualContextValid(freshVisual, now), true);
    assert.equal(isVisualContextValid(expiredVisual, now), false);

    const envFresh = buildContextEnvelope({
      conversationId: 'c2',
      history: [],
      userText: 'How does it work?',
      visualContext: freshVisual,
      nowMs: now,
    });
    assert.equal(envFresh.resolvedReferenceType, 'visual_object');
    assert.equal(envFresh.attachedVisualContext?.summary, freshVisual.summary);

    const envExpired = buildContextEnvelope({
      conversationId: 'c2',
      history: [],
      userText: 'How does it work?',
      visualContext: expiredVisual,
      nowMs: now,
    });
    assert.equal(envExpired.attachedVisualContext, null);
    assert.equal(envExpired.visualContextExpired, true);
    assert.match(formatContextGuidance(envExpired), /expired/i);

    // Privacy shutdown ALWAYS blocks visual context attachment even if fresh
    const envPrivacy = buildContextEnvelope({
      conversationId: 'c2',
      history: [],
      userText: 'How does it work?',
      visualContext: freshVisual,
      privacyLocked: true,
      nowMs: now,
    });
    assert.equal(envPrivacy.attachedVisualContext, null);
  });

  it('tracks multilingual continuity and switches cleanly between Tamil, Japanese, and English (Example 3)', () => {
    assert.equal(detectLanguageDirective('Explain this in Tamil.'), 'ta-IN');
    assert.equal(detectLanguageDirective('Now explain in Japanese.'), 'ja-JP');
    assert.equal(detectLanguageDirective('Switch back to English.'), 'en-US');

    const historyTa = [
      msg('m1', 'c3', 'user', 'Explain this in Tamil.', '2026-12-29T11:55:00.000Z'),
      msg('m2', 'c3', 'assistant', 'ஒளிச்சேர்க்கை என்பது தாவரங்கள் சூரிய ஒளியை பயன்படுத்தி உணவு தயாரிக்கும் செயல்முறை.', '2026-12-29T11:55:10.000Z'),
    ];

    const continueTa = buildContextEnvelope({
      conversationId: 'c3',
      history: historyTa,
      userText: 'Tell me more.',
      nowMs: now,
    });
    assert.equal(continueTa.preferredLanguage, 'ta-IN');
    assert.equal(continueTa.languageSwitched, false);

    const switchJa = buildContextEnvelope({
      conversationId: 'c3',
      history: historyTa,
      userText: 'Now explain in Japanese.',
      nowMs: now,
    });
    assert.equal(switchJa.preferredLanguage, 'ja-JP');
    assert.equal(switchJa.languageSwitched, true);
    assert.match(formatContextGuidance(switchJa), /Japanese/);
  });

  it('strictly isolates unrelated conversations and enforces reset / expiration boundaries', () => {
    const history = [
      msg('m1', 'other-conv', 'user', 'Secret project ALPHA details.', '2026-12-29T11:58:00.000Z'),
      msg('m2', 'c4', 'user', 'Old message before reset.', '2026-12-29T11:00:00.000Z'),
      msg('m3', 'c4', 'user', 'Expired message from 5 hours ago.', '2026-12-29T06:00:00.000Z'),
      msg('m4', 'c4', 'user', 'Fresh message after reset.', '2026-12-29T11:50:00.000Z'),
    ];

    const env = buildContextEnvelope({
      conversationId: 'c4',
      history,
      userText: 'What did I just say?',
      contextResetAt: '2026-12-29T11:30:00.000Z',
      nowMs: now,
    });

    assert.equal(env.resetApplied, true);
    assert.deepEqual(env.messages.map((m) => m.id), ['m4']);
    assert.equal(classifyFollowUpReference('Tell me about dogs.'), 'none');
  });

  it('compacts long histories while preserving recent tail and keyword-relevant earlier turns', () => {
    const history: ChatMessage[] = [];
    for (let i = 0; i < 14; i++) {
      history.push(
        msg(
          `m${i}`,
          'c5',
          i % 2 === 0 ? 'user' : 'assistant',
          i === 2
            ? 'Snapdragon X Plus ARM64 uses Oryon cores.'
            : `Filler turn number ${i} about unrelated groceries.`,
          new Date(now - (20 - i) * 60_000).toISOString(),
        ),
      );
    }

    const env = buildContextEnvelope({
      conversationId: 'c5',
      history,
      userText: 'Remind me about Snapdragon ARM64 cores.',
      maxMessages: 6,
      nowMs: now,
    });

    assert.equal(env.contextCompacted, true);
    assert.ok(env.messages.length <= 6);
    assert.ok(env.messages.some((m) => m.id === 'm2'), 'Should prioritize keyword-relevant earlier turn');
    assert.ok(env.messages.some((m) => m.id === 'm13'), 'Should preserve latest tail turn');
    assert.match(formatContextGuidance(env), /conversation or archival memory search/);
  });

  it('respects very small message caps and counts only scoped messages as compacted', () => {
    const history = [
      msg('outside', 'other-conv', 'user', 'Not part of this conversation.', '2026-12-29T11:59:00.000Z'),
      msg('old', 'c6', 'user', 'Older turn.', '2026-12-29T11:57:00.000Z'),
      msg('new', 'c6', 'assistant', 'Newest turn.', '2026-12-29T11:58:00.000Z'),
    ];

    const env = buildContextEnvelope({
      conversationId: 'c6',
      history,
      userText: 'Continue.',
      maxMessages: 1,
      nowMs: now,
    });

    assert.deepEqual(env.messages.map((message) => message.id), ['new']);
    assert.equal(env.droppedMessageCount, 1);
  });
});
