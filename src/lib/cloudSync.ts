import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  CLOUD_LIMITS,
  sanitizeMemoryText,
  sanitizeNoteFields,
  sanitizeTags,
} from './standaloneLogic';
import { db, handleFirestoreError, OperationType } from './firebase';
import { isMemoryExpired, resolveMemoryConflict } from './memoryManager';
import type {
  CloudNoteCategory,
  ContextProfileId,
  Conversation,
  KarenSettings,
  MemoryCategory,
  MemoryItem,
  NoteItem,
} from '../types';

export interface CloudSyncSummary {
  pushedMemories: number;
  pushedMemoryIds: string[];
  confirmedDeletedIds: string[];
  pushedNotes: number;
  pushedConversations: number;
  skippedMemorySync: boolean;
  syncedAt: string;
}

export interface CloudPullResult {
  memories: Array<{
    id: string;
    content: string;
    category: MemoryCategory;
    tags: string[];
    includeInContext: boolean;
    updatedAt?: string;
  }>;
  notes: Array<{
    id: string;
    title: string;
    content: string;
    category: CloudNoteCategory;
    tags: string[];
  }>;
  profile: {
    activeProfile?: ContextProfileId;
    dailySpendLimitUsd?: number;
    dailyRequestLimit?: number;
    lowBandwidthMode?: boolean;
  } | null;
  lastSyncedAt: string | null;
}

export interface CloudMemoryConflict {
  id: string;
  localContent: string;
  cloudContent: string;
  recommendedWinner: 'local' | 'cloud';
}

function safeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `doc_${Date.now()}`;
}

function mapNoteCategory(raw: string): CloudNoteCategory {
  const lower = raw.trim().toLowerCase();
  if (lower.includes('college') || lower.includes('study')) return 'college';
  if (lower.includes('shop') || lower.includes('grocery')) return 'shopping';
  if (lower.includes('arch')) return 'architecture';
  if (lower.includes('eng')) return 'engineering';
  return 'general';
}

/**
 * Uploads approved local records to the authenticated user's private Firestore namespace.
 * Never uploads raw camera frames, audio recordings, or API secrets.
 */
