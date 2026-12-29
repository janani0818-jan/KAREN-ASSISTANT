import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  decryptMemoryContent,
  encryptMemoryContent,
  isEncryptedMemoryPayload,
} from '../../server/memoryCrypto.ts';
import {
  computeExpiresAt,
  isMemoryExpired,
  nextMemoryVersion,
  planDeletionPropagation,
  resolveMemoryConflict,
  summarizeMemoryStore,
  validateMemoryWrite,
} from './memoryManager.ts';
import type { MemoryItem } from '../types.ts';

function makeMemory(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: 'mem_1',
    content: 'Prefer concise TypeScript examples.',
    category: 'preference',
    includeInContext: true,
    source: 'manual',
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-29T10:00:00.000Z',
    version: 1,
    syncStatus: 'synced',
    retentionPolicy: 'permanent',
    expiresAt: null,
    ...overrides,
  };
}

describe('Milestone 3.2D.2 — Hybrid Memory Engine & AES-256-GCM Crypto', () => {
  it('encrypts memory content with AES-256-GCM, uses unique random IVs, and rejects tampering', () => {
    const testKey = crypto.randomBytes(32);
    const secret = 'User studies robotics and embedded ARM64 at college.';

    const enc1 = encryptMemoryContent(secret, testKey);
    const enc2 = encryptMemoryContent(secret, testKey);

    assert.equal(enc1.encrypted, true);
    assert.equal(isEncryptedMemoryPayload(enc1.stored), true);
    assert.notEqual(enc1.stored, secret);
    assert.notEqual(enc1.stored, enc2.stored, 'Each encryption must use a fresh random IV');

    const dec = decryptMemoryContent(enc1.stored, testKey);
    assert.equal(dec.ok, true);
    assert.equal(dec.plaintext, secret);

    // Tamper check
    const tampered = `${enc1.stored.slice(0, -2)}AA`;
    const decTampered = decryptMemoryContent(tampered, testKey);
    assert.equal(decTampered.ok, false);

    // Wrong key check
    const wrongKey = crypto.randomBytes(32);
    assert.equal(decryptMemoryContent(enc1.stored, wrongKey).ok, false);
  });

  it('honestly marks content unencrypted when no encryption key is configured', () => {
    const res = encryptMemoryContent('Plain preference', null);
    assert.equal(res.encrypted, false);
    assert.equal(res.stored, 'Plain preference');
  });

  it('blocks API keys, passwords, and payment numbers from entering memory', () => {
    assert.equal(validateMemoryWrite('Prefer dark mode UI.').valid, true);
    assert.equal(validateMemoryWrite('password=SuperSecret123').valid, false);
    assert.equal(validateMemoryWrite('AIzaSyA1234567890abcdef1234567890').valid, false);
    assert.equal(validateMemoryWrite('').valid, false);
  });

  it('computes retention expiration and detects expired memories accurately', () => {
    const base = '2026-12-01T00:00:00.000Z';
    assert.equal(computeExpiresAt('permanent', base), null);
    const exp7 = computeExpiresAt('7d', base)!;
    assert.equal(exp7, '2026-12-08T00:00:00.000Z');

    assert.equal(isMemoryExpired({ retentionPolicy: '7d', expiresAt: exp7 }, Date.parse('2026-12-05T00:00:00.000Z')), false);
    assert.equal(isMemoryExpired({ retentionPolicy: '7d', expiresAt: exp7 }, Date.parse('2026-12-09T00:00:00.000Z')), true);
  });

  it('detects and resolves local vs cloud memory conflicts deterministically', () => {
    const local = makeMemory({
      content: 'Local edited value',
      updatedAt: '2026-12-29T10:00:00.000Z',
      syncStatus: 'pending_sync',
      version: 2,
    });
    const cloudNewer = {
      id: 'mem_1',
      content: 'Cloud edited value',
      category: 'preference' as const,
      includeInContext: true,
      updatedAt: '2026-12-29T11:00:00.000Z',
    };

    const lww = resolveMemoryConflict({ local, cloud: cloudNewer, strategy: 'last_write_wins' });
    assert.equal(lww.winner, 'cloud');
    assert.equal(lww.conflictDetected, true);
    assert.equal(lww.resolvedContent, 'Cloud edited value');
    assert.equal(lww.nextVersion, 3);

    const preferLocal = resolveMemoryConflict({ local, cloud: cloudNewer, strategy: 'prefer_local' });
    assert.equal(preferLocal.winner, 'local');
    assert.equal(preferLocal.resolvedContent, 'Local edited value');
    assert.equal(nextMemoryVersion(3), 4);
  });

  it('honestly distinguishes local-only deletion vs cloud deletion propagation', () => {
    const localOnly = planDeletionPropagation({
      memorySyncEnabled: true,
      signedIn: true,
      previousSyncStatus: 'local_only',
    });
    assert.equal(localOnly.requiresCloudDelete, false);
    assert.match(localOnly.userConfirmationMessage, /never synced/i);

    const offlineSynced = planDeletionPropagation({
      memorySyncEnabled: false,
      signedIn: false,
      previousSyncStatus: 'synced',
    });
    assert.equal(offlineSynced.requiresCloudDelete, true);
    assert.equal(offlineSynced.tombstoneCreated, true);
    assert.match(offlineSynced.userConfirmationMessage, /local(?:ly)? only/i);

    const onlineSynced = planDeletionPropagation({
      memorySyncEnabled: true,
      signedIn: true,
      previousSyncStatus: 'synced',
    });
    assert.equal(onlineSynced.requiresCloudDelete, true);
    assert.match(onlineSynced.userConfirmationMessage, /queued for cloud deletion/i);
  });

  it('summarizes store metrics accurately across categories, expiration, and sync status', () => {
    const nowMs = Date.parse('2026-12-29T12:00:00.000Z');
    const summary = summarizeMemoryStore(
      [
        makeMemory({ id: 'a', category: 'preference', syncStatus: 'synced', encrypted: true }),
        makeMemory({ id: 'b', category: 'project', syncStatus: 'pending_sync', expiresAt: '2026-12-20T00:00:00.000Z' }),
      ],
      1,
      nowMs,
    );
    assert.equal(summary.totalActive, 2);
    assert.equal(summary.inContextCount, 1);
    assert.equal(summary.expiredCount, 1);
    assert.equal(summary.pendingSyncCount, 1);
    assert.equal(summary.pendingDeleteCount, 1);
    assert.equal(summary.encryptedCount, 1);
    assert.equal(summary.byCategory.preference, 1);
    assert.equal(summary.byCategory.project, 1);
  });
});
