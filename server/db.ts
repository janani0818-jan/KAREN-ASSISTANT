import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AllowedModel,
  ApprovedAction,
  ChatMessage,
  ContextProfileId,
  Conversation,
  KarenSettings,
  MemoryCategory,
  MemoryItem,
  MemoryRetentionPolicy,
  MemorySyncStatus,
  NeuralVoiceId,
  NoteItem,
  Priority,
  ReminderItem,
  SystemTelemetry,
  TaskItem,
  ThinkingLevel,
} from '../src/types.ts';

import { normalizeServerBaseUrl } from '../src/lib/hudLogic.ts';
import {
  computeExpiresAt,
  isMemoryExpired,
  nextMemoryVersion,
  sanitizeRetentionPolicy,
} from '../src/lib/memoryManager.ts';
import {
  clampCameraTimeoutMs,
  clampVisionIntervalSec,
  validateCameraUrl,
} from '../src/lib/visionLogic.ts';
import {
  decryptMemoryContent,
  encryptMemoryContent,
  getMemoryEncryptionStatus,
  isEncryptedMemoryPayload,
} from './memoryCrypto.ts';

export { getMemoryEncryptionStatus };

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'karen.db');

export const DEFAULT_SETTINGS: KarenSettings = {
  model: 'gemini-3.5-flash-lite',
  thinkingLevel: 'low',
  responseStyle: 'concise',
  enableSearchGrounding: false,
  enableMemoryContext: true,
  assistantPersonaNote:
    'Lead with the exact answer, reason analytically, keep spoken replies crisp and natural, and expand in depth when requested.',
  voiceName: '',
  neuralVoice: 'Kore',
  useNeuralTts: true,
  voiceRate: 1.02,
  voicePitch: 1.0,
  autoSpeak: true,
  autoSendOnSilence: true,
  sttLanguage: 'en-US',
  wakeWordEnabled: false,
  wakePhrase: 'hey karen',
  confirmActions: true,
  cameraUrl: '',
  cameraTimeoutMs: 5000,
  visionModel: 'gemini-3.5-flash-lite',
  visionIntervalSec: 8,
  visionAutoSpeak: true,
  hudServerUrl: '',
  hudIntervalSec: 4,
  hudHideSensitiveNotifications: true,
  activeContextProfile: 'default',
  lowBandwidthMode: false,
  dailyRequestLimit: 250,
  dailySpendLimitUsd: 1.0,
  memorySyncEnabled: true,
  defaultMemoryRetention: 'permanent',
  proactiveSuggestionsEnabled: true,
  proactiveNotificationsEnabled: false,
  proactiveRemindersEnabled: true,
  proactiveProjectAssistEnabled: true,
  proactiveMemoryRetrievalEnabled: true,
};

export const TARGET_HARDWARE_PROFILE = {
  laptop: 'Dell Inspiron 14',
  os: 'Windows 11',
  processor: 'Qualcomm Snapdragon X Plus (X1P-42-100)',
  ram: '16 GB',
  architecture: 'Windows ARM64',
};