export async function syncLocalToCloud(params: {
  user: User;
  settings: KarenSettings;
  memories: MemoryItem[];
  notes: NoteItem[];
  conversations: Conversation[];
  deviceLabel: string;
  pendingDeleteIds?: string[];
}): Promise<CloudSyncSummary> {
  const { user, settings, memories, notes, conversations, deviceLabel, pendingDeleteIds = [] } = params;
  const uid = user.uid;
  const skippedMemorySync = !settings.memorySyncEnabled;

  // 1. Profile / Preferences
  const profilePath = `users/${uid}/profile/main`;
  try {
    const profileRef = doc(db, 'users', uid, 'profile', 'main');
    const existingProfile = await getDoc(profileRef);
    const payload = {
      ownerId: uid,
      displayName: (user.displayName || 'KAREN User').slice(0, CLOUD_LIMITS.MAX_DISPLAY_NAME),
      ...(user.email ? { email: user.email.slice(0, 160) } : {}),
      activeProfile: settings.activeContextProfile,
      dailySpendLimitUsd: Math.min(
        CLOUD_LIMITS.MAX_SPEND_LIMIT_USD,
        Math.max(0, Number(settings.dailySpendLimitUsd) || 1),
      ),
      dailyRequestLimit: Math.min(
        CLOUD_LIMITS.MAX_REQUEST_LIMIT,
        Math.max(1, Math.round(Number(settings.dailyRequestLimit) || 200)),
      ),
      lowBandwidthMode: Boolean(settings.lowBandwidthMode),
      updatedAt: serverTimestamp(),
      ...(existingProfile.exists()
        ? { createdAt: existingProfile.data().createdAt }
        : { createdAt: serverTimestamp() }),
    };
    await setDoc(profileRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }

  // 2. Approved active memories + confirmed deletion propagation (strictly matching firestore.rules)
  let pushedMemories = 0;
  const pushedMemoryIds: string[] = [];
  const confirmedDeletedIds: string[] = [];
  if (!skippedMemorySync) {
    const nowMs = Date.now();
    const memSlice = memories
      .filter((m) => !m.deletedAt && !isMemoryExpired(m, nowMs))
      .slice(0, 60);
    if (memSlice.length > 0) {
      const memPath = `users/${uid}/memories`;
      try {
        const batch = writeBatch(db);
        for (const m of memSlice) {
          const docId = safeDocId(m.id);
          const ref = doc(db, 'users', uid, 'memories', docId);
          const existing = await getDoc(ref);
          const combinedTags = sanitizeTags([m.category, ...(m.tags ?? [])]);
          batch.set(ref, {
            ownerId: uid,
            content: sanitizeMemoryText(m.content),
            category: m.category,
            tags: combinedTags,
            source: m.source === 'approved_proposal' ? 'approved_proposal' : 'manual',
            includeInContext: Boolean(m.includeInContext),
            createdAt: existing.exists() ? existing.data().createdAt : serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          pushedMemories += 1;
          pushedMemoryIds.push(m.id);
        }
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, memPath);
      }
    }

    for (const delId of pendingDeleteIds.slice(0, 40)) {
      await deleteCloudMemory(uid, delId);
      confirmedDeletedIds.push(delId);
    }
  }

  // 3. Saved Notes (college, shopping, general, engineering)
  let pushedNotes = 0;
  const noteSlice = notes.slice(0, 60);
  if (noteSlice.length > 0) {
    const notePath = `users/${uid}/notes`;
    try {
      const batch = writeBatch(db);
      for (const n of noteSlice) {
        const docId = safeDocId(n.id);
        const ref = doc(db, 'users', uid, 'notes', docId);
        const existing = await getDoc(ref);
        const clean = sanitizeNoteFields(n.title, n.content);
        const cat = mapNoteCategory(n.category);
        batch.set(ref, {
          ownerId: uid,
          title: clean.title,
          content: clean.content,
          category: cat,
          tags: sanitizeTags([cat]),
          createdAt: existing.exists() ? existing.data().createdAt : serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        pushedNotes += 1;
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, notePath);
    }
  }

  // 4. Conversation metadata
  let pushedConversations = 0;
  const convSlice = conversations.slice(0, 40);
  if (convSlice.length > 0) {
    const convPath = `users/${uid}/conversations`;
    try {
      const batch = writeBatch(db);
      for (const c of convSlice) {
        const docId = safeDocId(c.id);
        const ref = doc(db, 'users', uid, 'conversations', docId);
        const existing = await getDoc(ref);
        batch.set(ref, {
          ownerId: uid,
          title: (c.title.trim() || 'Conversation').slice(0, CLOUD_LIMITS.MAX_CONV_TITLE),
          messageCount: Math.min(10000, Math.max(0, Math.round(c.messageCount ?? 0))),
          createdAt: existing.exists() ? existing.data().createdAt : serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        pushedConversations += 1;
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, convPath);
    }
  }

  // 5. Sync checkpoint
  const syncPath = `users/${uid}/sync_state/main`;
  const syncedAt = new Date().toISOString();
  try {
    await setDoc(doc(db, 'users', uid, 'sync_state', 'main'), {
      ownerId: uid,
      deviceLabel: deviceLabel.slice(0, 80) || 'Android / Web Client',
      lastSyncedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, syncPath);
  }

  return {
    pushedMemories,
    pushedMemoryIds,
    confirmedDeletedIds,
    pushedNotes,
    pushedConversations,
    skippedMemorySync,
    syncedAt,
  };
}

/**
 * Pulls synced user records from Firestore (bounded queries with ownerId filter matching security rules).
 */
export async function pullCloudRecords(uid: string): Promise<CloudPullResult> {
  let profile: CloudPullResult['profile'] = null;
  let lastSyncedAt: string | null = null;
  const memories: CloudPullResult['memories'] = [];
  const notes: CloudPullResult['notes'] = [];

  try {
    const profSnap = await getDoc(doc(db, 'users', uid, 'profile', 'main'));
    if (profSnap.exists()) {
      const d = profSnap.data();
      profile = {
        activeProfile: d.activeProfile,
        dailySpendLimitUsd: d.dailySpendLimitUsd,
        dailyRequestLimit: d.dailyRequestLimit,
        lowBandwidthMode: d.lowBandwidthMode,
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}/profile/main`);
  }

  try {
    const syncSnap = await getDoc(doc(db, 'users', uid, 'sync_state', 'main'));
    if (syncSnap.exists()) {
      const ts = syncSnap.data().lastSyncedAt;
      if (ts && typeof ts.toDate === 'function') {
        lastSyncedAt = ts.toDate().toISOString();
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}/sync_state/main`);
  }

  try {
    const memQ = query(
      collection(db, 'users', uid, 'memories'),
      orderBy('updatedAt', 'desc'),
      limit(100),
    );
    const snap = await getDocs(memQ);
    for (const d of snap.docs) {
      const data = d.data();
      const ts = data.updatedAt;
      const updatedAt = ts && typeof ts.toDate === 'function' ? ts.toDate().toISOString() : undefined;
      memories.push({
        id: d.id,
        content: String(data.content ?? ''),
        category: (data.category as MemoryCategory) ?? 'context',
        tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
        includeInContext: Boolean(data.includeInContext),
        updatedAt,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${uid}/memories`);
  }

  try {
    const noteQ = query(
      collection(db, 'users', uid, 'notes'),
      orderBy('updatedAt', 'desc'),
      limit(100),
    );
    const snap = await getDocs(noteQ);
    for (const d of snap.docs) {
      const data = d.data();
      notes.push({
        id: d.id,
        title: String(data.title ?? ''),
        content: String(data.content ?? ''),
        category: (data.category as CloudNoteCategory) ?? 'general',
        tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `users/${uid}/notes`);
  }

  return { memories, notes, profile, lastSyncedAt };
}

export async function deleteCloudMemory(uid: string, memoryId: string): Promise<void> {
  const path = `users/${uid}/memories/${safeDocId(memoryId)}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'memories', safeDocId(memoryId)));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteCloudNote(uid: string, noteId: string): Promise<void> {
  const path = `users/${uid}/notes/${safeDocId(noteId)}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'notes', safeDocId(noteId)));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function detectCloudMemoryConflicts(
  localMemories: MemoryItem[],
  cloudMemories: CloudPullResult['memories'],
): CloudMemoryConflict[] {
  const localById = new Map(localMemories.map((m) => [safeDocId(m.id), m]));
  const conflicts: CloudMemoryConflict[] = [];

  for (const cm of cloudMemories) {
    const local = localById.get(safeDocId(cm.id));
    if (!local) continue;
    const resolution = resolveMemoryConflict({ local, cloud: cm });
    if (resolution.conflictDetected) {
      conflicts.push({
        id: local.id,
        localContent: local.content,
        cloudContent: cm.content,
        recommendedWinner: resolution.winner === 'cloud' ? 'cloud' : 'local',
      });
    }
  }
  return conflicts;
}
