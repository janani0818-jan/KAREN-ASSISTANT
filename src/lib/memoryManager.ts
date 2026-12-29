import { detectSensitiveContent } from './karenLogic.ts';
import type {
  MemoryCategory,
  MemoryItem,
  MemoryRetentionPolicy,
  MemorySyncStatus,
} from '../types.ts';

export const RETENTION_POLICIES: readonly MemoryRetentionPolicy[] = [
  'permanent',
  '90d',
  '30d',
  '7d',
  'session',
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export function sanitizeRetentionPolicy(raw?: string | null): MemoryRetentionPolicy {
  const val = (raw ?? '').trim().toLowerCase();
  if (val === '90d' || val === '30d' || val === '7d' || val === 'session' || val === 'permanent') {
    return val;
  }
  return 'permanent';
}

export function computeExpiresAt(
  policy: MemoryRetentionPolicy,
  baseIso: string = new Date().toISOString(),
): string | null {
  const baseMs = Date.parse(baseIso);
  const start = Number.isNaN(baseMs) ? Date.now() : baseMs;
  switch (policy) {
    case '7d':
      return new Date(start + 7 * DAY_MS).toISOString();
    case '30d':
      return new Date(start + 30 * DAY_MS).toISOString();
    case '90d':
      return new Date(start + 90 * DAY_MS).toISOString();
    case 'session':
      return new Date(start + 12 * 3600 * 1000).toISOString();
    case 'permanent':
    default:
      return null;
  }
}

export function isMemoryExpired(
  item: Pick<MemoryItem, 'expiresAt' | 'retentionPolicy'>,
  nowMs: number = Date.now(),
): boolean {
  if (!item.expiresAt) return false;
  const expMs = Date.parse(item.expiresAt);
  if (Number.isNaN(expMs)) return false;
  return expMs <= nowMs;
}

export function nextMemoryVersion(current?: number): number {
  const n = typeof current === 'number' && Number.isFinite(current) && current >= 1 ? Math.floor(current) : 0;
  return n + 1;
}

/**
 * Blocks API keys, passwords, tokens, private keys, and payment/ID numbers
 * from entering local or cloud memory stores.
 */
export function validateMemoryWrite(content: string): { valid: boolean; reason?: string } {
  const trimmed = (content ?? '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'Memory content cannot be empty.' };
  }
  if (trimmed.length > 2000) {
    return { valid: false, reason: 'Memory content exceeds 2000 characters.' };
  }
  const check = detectSensitiveContent(trimmed);
  if (check.flagged) {
    return { valid: false, reason: check.reason ?? 'Contains sensitive data.' };
  }
  return { valid: true };
}

export interface ConflictResolutionResult {
  winner: 'local' | 'cloud' | 'none';
  conflictDetected: boolean;
  resolvedContent: string;
  resolvedCategory: MemoryCategory;
  resolvedIncludeInContext: boolean;
  nextSyncStatus: MemorySyncStatus;
  nextVersion: number;
}

export interface CloudMemorySnapshot {
  id: string;
  content: string;
  category: MemoryCategory;
  includeInContext: boolean;
  updatedAt?: string;
}

/**
 * Deterministic conflict resolution between local and cloud memory records.
 * Flags genuine divergent edits (both modified after last sync) while supporting
 * explicit resolution strategies (`last_write_wins`, `prefer_local`, `prefer_cloud`).
 */
export function resolveMemoryConflict(params: {
  local: MemoryItem;
  cloud: CloudMemorySnapshot;
  strategy?: 'last_write_wins' | 'prefer_local' | 'prefer_cloud';
}): ConflictResolutionResult {
  const { local, cloud } = params;
  const strategy = params.strategy ?? 'last_write_wins';
  const sameContent =
    local.content.trim() === cloud.content.trim() &&
    local.category === cloud.category &&
    Boolean(local.includeInContext) === Boolean(cloud.includeInContext);

  if (sameContent) {
    return {
      winner: 'none',
      conflictDetected: false,
      resolvedContent: local.content,
      resolvedCategory: local.category,
      resolvedIncludeInContext: local.includeInContext,
      nextSyncStatus: 'synced',
      nextVersion: local.version ?? 1,
    };
  }

  const localPending = local.syncStatus === 'pending_sync' || local.syncStatus === 'conflict';
  const localMs = Date.parse(local.updatedAt);
  const cloudMs = cloud.updatedAt ? Date.parse(cloud.updatedAt) : Number.NaN;

  let winner: 'local' | 'cloud';
  if (strategy === 'prefer_local') {
    winner = 'local';
  } else if (strategy === 'prefer_cloud') {
    winner = 'cloud';
  } else if (!Number.isNaN(localMs) && !Number.isNaN(cloudMs)) {
    winner = localMs >= cloudMs ? 'local' : 'cloud';
  } else {
    winner = localPending ? 'local' : 'cloud';
  }

  const conflictDetected = localPending && !Number.isNaN(cloudMs) && cloudMs > localMs;

  if (winner === 'local') {
    return {
      winner: 'local',
      conflictDetected,
      resolvedContent: local.content,
      resolvedCategory: local.category,
      resolvedIncludeInContext: local.includeInContext,
      nextSyncStatus: conflictDetected ? 'conflict' : 'pending_sync',
      nextVersion: nextMemoryVersion(local.version),
    };
  }

  return {
    winner: 'cloud',
    conflictDetected,
    resolvedContent: cloud.content,
    resolvedCategory: cloud.category,
    resolvedIncludeInContext: cloud.includeInContext,
    nextSyncStatus: conflictDetected ? 'conflict' : 'synced',
    nextVersion: nextMemoryVersion(local.version),
  };
}

export interface DeletionPropagationPlan {
  localDeleted: boolean;
  requiresCloudDelete: boolean;
  tombstoneCreated: boolean;
  userConfirmationMessage: string;
}

/**
 * Produces honest deletion semantics: never claims a cloud copy was deleted
 * unless cloud sync deletion actually ran and succeeded.
 */
export function planDeletionPropagation(params: {
  memorySyncEnabled: boolean;
  signedIn: boolean;
  previousSyncStatus?: MemorySyncStatus;
}): DeletionPropagationPlan {
  const wasSynced =
    params.previousSyncStatus === 'synced' ||
    params.previousSyncStatus === 'pending_sync' ||
    params.previousSyncStatus === 'conflict' ||
    params.previousSyncStatus === 'pending_delete';

  if (!wasSynced) {
    return {
      localDeleted: true,
      requiresCloudDelete: false,
      tombstoneCreated: false,
      userConfirmationMessage: 'Deleted locally. This memory was never synced to the cloud.',
    };
  }

  if (params.memorySyncEnabled && params.signedIn) {
    return {
      localDeleted: true,
      requiresCloudDelete: true,
      tombstoneCreated: true,
      userConfirmationMessage:
        'Deleted locally and queued for cloud deletion confirmation.',
    };
  }

  return {
    localDeleted: true,
    requiresCloudDelete: true,
    tombstoneCreated: true,
    userConfirmationMessage:
      'Deleted locally only. Cloud copy remains until you sign in with sync enabled to propagate deletion.',
  };
}

export interface MemoryStoreSummary {
  totalActive: number;
  inContextCount: number;
  expiredCount: number;
  pendingSyncCount: number;
  pendingDeleteCount: number;
  conflictCount: number;
  encryptedCount: number;
  approxBytes: number;
  byCategory: Record<string, number>;
}

export function summarizeMemoryStore(
  memories: MemoryItem[],
  pendingDeleteCount = 0,
  nowMs: number = Date.now(),
): MemoryStoreSummary {
  const byCategory: Record<string, number> = {};
  let inContextCount = 0;
  let expiredCount = 0;
  let pendingSyncCount = 0;
  let conflictCount = 0;
  let encryptedCount = 0;
  let approxBytes = 0;

  for (const m of memories) {
    if (m.deletedAt) continue;
    approxBytes += m.content.length + 128;
    byCategory[m.category] = (byCategory[m.category] ?? 0) + 1;
    if (m.includeInContext && !isMemoryExpired(m, nowMs)) inContextCount += 1;
    if (isMemoryExpired(m, nowMs)) expiredCount += 1;
    if (m.syncStatus === 'pending_sync' || !m.syncStatus) pendingSyncCount += 1;
    if (m.syncStatus === 'conflict') conflictCount += 1;
    if (m.encrypted) encryptedCount += 1;
  }

  return {
    totalActive: memories.filter((m) => !m.deletedAt).length,
    inContextCount,
    expiredCount,
    pendingSyncCount,
    pendingDeleteCount,
    conflictCount,
    encryptedCount,
    approxBytes,
    byCategory,
  };
}