let dbInstance: DatabaseSync | null = null;

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      category TEXT NOT NULL,
      include_in_context INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'medium',
      due_date TEXT,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      remind_at TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium',
      dismissed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approved_actions (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      kind TEXT NOT NULL,
      target TEXT NOT NULL,
      command_hint TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      requires_confirmation INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memory_tombstones (
      id TEXT PRIMARY KEY,
      deleted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memory_embeddings (
      memory_id TEXT PRIMARY KEY,
      memory_version INTEGER NOT NULL,
      embedding_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (memory_id) REFERENCES memories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      digest TEXT NOT NULL,
      through_created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );
  `);

  runSafeMigrations(db);

  dbInstance = db;
  seedInitialData(db);
  return db;
}

function runSafeMigrations(db: DatabaseSync): void {
  const ensureColumn = (table: string, col: string, defSql: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${defSql};`);
    }
  };

  ensureColumn('memories', 'retention_policy', "TEXT NOT NULL DEFAULT 'permanent'");
  ensureColumn('memories', 'expires_at', 'TEXT');
  ensureColumn('memories', 'version', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('memories', 'sync_status', "TEXT NOT NULL DEFAULT 'pending_sync'");
  ensureColumn('memories', 'deleted_at', 'TEXT');
  ensureColumn('memories', 'encrypted', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('memories', 'tags_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('conversations', 'context_reset_at', 'TEXT');
}

function seedInitialData(db: DatabaseSync): void {
  const existingSettings = db.prepare('SELECT COUNT(*) as count FROM settings WHERE key = ?').get('config') as { count: number };
  if (existingSettings.count === 0) {
    const insertSetting = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    insertSetting.run('config', JSON.stringify(DEFAULT_SETTINGS));
    insertSetting.run('migrated_v2_fast_voice', '1');
  } else {
    // One-time migration away from slow gemini-helium default toward fast voice-first defaults
    const migrated = db.prepare('SELECT value FROM settings WHERE key = ?').get('migrated_v2_fast_voice') as
      | { value: string }
      | undefined;
    if (!migrated) {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('config') as
        | { value: string }
        | undefined;
      let parsed: Partial<KarenSettings> = {};
      if (row) {
        try {
          parsed = JSON.parse(row.value) as Partial<KarenSettings>;
        } catch {
          parsed = {};
        }
      }
      const next: KarenSettings = {
        ...DEFAULT_SETTINGS,
        ...parsed,
        model: 'gemini-3.5-flash-lite',
        thinkingLevel: parsed.thinkingLevel === 'minimal' ? 'minimal' : 'low',
        enableSearchGrounding: false,
        neuralVoice: parsed.neuralVoice ?? 'Kore',
        useNeuralTts: true,
        autoSendOnSilence: true,
      };
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('config', JSON.stringify(next));
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('migrated_v2_fast_voice', '1');
    }
  }

  const today = new Date();
  const todayDateStr = today.toISOString().slice(0, 10);
  const inTwoHours = new Date(today.getTime() + 2 * 3600 * 1000).toISOString();
  const tomorrowNine = new Date(today.getTime() + 24 * 3600 * 1000);
  tomorrowNine.setHours(9, 0, 0, 0);

  const memCount = db.prepare('SELECT COUNT(*) as count FROM memories').get() as { count: number };
  if (memCount.count === 0) {
    const ts = nowIso();
    const insertMem = db.prepare(
      'INSERT INTO memories (id, content, category, include_in_context, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    insertMem.run(
      makeId('mem'),
      'Primary workstation is a Dell Inspiron 14 running Windows 11 ARM64 on Snapdragon X Plus (16 GB RAM).',
      'personal',
      1,
      'manual',
      ts,
      ts,
    );
    insertMem.run(
      makeId('mem'),
      'Long-term roadmap: Phase 1 laptop assistant, Phase 2 Android Wi-Fi camera stream, Phases 8-9 custom smart glasses HUD.',
      'project',
      1,
      'manual',
      ts,
      ts,
    );
    insertMem.run(
      makeId('mem'),
      'Prefer concise, calm, analytical responses by default, expanding into deeper engineering detail when asked.',
      'preference',
      1,
      'manual',
      ts,
      ts,
    );
  }

  const taskCount = db.prepare('SELECT COUNT(*) as count FROM tasks').get() as { count: number };
  if (taskCount.count === 0) {
    const ts = nowIso();
    const insertTask = db.prepare(
      'INSERT INTO tasks (id, title, notes, priority, due_date, completed, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insertTask.run(
      makeId('tsk'),
      'Test microphone input and female TTS voice speed',
      'Open Voice settings and confirm your preferred English voice responds smoothly.',
      'high',
      todayDateStr,
      0,
      ts,
      ts,
    );
    insertTask.run(
      makeId('tsk'),
      'Review approved desktop actions allowlist',
      'Add any additional engineering docs or repositories you open daily.',
      'medium',
      todayDateStr,
      0,
      ts,
      ts,
    );
    insertTask.run(
      makeId('tsk'),
      'Download Windows ARM64 Python setup spec',
      'Export the companion checklist from Settings > System & Roadmap when preparing the native desktop build.',
      'low',
      null,
      0,
      ts,
      ts,
    );
  }

  const remCount = db.prepare('SELECT COUNT(*) as count FROM reminders').get() as { count: number };
  if (remCount.count === 0) {
    const ts = nowIso();
    const insertRem = db.prepare(
      'INSERT INTO reminders (id, title, remind_at, priority, dismissed, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insertRem.run(makeId('rem'), 'Check Phase 1 completion checklist', inTwoHours, 'medium', 0, ts);
    insertRem.run(makeId('rem'), 'Outline Phase 2 Android camera stream protocol', tomorrowNine.toISOString(), 'low', 0, ts);
  }

  const noteCount = db.prepare('SELECT COUNT(*) as count FROM notes').get() as { count: number };
  if (noteCount.count === 0) {
    const ts = nowIso();
    const insertNote = db.prepare(
      'INSERT INTO notes (id, title, content, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insertNote.run(
      makeId('note'),
      'Phase 2 Camera Integration Notes',
      'Plan local Wi-Fi MJPEG or WebRTC stream from Android companion app so KAREN vision module can consume frames without locking to a single vendor.',
      'Architecture',
      ts,
      ts,
    );
    insertNote.run(
      makeId('note'),
      'Windows ARM64 Dependency Guidelines',
      'Verify native ARM64 wheels before installing Python audio/GUI packages on Snapdragon X Plus. Prefer PySide6, standard sqlite3, and REST clients over heavy x64-only runtimes.',
      'Engineering',
      ts,
      ts,
    );
  }

  const actionCount = db.prepare('SELECT COUNT(*) as count FROM approved_actions').get() as { count: number };
  if (actionCount.count === 0) {
    const ts = nowIso();
    const insertAction = db.prepare(
      'INSERT INTO approved_actions (id, label, kind, target, command_hint, description, requires_confirmation, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    insertAction.run(
      makeId('act'),
      'GitHub',
      'website',
      'https://github.com',
      '',
      'Open repositories and version control workspace.',
      1,
      1,
      ts,
    );
    insertAction.run(
      makeId('act'),
      'Google Scholar',
      'website',
      'https://scholar.google.com',
      '',
      'Research engineering papers and computer vision references.',
      1,
      1,
      ts,
    );
    insertAction.run(
      makeId('act'),
      'MDN Web Docs',
      'website',
      'https://developer.mozilla.org',
      '',
      'Reference documentation for Web Speech and browser APIs.',
      1,
      1,
      ts,
    );
    insertAction.run(
      makeId('act'),
      'Visual Studio Code',
      'desktop_app',
      'vscode://',
      'code .',
      'Launch VS Code on Windows 11 ARM64.',
      1,
      1,
      ts,
    );
    insertAction.run(
      makeId('act'),
      'Windows Terminal',
      'desktop_app',
      'wt',
      'wt.exe',
      'Open PowerShell inside Windows Terminal (copyable launcher command).',
      1,
      1,
      ts,
    );
    insertAction.run(
      makeId('act'),
      'Calculator',
      'desktop_app',
      'calculator://',
      'calc.exe',
      'Open Windows Calculator app.',
      1,
      1,
      ts,
    );
  }

  const convCount = db.prepare('SELECT COUNT(*) as count FROM conversations').get() as { count: number };
  if (convCount.count === 0) {
    const convId = makeId('conv');
    const ts = nowIso();
    db.prepare('INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
      convId,
      'Phase 1 Welcome',
      ts,
      ts,
    );
    db.prepare(
      'INSERT INTO messages (id, conversation_id, role, content, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(
      makeId('msg'),
      convId,
      'assistant',
      'KAREN Phase 1 is online and connected to your local SQLite memory store. I can answer follow-up questions with context, manage your tasks, notes, and reminders, propose memories for your approval, and prepare safe approved actions for confirmation. How would you like to begin?',
      JSON.stringify({}),
      ts,
    );
  }
}

export function getSettings(): KarenSettings {
  const db = getDb();
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('config') as { value: string } | undefined;
  if (!row) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(row.value) as Partial<KarenSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function updateSettings(patch: Partial<KarenSettings>): KarenSettings {
  const current = getSettings();
  const validModels: AllowedModel[] = ['gemini-helium', 'gemini-3.5-flash-lite'];
  const validThinking: ThinkingLevel[] = ['minimal', 'low', 'medium', 'high'];
  const validStyles = ['concise', 'balanced', 'detailed'] as const;
  const validVoices: NeuralVoiceId[] = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'];

  const next: KarenSettings = {
    model: patch.model && validModels.includes(patch.model) ? patch.model : current.model,
    thinkingLevel:
      patch.thinkingLevel && validThinking.includes(patch.thinkingLevel)
        ? patch.thinkingLevel
        : current.thinkingLevel,
    responseStyle:
      patch.responseStyle && validStyles.includes(patch.responseStyle)
        ? patch.responseStyle
        : current.responseStyle,
    enableSearchGrounding:
      typeof patch.enableSearchGrounding === 'boolean'
        ? patch.enableSearchGrounding
        : current.enableSearchGrounding,
    enableMemoryContext:
      typeof patch.enableMemoryContext === 'boolean'
        ? patch.enableMemoryContext
        : current.enableMemoryContext,
    assistantPersonaNote:
      typeof patch.assistantPersonaNote === 'string'
        ? patch.assistantPersonaNote.slice(0, 600)
        : current.assistantPersonaNote,
    voiceName: typeof patch.voiceName === 'string' ? patch.voiceName.slice(0, 160) : current.voiceName,
    neuralVoice:
      patch.neuralVoice && validVoices.includes(patch.neuralVoice)
        ? patch.neuralVoice
        : current.neuralVoice,
    useNeuralTts:
      typeof patch.useNeuralTts === 'boolean' ? patch.useNeuralTts : current.useNeuralTts,
    voiceRate:
      typeof patch.voiceRate === 'number' && Number.isFinite(patch.voiceRate)
        ? Math.min(1.8, Math.max(0.6, patch.voiceRate))
        : current.voiceRate,
    voicePitch:
      typeof patch.voicePitch === 'number' && Number.isFinite(patch.voicePitch)
        ? Math.min(1.5, Math.max(0.7, patch.voicePitch))
        : current.voicePitch,
    autoSpeak: typeof patch.autoSpeak === 'boolean' ? patch.autoSpeak : current.autoSpeak,
    autoSendOnSilence:
      typeof patch.autoSendOnSilence === 'boolean'
        ? patch.autoSendOnSilence
        : current.autoSendOnSilence,
    sttLanguage:
      typeof patch.sttLanguage === 'string' && patch.sttLanguage.trim()
        ? patch.sttLanguage.trim().slice(0, 20)
        : current.sttLanguage,
    wakeWordEnabled:
      typeof patch.wakeWordEnabled === 'boolean' ? patch.wakeWordEnabled : current.wakeWordEnabled,
    wakePhrase:
      typeof patch.wakePhrase === 'string' && patch.wakePhrase.trim()
        ? patch.wakePhrase.trim().toLowerCase().slice(0, 40)
        : current.wakePhrase,
    confirmActions:
      typeof patch.confirmActions === 'boolean' ? patch.confirmActions : current.confirmActions,
    cameraUrl: (() => {
      if (typeof patch.cameraUrl !== 'string') return current.cameraUrl;
      const trimmed = patch.cameraUrl.trim();
      if (!trimmed) return '';
      const check = validateCameraUrl(trimmed);
      if (!check.valid || !check.normalized) {
        throw new Error(check.error ?? 'Invalid camera URL.');
      }
      return check.normalized;
    })(),
    cameraTimeoutMs:
      typeof patch.cameraTimeoutMs === 'number'
        ? clampCameraTimeoutMs(patch.cameraTimeoutMs)
        : current.cameraTimeoutMs,
    visionModel:
      patch.visionModel && validModels.includes(patch.visionModel)
        ? patch.visionModel
        : current.visionModel,
    visionIntervalSec:
      typeof patch.visionIntervalSec === 'number'
        ? clampVisionIntervalSec(patch.visionIntervalSec)
        : current.visionIntervalSec,
    visionAutoSpeak:
      typeof patch.visionAutoSpeak === 'boolean' ? patch.visionAutoSpeak : current.visionAutoSpeak,
    hudServerUrl: (() => {
      if (typeof patch.hudServerUrl !== 'string') return current.hudServerUrl;
      const check = normalizeServerBaseUrl(patch.hudServerUrl);
      if (!check.valid) {
        throw new Error(check.error ?? 'Invalid HUD server URL.');
      }
      return check.normalized;
    })(),
    hudIntervalSec:
      typeof patch.hudIntervalSec === 'number' && Number.isFinite(patch.hudIntervalSec)
        ? Math.min(30, Math.max(2, Math.round(patch.hudIntervalSec)))
        : current.hudIntervalSec,
    hudHideSensitiveNotifications:
      typeof patch.hudHideSensitiveNotifications === 'boolean'
        ? patch.hudHideSensitiveNotifications
        : current.hudHideSensitiveNotifications,
    activeContextProfile: (() => {
      const valid: ContextProfileId[] = ['default', 'college', 'supermarket', 'outdoor', 'library'];
      return patch.activeContextProfile && valid.includes(patch.activeContextProfile)
        ? patch.activeContextProfile
        : current.activeContextProfile;
    })(),
    lowBandwidthMode:
      typeof patch.lowBandwidthMode === 'boolean' ? patch.lowBandwidthMode : current.lowBandwidthMode,
    dailyRequestLimit:
      typeof patch.dailyRequestLimit === 'number' && Number.isFinite(patch.dailyRequestLimit)
        ? Math.min(10000, Math.max(1, Math.round(patch.dailyRequestLimit)))
        : current.dailyRequestLimit,
    dailySpendLimitUsd:
      typeof patch.dailySpendLimitUsd === 'number' && Number.isFinite(patch.dailySpendLimitUsd)
        ? Math.min(500, Math.max(0, Number(patch.dailySpendLimitUsd.toFixed(2))))
        : current.dailySpendLimitUsd,
    memorySyncEnabled:
      typeof patch.memorySyncEnabled === 'boolean'
        ? patch.memorySyncEnabled
        : current.memorySyncEnabled,
    defaultMemoryRetention:
      patch.defaultMemoryRetention !== undefined
        ? sanitizeRetentionPolicy(patch.defaultMemoryRetention)
        : sanitizeRetentionPolicy(current.defaultMemoryRetention),
    proactiveSuggestionsEnabled:
      typeof patch.proactiveSuggestionsEnabled === 'boolean'
        ? patch.proactiveSuggestionsEnabled
        : current.proactiveSuggestionsEnabled,
    proactiveNotificationsEnabled:
      typeof patch.proactiveNotificationsEnabled === 'boolean'
        ? patch.proactiveNotificationsEnabled
        : current.proactiveNotificationsEnabled,
    proactiveRemindersEnabled:
      typeof patch.proactiveRemindersEnabled === 'boolean'
        ? patch.proactiveRemindersEnabled
        : current.proactiveRemindersEnabled,
    proactiveProjectAssistEnabled:
      typeof patch.proactiveProjectAssistEnabled === 'boolean'
        ? patch.proactiveProjectAssistEnabled
        : current.proactiveProjectAssistEnabled,
    proactiveMemoryRetrievalEnabled:
      typeof patch.proactiveMemoryRetrievalEnabled === 'boolean'
        ? patch.proactiveMemoryRetrievalEnabled
        : current.proactiveMemoryRetrievalEnabled,
  };

  getDb()
    .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    .run('config', JSON.stringify(next));
  return next;
}

export function getServerKeyValue(key: string): string | null {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setServerKeyValue(key: string, value: string): void {
  getDb()
    .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    .run(key, value);
}

export function getCounts() {
  const db = getDb();
  const conversations = (db.prepare('SELECT COUNT(*) as c FROM conversations').get() as { c: number }).c;
  const memories = (db.prepare('SELECT COUNT(*) as c FROM memories').get() as { c: number }).c;
  const openTasks = (db.prepare('SELECT COUNT(*) as c FROM tasks WHERE completed = 0').get() as { c: number }).c;
  const activeReminders = (
    db.prepare('SELECT COUNT(*) as c FROM reminders WHERE dismissed = 0').get() as { c: number }
  ).c;
  const notes = (db.prepare('SELECT COUNT(*) as c FROM notes').get() as { c: number }).c;
  const approvedActions = (
    db.prepare('SELECT COUNT(*) as c FROM approved_actions WHERE enabled = 1').get() as { c: number }
  ).c;
  return { conversations, memories, openTasks, activeReminders, notes, approvedActions };
}

export function getSystemTelemetry(): SystemTelemetry {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const totalGb = Number((totalBytes / 1024 ** 3).toFixed(1));
  const freeGb = Number((freeBytes / 1024 ** 3).toFixed(1));
  const usedPct = totalBytes > 0 ? Math.round(((totalBytes - freeBytes) / totalBytes) * 100) : 0;
  const cpus = os.cpus();
  let dbSizeKb = 0;
  try {
    dbSizeKb = Math.round(fs.statSync(DB_PATH).size / 1024);
  } catch {
    dbSizeKb = 0;
  }
  return {
    platform: os.platform(),
    osType: os.type(),
    osRelease: os.release(),
    arch: os.arch(),
    hostname: os.hostname(),
    cpuModel: cpus[0]?.model || 'Unknown CPU',
    cpuCores: cpus.length,
    totalMemoryGb: totalGb,
    freeMemoryGb: freeGb,
    usedMemoryPercent: usedPct,
    uptimeSeconds: os.uptime(),
    nodeVersion: process.version,
    databasePath: 'data/karen.db',
    databaseSizeKb: dbSizeKb,
    timestamp: nowIso(),
  };
}

// Conversations & Messages
export function listConversations(): Conversation[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.id, c.title, c.created_at, c.updated_at,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) as message_count
       FROM conversations c
       ORDER BY c.updated_at DESC`,
    )
    .all() as Array<{
    id: string;
    title: string;
    created_at: string;
    updated_at: string;
    message_count: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    messageCount: r.message_count,
  }));
}

export function createConversation(title = 'New conversation'): Conversation {
  const db = getDb();
  const id = makeId('conv');
  const ts = nowIso();
  const cleanTitle = title.trim().slice(0, 80) || 'New conversation';
  db.prepare('INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
    id,
    cleanTitle,
    ts,
    ts,
  );
  return { id, title: cleanTitle, createdAt: ts, updatedAt: ts, messageCount: 0 };
}

export function getConversation(id: string): Conversation | null {
  const row = getDb()
    .prepare('SELECT id, title, created_at, updated_at FROM conversations WHERE id = ?')
    .get(id) as { id: string; title: string; created_at: string; updated_at: string } | undefined;
  if (!row) return null;
  return { id: row.id, title: row.title, createdAt: row.created_at, updatedAt: row.updated_at };
}

export function renameConversation(id: string, title: string): Conversation | null {
  const cleanTitle = title.trim().slice(0, 80);
  if (!cleanTitle) return null;
  const ts = nowIso();
  const info = getDb()
    .prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?')
    .run(cleanTitle, ts, id);
  if (info.changes === 0) return null;
  return getConversation(id);
}

export function deleteConversation(id: string): boolean {
  const info = getDb().prepare('DELETE FROM conversations WHERE id = ?').run(id);
  return info.changes > 0;
}

export function clearAllConversations(): void {
  const db = getDb();
  db.exec('DELETE FROM messages; DELETE FROM conversations;');
}

export function resetConversationContext(id: string): string | null {
  const ts = nowIso();
  const db = getDb();
  const info = db
    .prepare('UPDATE conversations SET context_reset_at = ?, updated_at = ? WHERE id = ?')
    .run(ts, ts, id);
  if (info.changes > 0) {
    db.prepare('DELETE FROM conversation_summaries WHERE conversation_id = ?').run(id);
  }
  return info.changes > 0 ? ts : null;
}

export interface ConversationSummary {
  digest: string;
  throughCreatedAt: string;
}

export function getConversationSummary(conversationId: string): ConversationSummary | null {
  const row = getDb()
    .prepare('SELECT digest, through_created_at FROM conversation_summaries WHERE conversation_id = ?')
    .get(conversationId) as { digest: string; through_created_at: string } | undefined;
  return row ? { digest: row.digest, throughCreatedAt: row.through_created_at } : null;
}

export function saveConversationSummary(
  conversationId: string,
  digest: string,
  throughCreatedAt: string,
): void {
  getDb()
    .prepare(
      `INSERT INTO conversation_summaries (conversation_id, digest, through_created_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(conversation_id) DO UPDATE SET
         digest = excluded.digest,
         through_created_at = excluded.through_created_at,
         updated_at = excluded.updated_at`,
    )
    .run(conversationId, digest.slice(-2400), throughCreatedAt, nowIso());
}

export function getConversationContextResetAt(id: string): string | null {
  const row = getDb()
    .prepare('SELECT context_reset_at FROM conversations WHERE id = ?')
    .get(id) as { context_reset_at: string | null } | undefined;
  return row?.context_reset_at ?? null;
}

export function listMessages(conversationId: string): ChatMessage[] {
  const rows = getDb()
    .prepare(
      'SELECT id, conversation_id, role, content, metadata_json, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC',
    )
    .all(conversationId) as Array<{
    id: string;
    conversation_id: string;
    role: 'user' | 'assistant';
    content: string;
    metadata_json: string | null;
    created_at: string;
  }>;

  return rows.map((r) => {
    let meta: Partial<ChatMessage> = {};
    if (r.metadata_json) {
      try {
        meta = JSON.parse(r.metadata_json);
      } catch {
        meta = {};
      }
    }
    return {
      id: r.id,
      conversationId: r.conversation_id,
      role: r.role,
      content: r.content,
      createdAt: r.created_at,
      citations: meta.citations,
      toolsUsed: meta.toolsUsed,
      memoryProposals: meta.memoryProposals,
      actionProposals: meta.actionProposals,
      error: meta.error,
    };
  });
}

export function addMessage(
  conversationId: string,
  role: 'user' | 'assistant',
  content: string,
  metadata?: Pick<ChatMessage, 'citations' | 'toolsUsed' | 'memoryProposals' | 'actionProposals' | 'error'>,
): ChatMessage {
  const db = getDb();
  const id = makeId('msg');
  const ts = nowIso();
  db.prepare(
    'INSERT INTO messages (id, conversation_id, role, content, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, conversationId, role, content, JSON.stringify(metadata ?? {}), ts);
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(ts, conversationId);
  return {
    id,
    conversationId,
    role,
    content,
    createdAt: ts,
    ...metadata,
  };
}

export function updateMessageMetadata(
  messageId: string,
  metadata: Pick<ChatMessage, 'citations' | 'toolsUsed' | 'memoryProposals' | 'actionProposals' | 'error'>,
): boolean {
  const info = getDb()
    .prepare('UPDATE messages SET metadata_json = ? WHERE id = ?')
    .run(JSON.stringify(metadata), messageId);
  return info.changes > 0;
}

// Memories (Phase 3.2D Hybrid Memory Engine)
interface MemoryRow {
  id: string;
  content: string;
  category: MemoryCategory;
  include_in_context: number;
  source: 'manual' | 'approved_proposal';
  created_at: string;
  updated_at: string;
  retention_policy?: string;
  expires_at?: string | null;
  version?: number;
  sync_status?: string;
  deleted_at?: string | null;
  encrypted?: number;
  tags_json?: string;
}

function mapMemoryRow(r: MemoryRow): MemoryItem {
  const dec = decryptMemoryContent(r.content);
  let tags: string[] = [];
  if (r.tags_json) {
    try {
      const parsed = JSON.parse(r.tags_json);
      if (Array.isArray(parsed)) {
        tags = parsed.map((t) => String(t).trim()).filter(Boolean).slice(0, 8);
      }
    } catch {
      tags = [];
    }
  }
  const syncStatusRaw = (r.sync_status ?? 'pending_sync') as MemorySyncStatus;
  const validSyncStatuses: MemorySyncStatus[] = [
    'local_only',
    'pending_sync',
    'synced',
    'conflict',
    'pending_delete',
  ];
  return {
    id: r.id,
    content: dec.plaintext,
    category: r.category,
    includeInContext: Boolean(r.include_in_context),
    source: r.source,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    tags,
    retentionPolicy: sanitizeRetentionPolicy(r.retention_policy),
    expiresAt: r.expires_at ?? null,
    version: typeof r.version === 'number' && r.version >= 1 ? r.version : 1,
    syncStatus: validSyncStatuses.includes(syncStatusRaw) ? syncStatusRaw : 'pending_sync',
    deletedAt: r.deleted_at ?? null,
    encrypted: Boolean(r.encrypted) || isEncryptedMemoryPayload(r.content),
  };
}

export function listMemories(): MemoryItem[] {
  const rows = getDb()
    .prepare(
      `SELECT id, content, category, include_in_context, source, created_at, updated_at,
              retention_policy, expires_at, version, sync_status, deleted_at, encrypted, tags_json
       FROM memories
       WHERE deleted_at IS NULL
       ORDER BY updated_at DESC`,
    )
    .all() as unknown as MemoryRow[];
  return rows.map(mapMemoryRow);
}

export function listActiveContextMemories(nowMs: number = Date.now()): MemoryItem[] {
  return listMemories().filter(
    (m) => m.includeInContext && !m.deletedAt && !isMemoryExpired(m, nowMs),
  );
}

export function getMemoryEmbedding(memoryId: string): { memoryVersion: number; values: number[] } | null {
  const row = getDb()
    .prepare('SELECT memory_version, embedding_json FROM memory_embeddings WHERE memory_id = ?')
    .get(memoryId) as { memory_version: number; embedding_json: string } | undefined;
  if (!row) return null;

  try {
    const decrypted = decryptMemoryContent(row.embedding_json);
    if (!decrypted.ok) return null;
    const values: unknown = JSON.parse(decrypted.plaintext);
    if (!Array.isArray(values) || !values.every((value) => typeof value === 'number' && Number.isFinite(value))) {
      return null;
    }
    return { memoryVersion: row.memory_version, values };
  } catch {
    return null;
  }
}

export function saveMemoryEmbedding(memoryId: string, memoryVersion: number, values: number[]): void {
  const encrypted = encryptMemoryContent(JSON.stringify(values));
  getDb()
    .prepare(
      `INSERT INTO memory_embeddings (memory_id, memory_version, embedding_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(memory_id) DO UPDATE SET
         memory_version = excluded.memory_version,
         embedding_json = excluded.embedding_json,
         updated_at = excluded.updated_at`,
    )
    .run(memoryId, memoryVersion, encrypted.stored, nowIso());
}

export function searchConversationMessages(query: string, limit = 10): Array<{
  conversationId: string;
  conversationTitle: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}> {
  const cleanQuery = query.trim().slice(0, 200);
  if (!cleanQuery) return [];
  const rows = getDb()
    .prepare(
      `SELECT m.conversation_id, c.title, m.role, m.content, m.created_at
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE instr(lower(m.content), lower(?)) > 0
         AND m.role IN ('user', 'assistant')
       ORDER BY m.created_at DESC
       LIMIT ?`,
    )
    .all(cleanQuery, Math.max(1, Math.min(20, Math.floor(limit)))) as Array<{
    conversation_id: string;
    title: string;
    role: 'user' | 'assistant';
    content: string;
    created_at: string;
  }>;
  return rows.map((row) => ({
    conversationId: row.conversation_id,
    conversationTitle: row.title,
    role: row.role,
    content: row.content.slice(0, 600),
    createdAt: row.created_at,
  }));
}

export function getMemoryById(id: string): MemoryItem | null {
  const row = getDb()
    .prepare(
      `SELECT id, content, category, include_in_context, source, created_at, updated_at,
              retention_policy, expires_at, version, sync_status, deleted_at, encrypted, tags_json
       FROM memories
       WHERE id = ? AND deleted_at IS NULL`,
    )
    .get(id) as unknown as MemoryRow | undefined;
  return row ? mapMemoryRow(row) : null;
}

export function findDuplicateMemory(content: string): MemoryItem | null {
  const normalized = content.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return null;
  const rows = listMemories();
  return (
    rows.find((m) => m.content.trim().toLowerCase().replace(/\s+/g, ' ') === normalized) ?? null
  );
}

export function createMemory(
  content: string,
  category: MemoryCategory = 'context',
  source: 'manual' | 'approved_proposal' = 'manual',
  options?: {
    retentionPolicy?: MemoryRetentionPolicy;
    tags?: string[];
    includeInContext?: boolean;
  },
): MemoryItem {
  const id = makeId('mem');
  const ts = nowIso();
  const cleanContent = content.trim();
  const settings = getSettings();
  const retentionPolicy = sanitizeRetentionPolicy(
    options?.retentionPolicy ?? settings.defaultMemoryRetention,
  );
  const expiresAt = computeExpiresAt(retentionPolicy, ts);
  const tags = Array.isArray(options?.tags)
    ? options.tags.map((t) => t.trim().slice(0, 24)).filter(Boolean).slice(0, 8)
    : [];
  const includeInContext = options?.includeInContext !== false;
  const enc = encryptMemoryContent(cleanContent);
  const syncStatus: MemorySyncStatus = settings.memorySyncEnabled ? 'pending_sync' : 'local_only';

  getDb()
    .prepare(
      `INSERT INTO memories (
        id, content, category, include_in_context, source, created_at, updated_at,
        retention_policy, expires_at, version, sync_status, deleted_at, encrypted, tags_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, ?, ?)`,
    )
    .run(
      id,
      enc.stored,
      category,
      includeInContext ? 1 : 0,
      source,
      ts,
      ts,
      retentionPolicy,
      expiresAt,
      syncStatus,
      enc.encrypted ? 1 : 0,
      JSON.stringify(tags),
    );

  return {
    id,
    content: cleanContent,
    category,
    includeInContext,
    source,
    createdAt: ts,
    updatedAt: ts,
    tags,
    retentionPolicy,
    expiresAt,
    version: 1,
    syncStatus,
    deletedAt: null,
    encrypted: enc.encrypted,
  };
}

export function updateMemory(
  id: string,
  patch: Partial<
    Pick<
      MemoryItem,
      'content' | 'category' | 'includeInContext' | 'retentionPolicy' | 'tags' | 'syncStatus'
    >
  >,
): MemoryItem | null {
  const db = getDb();
  const existingRow = db
    .prepare(
      `SELECT id, content, category, include_in_context, source, created_at, updated_at,
              retention_policy, expires_at, version, sync_status, deleted_at, encrypted, tags_json
       FROM memories
       WHERE id = ? AND deleted_at IS NULL`,
    )
    .get(id) as unknown as MemoryRow | undefined;
  if (!existingRow) return null;

  const existing = mapMemoryRow(existingRow);

  const validCategories: MemoryCategory[] = [
    'preference',
    'project',
    'personal',
    'context',
    'visual_observation',
    'college_note',
    'shopping_note',
  ];
  const content =
    typeof patch.content === 'string' && patch.content.trim()
      ? patch.content.trim()
      : existing.content;
  const category =
    patch.category && validCategories.includes(patch.category)
      ? patch.category
      : existing.category;
  const includeInContext =
    typeof patch.includeInContext === 'boolean'
      ? patch.includeInContext
      : existing.includeInContext;
  const retentionPolicy =
    patch.retentionPolicy !== undefined
      ? sanitizeRetentionPolicy(patch.retentionPolicy)
      : (existing.retentionPolicy ?? 'permanent');
  const tags = Array.isArray(patch.tags)
    ? patch.tags.map((t) => t.trim().slice(0, 24)).filter(Boolean).slice(0, 8)
    : (existing.tags ?? []);

  const ts = nowIso();
  const expiresAt =
    patch.retentionPolicy !== undefined
      ? computeExpiresAt(retentionPolicy, ts)
      : (existing.expiresAt ?? null);
  const enc = encryptMemoryContent(content);
  const nextVersion = nextMemoryVersion(existing.version);
  const settings = getSettings();
  const nextSyncStatus: MemorySyncStatus =
    patch.syncStatus ??
    (settings.memorySyncEnabled ? 'pending_sync' : (existing.syncStatus ?? 'local_only'));

  db.prepare(
    `UPDATE memories
     SET content = ?, category = ?, include_in_context = ?, updated_at = ?,
         retention_policy = ?, expires_at = ?, version = ?, sync_status = ?,
         encrypted = ?, tags_json = ?
     WHERE id = ?`,
  ).run(
    enc.stored,
    category,
    includeInContext ? 1 : 0,
    ts,
    retentionPolicy,
    expiresAt,
    nextVersion,
    nextSyncStatus,
    enc.encrypted ? 1 : 0,
    JSON.stringify(tags),
    id,
  );

  return {
    id,
    content,
    category,
    includeInContext,
    source: existing.source,
    createdAt: existing.createdAt,
    updatedAt: ts,
    tags,
    retentionPolicy,
    expiresAt,
    version: nextVersion,
    syncStatus: nextSyncStatus,
    deletedAt: null,
    encrypted: enc.encrypted,
  };
}

export function deleteMemory(id: string): { deleted: boolean; previousSyncStatus?: MemorySyncStatus } {
  const db = getDb();
  const row = db
    .prepare('SELECT id, sync_status FROM memories WHERE id = ?')
    .get(id) as { id: string; sync_status?: string } | undefined;
  if (!row) return { deleted: false };

  const previousSyncStatus = (row.sync_status ?? 'pending_sync') as MemorySyncStatus;
  const info = db.prepare('DELETE FROM memories WHERE id = ?').run(id);
  if (info.changes > 0 && previousSyncStatus !== 'local_only') {
    db.prepare('INSERT OR REPLACE INTO memory_tombstones (id, deleted_at) VALUES (?, ?)').run(
      id,
      nowIso(),
    );
  }
  return { deleted: info.changes > 0, previousSyncStatus };
}

export function clearMemoriesByCategory(category: MemoryCategory): {
  deletedCount: number;
  tombstonedIds: string[];
} {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, sync_status FROM memories WHERE category = ?')
    .all(category) as Array<{ id: string; sync_status?: string }>;
  const tombstonedIds: string[] = [];
  const ts = nowIso();
  const insertTombstone = db.prepare(
    'INSERT OR REPLACE INTO memory_tombstones (id, deleted_at) VALUES (?, ?)',
  );
  for (const r of rows) {
    if ((r.sync_status ?? 'pending_sync') !== 'local_only') {
      insertTombstone.run(r.id, ts);
      tombstonedIds.push(r.id);
    }
  }
  const info = db.prepare('DELETE FROM memories WHERE category = ?').run(category);
  return { deletedCount: Number(info.changes), tombstonedIds };
}

export function clearAllMemories(): { deletedCount: number; tombstonedIds: string[] } {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, sync_status FROM memories')
    .all() as Array<{ id: string; sync_status?: string }>;
  const tombstonedIds: string[] = [];
  const ts = nowIso();
  const insertTombstone = db.prepare(
    'INSERT OR REPLACE INTO memory_tombstones (id, deleted_at) VALUES (?, ?)',
  );
  for (const r of rows) {
    if ((r.sync_status ?? 'pending_sync') !== 'local_only') {
      insertTombstone.run(r.id, ts);
      tombstonedIds.push(r.id);
    }
  }
  const info = db.prepare('DELETE FROM memories').run();
  return { deletedCount: Number(info.changes), tombstonedIds };
}

export function listPendingTombstones(): Array<{ id: string; deletedAt: string }> {
  const rows = getDb()
    .prepare('SELECT id, deleted_at FROM memory_tombstones ORDER BY deleted_at ASC')
    .all() as Array<{ id: string; deleted_at: string }>;
  return rows.map((r) => ({ id: r.id, deletedAt: r.deleted_at }));
}

export function confirmTombstoneSynced(id: string): boolean {
  return getDb().prepare('DELETE FROM memory_tombstones WHERE id = ?').run(id).changes > 0;
}

export function markMemoriesSyncStatus(
  ids: string[],
  syncStatus: MemorySyncStatus,
): number {
  const db = getDb();
  const stmt = db.prepare('UPDATE memories SET sync_status = ? WHERE id = ?');
  let changed = 0;
  for (const id of ids) {
    changed += Number(stmt.run(syncStatus, id).changes);
  }
  return changed;
}

// Tasks
export function listTasks(): TaskItem[] {
  const rows = getDb()
    .prepare(
      'SELECT id, title, notes, priority, due_date, completed, created_at, updated_at FROM tasks ORDER BY updated_at DESC',
    )
    .all() as Array<{
    id: string;
    title: string;
    notes: string;
    priority: Priority;
    due_date: string | null;
    completed: number;
    created_at: string;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    notes: r.notes,
    priority: r.priority,
    dueDate: r.due_date,
    completed: Boolean(r.completed),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createTask(input: {
  title: string;
  notes?: string;
  priority?: Priority;
  dueDate?: string | null;
}): TaskItem {
  const id = makeId('tsk');
  const ts = nowIso();
  const priority: Priority =
    input.priority === 'high' || input.priority === 'low' ? input.priority : 'medium';
  const dueDate = input.dueDate && input.dueDate.trim() ? input.dueDate.trim() : null;
  const notes = (input.notes ?? '').trim();

  getDb()
    .prepare(
      'INSERT INTO tasks (id, title, notes, priority, due_date, completed, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    )
    .run(id, input.title.trim(), notes, priority, dueDate, ts, ts);

  return {
    id,
    title: input.title.trim(),
    notes,
    priority,
    dueDate,
    completed: false,
    createdAt: ts,
    updatedAt: ts,
  };
}

export function updateTask(
  id: string,
  patch: Partial<Pick<TaskItem, 'title' | 'notes' | 'priority' | 'dueDate' | 'completed'>>,
): TaskItem | null {
  const db = getDb();
  const existing = db
    .prepare('SELECT id, title, notes, priority, due_date, completed, created_at FROM tasks WHERE id = ?')
    .get(id) as
    | {
        id: string;
        title: string;
        notes: string;
        priority: Priority;
        due_date: string | null;
        completed: number;
        created_at: string;
      }
    | undefined;
  if (!existing) return null;

  const validPriorities: Priority[] = ['high', 'medium', 'low'];
  const title = typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim() : existing.title;
  const notes = typeof patch.notes === 'string' ? patch.notes.trim() : existing.notes;
  const priority =
    patch.priority && validPriorities.includes(patch.priority)
      ? patch.priority
      : existing.priority;
  const dueDate = patch.dueDate !== undefined ? patch.dueDate : existing.due_date;
  const completed = typeof patch.completed === 'boolean' ? (patch.completed ? 1 : 0) : existing.completed;
  const ts = nowIso();

  db.prepare(
    'UPDATE tasks SET title = ?, notes = ?, priority = ?, due_date = ?, completed = ?, updated_at = ? WHERE id = ?',
  ).run(title, notes, priority, dueDate, completed, ts, id);

  return {
    id,
    title,
    notes,
    priority,
    dueDate,
    completed: Boolean(completed),
    createdAt: existing.created_at,
    updatedAt: ts,
  };
}

export function deleteTask(id: string): boolean {
  return getDb().prepare('DELETE FROM tasks WHERE id = ?').run(id).changes > 0;
}

// Reminders
export function listReminders(): ReminderItem[] {
  const rows = getDb()
    .prepare('SELECT id, title, remind_at, priority, dismissed, created_at FROM reminders ORDER BY remind_at ASC')
    .all() as Array<{
    id: string;
    title: string;
    remind_at: string;
    priority: Priority;
    dismissed: number;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    remindAt: r.remind_at,
    priority: r.priority,
    dismissed: Boolean(r.dismissed),
    createdAt: r.created_at,
  }));
}

export function createReminder(input: {
  title: string;
  remindAt: string;
  priority?: Priority;
}): ReminderItem {
  const id = makeId('rem');
  const ts = nowIso();
  const priority: Priority =
    input.priority === 'high' || input.priority === 'low' ? input.priority : 'medium';

  getDb()
    .prepare(
      'INSERT INTO reminders (id, title, remind_at, priority, dismissed, created_at) VALUES (?, ?, ?, ?, 0, ?)',
    )
    .run(id, input.title.trim(), input.remindAt, priority, ts);

  return {
    id,
    title: input.title.trim(),
    remindAt: input.remindAt,
    priority,
    dismissed: false,
    createdAt: ts,
  };
}

export function updateReminder(
  id: string,
  patch: Partial<Pick<ReminderItem, 'title' | 'remindAt' | 'priority' | 'dismissed'>>,
): ReminderItem | null {
  const db = getDb();
  const existing = db
    .prepare('SELECT id, title, remind_at, priority, dismissed, created_at FROM reminders WHERE id = ?')
    .get(id) as
    | {
        id: string;
        title: string;
        remind_at: string;
        priority: Priority;
        dismissed: number;
        created_at: string;
      }
    | undefined;
  if (!existing) return null;

  const validPriorities: Priority[] = ['high', 'medium', 'low'];
  const title = typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim() : existing.title;
  const remindAt =
    typeof patch.remindAt === 'string' && patch.remindAt && !Number.isNaN(Date.parse(patch.remindAt))
      ? patch.remindAt
      : existing.remind_at;
  const priority =
    patch.priority && validPriorities.includes(patch.priority)
      ? patch.priority
      : existing.priority;
  const dismissed = typeof patch.dismissed === 'boolean' ? (patch.dismissed ? 1 : 0) : existing.dismissed;

  db.prepare('UPDATE reminders SET title = ?, remind_at = ?, priority = ?, dismissed = ? WHERE id = ?').run(
    title,
    remindAt,
    priority,
    dismissed,
    id,
  );

  return {
    id,
    title,
    remindAt,
    priority,
    dismissed: Boolean(dismissed),
    createdAt: existing.created_at,
  };
}

export function deleteReminder(id: string): boolean {
  return getDb().prepare('DELETE FROM reminders WHERE id = ?').run(id).changes > 0;
}

// Notes
export function listNotes(): NoteItem[] {
  const rows = getDb()
    .prepare('SELECT id, title, content, category, created_at, updated_at FROM notes ORDER BY updated_at DESC')
    .all() as Array<{
    id: string;
    title: string;
    content: string;
    category: string;
    created_at: string;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    content: r.content,
    category: r.category,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createNote(input: { title: string; content: string; category?: string }): NoteItem {
  const id = makeId('note');
  const ts = nowIso();
  const category = (input.category ?? 'General').trim() || 'General';
  getDb()
    .prepare(
      'INSERT INTO notes (id, title, content, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(id, input.title.trim(), input.content.trim(), category, ts, ts);
  return {
    id,
    title: input.title.trim(),
    content: input.content.trim(),
    category,
    createdAt: ts,
    updatedAt: ts,
  };
}

export function updateNote(
  id: string,
  patch: Partial<Pick<NoteItem, 'title' | 'content' | 'category'>>,
): NoteItem | null {
  const db = getDb();
  const existing = db
    .prepare('SELECT id, title, content, category, created_at FROM notes WHERE id = ?')
    .get(id) as
    | { id: string; title: string; content: string; category: string; created_at: string }
    | undefined;
  if (!existing) return null;

  const title = typeof patch.title === 'string' && patch.title.trim() ? patch.title.trim() : existing.title;
  const content = typeof patch.content === 'string' ? patch.content.trim() : existing.content;
  const category = typeof patch.category === 'string' && patch.category.trim() ? patch.category.trim() : existing.category;
  const ts = nowIso();

  db.prepare('UPDATE notes SET title = ?, content = ?, category = ?, updated_at = ? WHERE id = ?').run(
    title,
    content,
    category,
    ts,
    id,
  );
  return { id, title, content, category, createdAt: existing.created_at, updatedAt: ts };
}

export function deleteNote(id: string): boolean {
  return getDb().prepare('DELETE FROM notes WHERE id = ?').run(id).changes > 0;
}

// Approved Actions
export function listApprovedActions(): ApprovedAction[] {
  const rows = getDb()
    .prepare(
      'SELECT id, label, kind, target, command_hint, description, requires_confirmation, enabled, created_at FROM approved_actions ORDER BY kind DESC, label ASC',
    )
    .all() as Array<{
    id: string;
    label: string;
    kind: 'website' | 'desktop_app';
    target: string;
    command_hint: string;
    description: string;
    requires_confirmation: number;
    enabled: number;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    kind: r.kind,
    target: r.target,
    commandHint: r.command_hint,
    description: r.description,
    requiresConfirmation: Boolean(r.requires_confirmation),
    enabled: Boolean(r.enabled),
    createdAt: r.created_at,
  }));
}

export function createApprovedAction(input: {
  label: string;
  kind: 'website' | 'desktop_app';
  target: string;
  commandHint?: string;
  description?: string;
  requiresConfirmation?: boolean;
}): ApprovedAction {
  const id = makeId('act');
  const ts = nowIso();
  const reqConfirm = input.requiresConfirmation !== false ? 1 : 0;
  getDb()
    .prepare(
      'INSERT INTO approved_actions (id, label, kind, target, command_hint, description, requires_confirmation, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)',
    )
    .run(
      id,
      input.label.trim(),
      input.kind,
      input.target.trim(),
      (input.commandHint ?? '').trim(),
      (input.description ?? '').trim(),
      reqConfirm,
      ts,
    );
  return {
    id,
    label: input.label.trim(),
    kind: input.kind,
    target: input.target.trim(),
    commandHint: (input.commandHint ?? '').trim(),
    description: (input.description ?? '').trim(),
    requiresConfirmation: Boolean(reqConfirm),
    enabled: true,
    createdAt: ts,
  };
}

export function toggleApprovedAction(id: string, enabled: boolean): ApprovedAction | null {
  const info = getDb()
    .prepare('UPDATE approved_actions SET enabled = ? WHERE id = ?')
    .run(enabled ? 1 : 0, id);
  if (info.changes === 0) return null;
  return listApprovedActions().find((a) => a.id === id) ?? null;
}

export function deleteApprovedAction(id: string): boolean {
  return getDb().prepare('DELETE FROM approved_actions WHERE id = ?').run(id).changes > 0;
}

export function exportAllData() {
  return {
    exportedAt: nowIso(),
    targetHardwareProfile: TARGET_HARDWARE_PROFILE,
    settings: getSettings(),
    memories: listMemories(),
    tasks: listTasks(),
    reminders: listReminders(),
    notes: listNotes(),
    approvedActions: listApprovedActions(),
    conversations: listConversations().map((c) => ({
      ...c,
      messages: listMessages(c.id),
      summary: getConversationSummary(c.id),
    })),
  };
}
