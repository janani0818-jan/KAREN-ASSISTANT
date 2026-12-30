import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { updateConversationDigest } from './conversationDigest.ts';
import type { ChatMessage } from '../types.ts';

function message(id: string, role: 'user' | 'assistant', content: string): ChatMessage {
  return {
    id,
    conversationId: 'conv-1',
    role,
    content,
    createdAt: `2026-12-30T14:0${id.length}:00.000Z`,
  };
}

describe('Conversation digest', () => {
  it('retains bounded excerpts from older messages and avoids duplicate entries', () => {
    const old = message('one', 'user', 'We decided to use SQLite for the local memory store.');
    const digest = updateConversationDigest('', [old, old]);

    assert.match(digest, /SQLite/);
    assert.equal(digest.split('\n').length, 1);
    assert.ok(digest.length <= 2400);
  });

  it('does not retain messages that look like sensitive credentials', () => {
    const credential = ['password', 'SensitiveValue123'].join('=');
    const digest = updateConversationDigest('', [
      message('secret', 'user', credential),
      message('safe', 'user', 'Keep answers brief and technically accurate.'),
    ]);

    assert.doesNotMatch(digest, /SensitiveValue123/);
    assert.match(digest, /technically accurate/);
  });

  it('keeps the newest excerpts when the digest reaches its configured size', () => {
    const messages = Array.from({ length: 10 }, (_, index) =>
      message(`turn-${index}`, 'user', `Important project decision number ${index}. ${'detail '.repeat(40)}`),
    );
    const digest = updateConversationDigest('', messages, 700);

    assert.ok(digest.length <= 700);
    assert.match(digest, /decision number 9/);
  });
});
