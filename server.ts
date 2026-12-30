import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { formatUserFriendlyError, isAbortError, sanitizeDiagnosticError } from './src/lib/errorMessages.ts';
import { detectSensitiveContent, stripMarkdownForSpeech, validateApprovedUrl } from './src/lib/karenLogic.ts';
import { filterItemsByQuery, filterYesterdayItems } from './src/lib/standaloneLogic.ts';
import { sanitizeVoiceLanguage } from './src/lib/voiceLogic.ts';
import { detectImageMimeFromBytes } from './src/lib/visionLogic.ts';
import type { MemoryCategory, MemoryRetentionPolicy, MemorySyncStatus, NeuralVoiceId, Priority } from './src/types.ts';
import { isAiConfigured, streamKarenSpeech, transcribeAudioBase64 } from './server/ai.ts';
import { karenOrchestrator } from './server/orchestrator.ts';
import { planDeletionPropagation, sanitizeRetentionPolicy, summarizeMemoryStore, validateMemoryWrite } from './src/lib/memoryManager.ts';
import { generateProactiveSuggestions } from './src/lib/proactiveEngine.ts';
import {
  clearHudPairingToken,
  extractBearerOrQueryToken,
  getHudTokenPreview,
  isHudAuthEnabled,
  rotateHudPairingToken,
  verifyHudToken,
} from './server/hud/hudAuth.ts';
import { HUD_WS_PATH, hudWsHub } from './server/hud/wsHub.ts';
import { visionController } from './server/integration/visionController.ts';
import { enforceUsageLimit, getUsageSnapshot, recordApiUsage } from './server/usageTracker.ts';
import {
  addMessage,
  clearAllConversations,
  clearAllMemories,
  clearMemoriesByCategory,
  confirmTombstoneSynced,
  createApprovedAction,
  createConversation,
  createMemory,
  createNote,
  createReminder,
  createTask,
  deleteApprovedAction,
  deleteConversation,
  deleteMemory,
  deleteNote,
  deleteReminder,
  deleteTask,
  exportAllData,
  findDuplicateMemory,
  getConversation,
  getConversationContextResetAt,
  getConversationSummary,
  getCounts,
  getDb,
  getMemoryEncryptionStatus,
  getSettings,
  getSystemTelemetry,
  listApprovedActions,
  listConversations,
  listMemories,
  listMessages,
  listNotes,
  listPendingTombstones,
  listReminders,
  listTasks,
  markMemoriesSyncStatus,
  renameConversation,
  resetConversationContext,
  saveConversationSummary,
  TARGET_HARDWARE_PROFILE,
  toggleApprovedAction,
  updateMemory,
  updateMessageMetadata,
  updateNote,
  updateReminder,
  updateSettings,
  updateTask,
} from './server/db.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Initialize SQLite immediately on startup
getDb();

const app = express();
const defaultJsonParser = express.json({ limit: '2mb' });
app.use((req, res, next) => {
  if (
    req.path === '/api/transcribe' ||
    req.path === '/api/vision/analyze' ||
    req.path === '/api/vision/hud/analyze'
  ) {
    next();
    return;
  }
  defaultJsonParser(req, res, next);
});

function sendSse(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function getParamId(req: Request): string {
  const raw = req.params.id;
  return Array.isArray(raw) ? raw[0] : raw;
}

// Health & Status
app.get('/api/status', (_req, res) => {
  const settings = getSettings();
  res.json({
    online: true,
    aiConfigured: isAiConfigured(),
    activeModel: settings.model,
    databaseReady: true,
    counts: getCounts(),
    targetHardwareProfile: TARGET_HARDWARE_PROFILE,
  });
});

app.get('/api/system', (_req, res) => {
  res.json(getSystemTelemetry());
});

// Settings
app.get('/api/settings', (_req, res) => {
  res.json(getSettings());
});

app.put('/api/settings', (req, res) => {
  try {
    const updated = updateSettings(req.body ?? {});
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid settings value.' });
  }
});

// Phase 3.2: Daily cloud API usage & spending cap snapshot
app.get('/api/usage', (_req, res) => {
  res.json(getUsageSnapshot(getSettings()));
});

// Phase 3.2D: Cloud AI Orchestrator lightweight diagnostics (no secrets/raw prompts)
app.get('/api/orchestrator/status', (_req, res) => {
  res.json(karenOrchestrator.getDiagnostics());
});

// Phase 3.2D: Proactive contextual suggestions (strictly gated by permissions & privacy shutdown)
app.get('/api/proactive/suggestions', (req, res) => {
  const settings = getSettings();
  const privacyLocked = visionController.getHudSnapshot().privacyLocked;
  const activeTopic = typeof req.query?.topic === 'string' ? req.query.topic.trim().slice(0, 160) : undefined;
  const timeZone = typeof req.query?.tz === 'string' ? req.query.tz.trim().slice(0, 64) : undefined;

  const suggestions = generateProactiveSuggestions({
    settings,
    privacyLocked,
    tasks: listTasks(),
    reminders: listReminders(),
    memories: listMemories(),
    notes: listNotes(),
    activeTopic,
    timeZone,
  });

  res.json({
    privacyLocked,
    suggestions,
  });
});

// Phase 3.2: Unified local archive search (notes, approved memories, yesterday's conversations)
app.post('/api/memory/search', (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  const mode = typeof req.body?.mode === 'string' ? req.body.mode : 'all';

  const allMemories = listMemories();
  const allNotes = listNotes();
  const allConversations = listConversations();

  if (mode === 'yesterday') {
    const yesterdayConversations = filterYesterdayItems(allConversations);
    res.json({
      query,
      mode,
      memories: filterYesterdayItems(allMemories),
      notes: filterYesterdayItems(allNotes),
      conversations: yesterdayConversations,
    });
    return;
  }

  res.json({
    query,
    mode,
    memories: filterItemsByQuery(allMemories, query, (m) => `${m.content} ${m.category}`),
    notes: filterItemsByQuery(allNotes, query, (n) => `${n.title} ${n.content} ${n.category}`),
    conversations: filterItemsByQuery(allConversations, query, (c) => c.title),
  });
});

// Phase 2: Visual Intelligence & Camera Subsystem
app.get('/api/vision/status', (_req, res) => {
  res.json(visionController.getStatus(getSettings()));
});

app.post('/api/camera/test', async (_req, res) => {
  try {
    const result = await visionController.testConnection(getSettings());
    res.json(result);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Could not connect to camera endpoint.',
      status: visionController.getStatus(getSettings()).camera,
    });
  }
});

app.post('/api/camera/control', (req, res) => {
  const action = typeof req.body?.action === 'string' ? req.body.action : '';
  if (action === 'pause') {
    visionController.setPaused(true);
  } else if (action === 'resume') {
    visionController.setPaused(false);
  } else if (action === 'stop') {
    visionController.stop();
  } else {
    res.status(400).json({ error: 'Invalid camera control action. Use pause, resume, or stop.' });
    return;
  }
  res.json(visionController.getStatus(getSettings()));
});

app.get('/api/camera/snapshot', async (_req, res) => {
  try {
    const frame = await visionController.fetchPreviewFrame(getSettings());
    res.setHeader('Content-Type', frame.mimeType);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Frame-Latency-Ms', String(frame.latencyMs));
    res.send(frame.buffer);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to fetch snapshot.' });
  }
});

app.post('/api/vision/analyze', express.json({ limit: '10mb' }), async (req: Request, res: Response) => {
  const settings = getSettings();
  const limitCheck = enforceUsageLimit('vision', settings);
  if (!limitCheck.allowed) {
    res.status(limitCheck.status).json({ error: limitCheck.error });
    return;
  }
  const question = typeof req.body?.question === 'string' ? req.body.question : undefined;
  const force = Boolean(req.body?.force);
  const rawBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';

  try {
    if (rawBase64) {
      if (!/^[A-Za-z0-9+/=]+$/.test(rawBase64)) {
        res.status(400).json({ error: 'Invalid base64 image payload.' });
        return;
      }
      const buf = Buffer.from(rawBase64, 'base64');
      if (buf.byteLength === 0 || buf.byteLength > 6 * 1024 * 1024) {
        res.status(400).json({ error: 'Image frame must be non-empty and under 6 MB.' });
        return;
      }
      const verifiedMime = detectImageMimeFromBytes(new Uint8Array(buf));
      if (!verifiedMime) {
        res.status(400).json({ error: 'Unsupported image data. Provide JPEG, PNG, or WebP.' });
        return;
      }
      const sourceMode =
        req.body?.sourceMode === 'browser_webcam'
          ? 'browser_webcam'
          : req.body?.sourceMode === 'ip_webcam'
            ? 'ip_webcam'
            : 'uploaded_image';
      const result = await visionController.analyzeProvidedFrame(settings, {
        base64Data: rawBase64,
        mimeType: verifiedMime,
        question,
        sourceMode,
        force,
        frameWidth: typeof req.body?.width === 'number' ? req.body.width : undefined,
        frameHeight: typeof req.body?.height === 'number' ? req.body.height : undefined,
      });
      if (!result.skippedDuplicate) recordApiUsage('vision');
      res.json(result);
      return;
    }

    const result = await visionController.analyzeFromIpWebcam(settings, { question, force });
    if (!result.skippedDuplicate) recordApiUsage('vision');
    res.json(result);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Unable to analyze camera image.';
    console.warn(`[KAREN Vision] /api/vision/analyze failed: ${sanitizeDiagnosticError(err)}`);
    const statusCode = /already running|paused|Privacy shutdown/i.test(rawMsg)
      ? 409
      : /not configured|Invalid/i.test(rawMsg)
        ? 400
        : 502;
    res.status(statusCode).json({ error: formatUserFriendlyError(err, 'vision') });
  }
});

// Phase 3.1: Mobile Vision HUD routes (reuse Phase 1/2 visionController & AI engine)
app.get('/api/hud/config', (_req, res) => {
  res.json({
    authEnabled: isHudAuthEnabled(),
    wsPath: HUD_WS_PATH,
    tokenPreview: getHudTokenPreview(),
    requiresHttpsForMobileCamera: true,
    connectedClients: hudWsHub.getClientCount(),
    status: visionController.getHudSnapshot(),
  });
});

app.post('/api/hud/token/rotate', (_req, res) => {
  if (process.env.KAREN_HUD_TOKEN?.trim()) {
    res.status(409).json({
      error: 'KAREN_HUD_TOKEN is controlled by an environment variable. Update it in Secrets instead.',
    });
    return;
  }
  const token = rotateHudPairingToken();
  res.json({
    authEnabled: true,
    token,
    tokenPreview: getHudTokenPreview(),
  });
});

app.post('/api/hud/token/clear', (_req, res) => {
  const cleared = clearHudPairingToken();
  if (!cleared) {
    res.status(409).json({
      error: 'KAREN_HUD_TOKEN is set via environment variable and cannot be cleared here.',
    });
    return;
  }
  res.json({
    authEnabled: false,
    tokenPreview: null,
  });
});

app.post('/api/hud/privacy-shutdown', (req, res) => {
  const token = extractBearerOrQueryToken(req);
  if (!verifyHudToken(token)) {
    res.status(401).json({ error: 'Valid HUD pairing token required.' });
    return;
  }
  visionController.triggerPrivacyShutdown();
  res.json({ ok: true, status: visionController.getHudSnapshot() });
});

app.post('/api/hud/privacy-reset', (req, res) => {
  const token = extractBearerOrQueryToken(req);
  if (!verifyHudToken(token)) {
    res.status(401).json({ error: 'Valid HUD pairing token required.' });
    return;
  }
  visionController.clearPrivacyShutdown();
  res.json({ ok: true, status: visionController.getHudSnapshot() });
});

app.post('/api/vision/hud/analyze', express.json({ limit: '10mb' }), async (req: Request, res: Response) => {
  const token = extractBearerOrQueryToken(req);
  if (!verifyHudToken(token)) {
    res.status(401).json({ error: 'Valid HUD pairing token required.' });
    return;
  }

  const settings = getSettings();
  const limitCheck = enforceUsageLimit('vision', settings);
  if (!limitCheck.allowed) {
    res.status(limitCheck.status).json({ error: limitCheck.error });
    return;
  }
  const question = typeof req.body?.question === 'string' ? req.body.question : undefined;
  const force = Boolean(req.body?.force);
  const rawBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';

  if (!rawBase64) {
    res.status(400).json({ error: 'Camera frame imageBase64 payload is required.' });
    return;
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(rawBase64)) {
    res.status(400).json({ error: 'Invalid base64 image payload.' });
    return;
  }
  const buf = Buffer.from(rawBase64, 'base64');
  if (buf.byteLength === 0 || buf.byteLength > 6 * 1024 * 1024) {
    res.status(400).json({ error: 'HUD image frame must be non-empty and under 6 MB.' });
    return;
  }
  const verifiedMime = detectImageMimeFromBytes(new Uint8Array(buf));
  if (!verifiedMime) {
    res.status(400).json({ error: 'Unsupported image data. Provide JPEG, PNG, or WebP.' });
    return;
  }

  try {
    const sourceMode =
      req.body?.sourceMode === 'uploaded_image'
        ? 'uploaded_image'
        : req.body?.sourceMode === 'ip_webcam'
          ? 'ip_webcam'
          : 'browser_webcam';
    const result = await visionController.analyzeHudProvidedFrame(settings, {
      base64Data: rawBase64,
      mimeType: verifiedMime,
      question,
      sourceMode,
      force,
      frameWidth: typeof req.body?.width === 'number' ? req.body.width : undefined,
      frameHeight: typeof req.body?.height === 'number' ? req.body.height : undefined,
    });
    if (!result.skippedDuplicate) recordApiUsage('vision');
    res.json(result);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Unable to analyze HUD camera frame.';
    console.warn(`[KAREN Vision] /api/vision/hud/analyze failed: ${sanitizeDiagnosticError(err)}`);
    const statusCode = /already running|paused|Privacy shutdown/i.test(rawMsg)
      ? 409
      : /Invalid/i.test(rawMsg)
        ? 400
        : 502;
    res.status(statusCode).json({ error: formatUserFriendlyError(err, 'vision') });
  }
});

// Conversations & Messages
app.get('/api/conversations', (_req, res) => {
  res.json(listConversations());
});

app.post('/api/conversations', (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title : 'New conversation';
  res.status(201).json(createConversation(title));
});

app.patch('/api/conversations/:id', (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title : '';
  const updated = renameConversation(getParamId(req), title);
  if (!updated) {
    res.status(404).json({ error: 'Conversation not found or invalid title.' });
    return;
  }
  res.json(updated);
});

app.delete('/api/conversations/:id', (req, res) => {
  const deleted = deleteConversation(getParamId(req));
  if (!deleted) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  res.json({ deleted: true });
});

app.delete('/api/conversations', (_req, res) => {
  clearAllConversations();
  res.json({ cleared: true });
});

app.get('/api/conversations/:id/messages', (req, res) => {
  const conv = getConversation(getParamId(req));
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  res.json(listMessages(conv.id));
});

// Phase 3.2D.1: Reset conversation context boundary without deleting chat history
app.post('/api/conversations/:id/reset-context', (req, res) => {
  const resetAt = resetConversationContext(getParamId(req));
  if (!resetAt) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  res.json({ ok: true, resetAt });
});

app.post('/api/messages/:id/proposals/resolve', (req, res) => {
  const messageId = getParamId(req);
  const { conversationId, proposalType, proposalId, resolution } = req.body ?? {};
  if (typeof conversationId !== 'string' || typeof proposalId !== 'string') {
    res.status(400).json({ error: 'Invalid proposal resolution payload.' });
    return;
  }
  const msgs = listMessages(conversationId);
  const target = msgs.find((m) => m.id === messageId);
  if (!target) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }

  let savedMemory = null;
  let blockedReason: string | null = null;
  const nextMemoryProposals = target.memoryProposals?.map((p) => {
    if (proposalType === 'memory' && p.id === proposalId && p.status === 'pending') {
      if (resolution === 'approved') {
        const sensitive = detectSensitiveContent(p.content);
        if (sensitive.flagged) {
          blockedReason = `Blocked for your privacy: ${sensitive.reason}`;
          return { ...p, status: 'dismissed' as const };
        }
        const dup = findDuplicateMemory(p.content);
        if (dup) {
          savedMemory = dup;
          return { ...p, status: 'approved' as const };
        }
        savedMemory = createMemory(p.content, p.category, 'approved_proposal');
        return { ...p, status: 'approved' as const };
      }
      return { ...p, status: 'dismissed' as const };
    }
    return p;
  });

  const nextActionProposals = target.actionProposals?.map((p) => {
    if (proposalType === 'action' && p.id === proposalId && p.status === 'pending') {
      return { ...p, status: resolution === 'confirmed' ? ('confirmed' as const) : ('cancelled' as const) };
    }
    return p;
  });

  updateMessageMetadata(messageId, {
    citations: target.citations,
    toolsUsed: target.toolsUsed,
    memoryProposals: nextMemoryProposals,
    actionProposals: nextActionProposals,
    error: target.error,
  });

  res.json({ ok: true, savedMemory, blockedReason, memoryProposals: nextMemoryProposals, actionProposals: nextActionProposals });
});

// Audio Transcription (in-memory only, zero retention)
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/aac',
  'audio/x-m4a',
]);

app.post('/api/transcribe', express.json({ limit: '12mb' }), async (req: Request, res: Response) => {
  if (visionController.getHudSnapshot().privacyLocked) {
    res.status(409).json({
      error: formatUserFriendlyError(new Error('Privacy shutdown is active.'), 'stt'),
    });
    return;
  }

  const rawBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
  const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : 'audio/webm';
  const language = typeof req.body?.language === 'string' ? req.body.language.trim() : undefined;

  if (!rawBase64 || rawBase64.length < 32) {
    res.status(400).json({ error: 'Audio recording was empty or too short.' });
    return;
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(rawBase64)) {
    res.status(400).json({ error: 'Invalid base64 audio payload.' });
    return;
  }

  const normalizedMime = rawMime.split(';')[0].trim();
  const safeMime =
    normalizedMime === 'audio/wave' || normalizedMime === 'audio/x-wav'
      ? 'audio/wav'
      : normalizedMime === 'audio/x-m4a'
        ? 'audio/mp4'
        : normalizedMime;

  if (!ALLOWED_AUDIO_MIMES.has(normalizedMime)) {
    res.status(400).json({ error: `Unsupported audio format: ${normalizedMime}` });
    return;
  }

  const settings = getSettings();
  const limitCheck = enforceUsageLimit('stt', settings);
  if (!limitCheck.allowed) {
    res.status(limitCheck.status).json({ error: limitCheck.error });
    return;
  }

  try {
    const safeLang = sanitizeVoiceLanguage(language || settings.sttLanguage);
    const text = await transcribeAudioBase64(rawBase64, safeMime, safeLang);
    recordApiUsage('stt');
    res.json({ text });
  } catch (err) {
    console.warn(`[KAREN STT] /api/transcribe failed: ${sanitizeDiagnosticError(err)}`);
    res.status(502).json({ error: formatUserFriendlyError(err, 'stt') });
  }
});

// Streaming Neural Text-to-Speech (24kHz raw PCM chunks over SSE, zero retention)
const ALLOWED_NEURAL_VOICES = new Set<NeuralVoiceId>(['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir']);

app.post('/api/tts/stream', async (req: Request, res: Response) => {
  const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
  const cleaned = stripMarkdownForSpeech(rawText).slice(0, 1200);
  if (!cleaned) {
    res.status(400).json({ error: 'Text is required for speech synthesis.' });
    return;
  }
  const requestedVoice = typeof req.body?.voice === 'string' ? (req.body.voice as NeuralVoiceId) : 'Kore';
  const voice: NeuralVoiceId = ALLOWED_NEURAL_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';

  const settings = getSettings();
  const limitCheck = enforceUsageLimit('tts', settings);
  if (!limitCheck.allowed) {
    res.status(limitCheck.status).json({ error: limitCheck.error });
    return;
  }

  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  });

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const requestedLang = typeof req.body?.language === 'string' ? req.body.language : settings.sttLanguage;
  const safeLang = sanitizeVoiceLanguage(requestedLang);

  try {
    await streamKarenSpeech(
      cleaned,
      voice,
      {
        shouldStop: () => clientClosed,
        onChunk: (base64Pcm) => {
          if (!clientClosed) {
            sendSse(res, 'audio', { data: base64Pcm });
          }
        },
      },
      safeLang,
    );
    recordApiUsage('tts');
    if (!clientClosed) {
      sendSse(res, 'done', { ok: true });
    }
  } catch (err) {
    if (!clientClosed) {
      console.warn(`[KAREN TTS] /api/tts/stream failed: ${sanitizeDiagnosticError(err)}`);
      sendSse(res, 'error', { message: formatUserFriendlyError(err, 'tts') });
    }
  } finally {
    if (!clientClosed) {
      res.end();
    }
  }
});

// Streaming AI Chat
app.post('/api/chat/stream', async (req: Request, res: Response) => {
  const { conversationId, prompt } = req.body ?? {};
  const userText = typeof prompt === 'string' ? prompt.trim() : '';
  if (!userText) {
    res.status(400).json({ error: 'Message text is required.' });
    return;
  }
  if (userText.length > 8000) {
    res.status(400).json({ error: 'Message exceeds maximum length (8000 characters).' });
    return;
  }

  const settings = getSettings();
  const limitCheck = enforceUsageLimit('chat', settings);
  if (!limitCheck.allowed) {
    res.status(limitCheck.status).json({ error: limitCheck.error });
    return;
  }

  let conv = typeof conversationId === 'string' ? getConversation(conversationId) : null;
  if (!conv) {
    const autoTitle = userText.length > 48 ? `${userText.slice(0, 48).trim()}...` : userText;
    conv = createConversation(autoTitle);
  } else {
    const existingMessages = listMessages(conv.id);
    if (existingMessages.length === 0 || conv.title === 'New conversation') {
      const autoTitle = userText.length > 48 ? `${userText.slice(0, 48).trim()}...` : userText;
      conv = renameConversation(conv.id, autoTitle) ?? conv;
    }
  }

  const priorHistory = listMessages(conv.id);
  const userMessage = addMessage(conv.id, 'user', userText);

  let clientClosed = false;
  const turnAbortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      turnAbortController.abort();
    }
  });

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  sendSse(res, 'start', { conversation: conv, userMessage });

  const visualContext =
    !visionController.getHudSnapshot().privacyLocked &&
    req.body?.visualContext &&
    typeof req.body.visualContext === 'object' &&
    typeof req.body.visualContext.summary === 'string' &&
    typeof req.body.visualContext.capturedAt === 'string'
      ? {
          summary: String(req.body.visualContext.summary).slice(0, 400),
          observation: String(req.body.visualContext.observation ?? '').slice(0, 800),
          ocrText:
            typeof req.body.visualContext.ocrText === 'string'
              ? req.body.visualContext.ocrText.slice(0, 800)
              : undefined,
          capturedAt: String(req.body.visualContext.capturedAt),
          sourceMode: (req.body.visualContext.sourceMode === 'uploaded_image'
            ? 'uploaded_image'
            : req.body.visualContext.sourceMode === 'ip_webcam'
              ? 'ip_webcam'
              : 'browser_webcam') as 'ip_webcam' | 'browser_webcam' | 'uploaded_image',
        }
      : null;

  try {
    const result = await karenOrchestrator.orchestrateChatTurn({
      conversationId: conv.id,
      history: priorHistory,
      userText,
      settings,
      visualContext,
      contextResetAt: getConversationContextResetAt(conv.id),
      privacyLocked: visionController.getHudSnapshot().privacyLocked,
      conversationSummaryStore: {
        load: () => getConversationSummary(conv.id),
        save: (digest, throughCreatedAt) =>
          saveConversationSummary(conv.id, digest, throughCreatedAt),
      },
      signal: turnAbortController.signal,
      callbacks: {
        onDelta: (chunk) => {
          if (!clientClosed) sendSse(res, 'delta', { text: chunk });
        },
        onTool: (name) => {
          if (!clientClosed) sendSse(res, 'tool', { name });
        },
        onMemoryProposal: (proposal) => {
          if (!clientClosed) sendSse(res, 'memory_proposal', { proposal });
        },
        onActionProposal: (proposal) => {
          if (!clientClosed) sendSse(res, 'action_proposal', { proposal });
        },
        onOrganiserChanged: () => {
          if (!clientClosed) sendSse(res, 'organiser_changed', { ok: true });
        },
        onSearchFallback: (info) => {
          if (!clientClosed) {
            sendSse(res, 'search_fallback', {
              searchDisabledForTurn: true,
              reason: info.reason,
              elapsedMs: info.elapsedMs,
            });
          }
        },
      },
    });

    if (clientClosed || turnAbortController.signal.aborted || result.suppressedStale) {
      return;
    }

    recordApiUsage('chat');

    const assistantMessage = addMessage(conv.id, 'assistant', result.text || 'Done.', {
      citations: result.citations,
      toolsUsed: result.toolsUsed,
      memoryProposals: result.memoryProposals,
      actionProposals: result.actionProposals,
    });

    sendSse(res, 'done', {
      assistantMessage,
      conversation: getConversation(conv.id),
      searchRequested: result.searchRequested,
      searchFallbackUsed: result.searchFallbackUsed,
      ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
    });
  } catch (err) {
    if (clientClosed || isAbortError(err)) {
      return;
    }
    const errCode = (err as Error & { code?: string })?.code;
    if (errCode === 'DUPLICATE_IN_FLIGHT') {
      sendSse(res, 'error', { message: err instanceof Error ? err.message : 'Duplicate request ignored.' });
      return;
    }
    console.warn(`[KAREN Chat] /api/chat/stream failed: ${sanitizeDiagnosticError(err)}`);
    const friendlyMsg = formatUserFriendlyError(err, 'chat');
    const assistantMessage = addMessage(conv.id, 'assistant', '', { error: friendlyMsg });
    sendSse(res, 'error', { message: friendlyMsg, assistantMessage });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

// Memories (Phase 3.2D Hybrid Memory Engine)
app.get('/api/memories', (_req, res) => {
  res.json(listMemories());
});

app.get('/api/memories/status', (_req, res) => {
  const memories = listMemories();
  const pendingTombstones = listPendingTombstones();
  res.json({
    summary: summarizeMemoryStore(memories, pendingTombstones.length),
    encryption: getMemoryEncryptionStatus(),
    pendingTombstones,
  });
});

app.post('/api/memories/clear', (req, res) => {
  const validCategories: MemoryCategory[] = [
    'preference',
    'project',
    'personal',
    'context',
    'visual_observation',
    'college_note',
    'shopping_note',
  ];
  const rawCategory = req.body?.category;
  const settings = getSettings();
  if (rawCategory && rawCategory !== 'all') {
    if (!validCategories.includes(rawCategory)) {
      res.status(400).json({ error: 'Invalid memory category.' });
      return;
    }
    const result = clearMemoriesByCategory(rawCategory);
    res.json({
      ...result,
      message:
        result.tombstonedIds.length > 0
          ? `Cleared ${result.deletedCount} local memories. ${result.tombstonedIds.length} deletion(s) queued to propagate when cloud sync runs${settings.memorySyncEnabled ? '' : ' (cloud sync is currently off)'}.`
          : `Cleared ${result.deletedCount} local-only memories.`,
    });
    return;
  }
  const result = clearAllMemories();
  res.json({
    ...result,
    message:
      result.tombstonedIds.length > 0
        ? `Cleared ${result.deletedCount} local memories. ${result.tombstonedIds.length} deletion(s) queued for cloud deletion confirmation.`
        : `Cleared ${result.deletedCount} local-only memories.`,
  });
});

app.post('/api/memories/tombstones/confirm', (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
  let confirmed = 0;
  for (const id of ids) {
    if (confirmTombstoneSynced(id)) confirmed += 1;
  }
  res.json({ confirmed, remaining: listPendingTombstones().length });
});

app.post('/api/memories/sync-mark', (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
  const validStatuses: MemorySyncStatus[] = ['local_only', 'pending_sync', 'synced', 'conflict', 'pending_delete'];
  const status = validStatuses.includes(req.body?.syncStatus) ? (req.body.syncStatus as MemorySyncStatus) : 'synced';
  const updated = markMemoriesSyncStatus(ids, status);
  res.json({ updated, syncStatus: status });
});

app.post('/api/memories', (req, res) => {
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  const check = validateMemoryWrite(content);
  if (!check.valid) {
    res.status(400).json({ error: `Blocked for your privacy: ${check.reason}` });
    return;
  }
  const duplicate = findDuplicateMemory(content);
  if (duplicate) {
    res.status(409).json({ error: 'This memory is already saved.', existing: duplicate });
    return;
  }
  const validCategories: MemoryCategory[] = [
    'preference',
    'project',
    'personal',
    'context',
    'visual_observation',
    'college_note',
    'shopping_note',
  ];
  const category = validCategories.includes(req.body?.category) ? req.body.category : 'context';
  const retentionPolicy: MemoryRetentionPolicy | undefined =
    typeof req.body?.retentionPolicy === 'string'
      ? sanitizeRetentionPolicy(req.body.retentionPolicy)
      : undefined;
  const tags = Array.isArray(req.body?.tags) ? req.body.tags.map(String) : undefined;
  res.status(201).json(
    createMemory(content, category, 'manual', {
      retentionPolicy,
      tags,
      includeInContext:
        typeof req.body?.includeInContext === 'boolean' ? req.body.includeInContext : true,
    }),
  );
});

app.patch('/api/memories/:id', (req, res) => {
  const validCategories: MemoryCategory[] = [
    'preference',
    'project',
    'personal',
    'context',
    'visual_observation',
    'college_note',
    'shopping_note',
  ];
  if (typeof req.body?.content === 'string') {
    const check = validateMemoryWrite(req.body.content);
    if (!check.valid) {
      res.status(400).json({ error: `Blocked for your privacy: ${check.reason}` });
      return;
    }
  }
  if (req.body?.category !== undefined && !validCategories.includes(req.body.category)) {
    res.status(400).json({ error: 'Invalid memory category.' });
    return;
  }
  const updated = updateMemory(getParamId(req), {
    content: typeof req.body?.content === 'string' ? req.body.content : undefined,
    category: req.body?.category,
    includeInContext:
      typeof req.body?.includeInContext === 'boolean' ? req.body.includeInContext : undefined,
    retentionPolicy:
      typeof req.body?.retentionPolicy === 'string'
        ? sanitizeRetentionPolicy(req.body.retentionPolicy)
        : undefined,
    tags: Array.isArray(req.body?.tags) ? req.body.tags.map(String) : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: 'Memory item not found.' });
    return;
  }
  res.json(updated);
});

app.delete('/api/memories/:id', (req, res) => {
  const result = deleteMemory(getParamId(req));
  if (!result.deleted) {
    res.status(404).json({ error: 'Memory item not found.' });
    return;
  }
  const settings = getSettings();
  const plan = planDeletionPropagation({
    memorySyncEnabled: settings.memorySyncEnabled,
    signedIn: Boolean(req.query?.signedIn === 'true'),
    previousSyncStatus: result.previousSyncStatus,
  });
  res.json({ deleted: true, deletionPlan: plan });
});

// Tasks
app.get('/api/tasks', (_req, res) => {
  res.json(listTasks());
});

app.post('/api/tasks', (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  if (!title) {
    res.status(400).json({ error: 'Task title is required.' });
    return;
  }
  const priority: Priority =
    req.body?.priority === 'high' || req.body?.priority === 'low' ? req.body.priority : 'medium';
  res.status(201).json(
    createTask({
      title,
      notes: typeof req.body?.notes === 'string' ? req.body.notes : '',
      priority,
      dueDate: typeof req.body?.dueDate === 'string' ? req.body.dueDate : null,
    }),
  );
});

app.patch('/api/tasks/:id', (req, res) => {
  const validPriorities: Priority[] = ['high', 'medium', 'low'];
  if (req.body?.priority !== undefined && !validPriorities.includes(req.body.priority)) {
    res.status(400).json({ error: 'Invalid task priority.' });
    return;
  }
  const updated = updateTask(getParamId(req), req.body ?? {});
  if (!updated) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  res.json(updated);
});

app.delete('/api/tasks/:id', (req, res) => {
  if (!deleteTask(getParamId(req))) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  res.json({ deleted: true });
});

// Reminders
app.get('/api/reminders', (_req, res) => {
  res.json(listReminders());
});

app.post('/api/reminders', (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const remindAt = typeof req.body?.remindAt === 'string' ? req.body.remindAt.trim() : '';
  if (!title || !remindAt || Number.isNaN(Date.parse(remindAt))) {
    res.status(400).json({ error: 'Valid reminder title and date/time are required.' });
    return;
  }
  const priority: Priority =
    req.body?.priority === 'high' || req.body?.priority === 'low' ? req.body.priority : 'medium';
  res.status(201).json(createReminder({ title, remindAt, priority }));
});

app.patch('/api/reminders/:id', (req, res) => {
  const validPriorities: Priority[] = ['high', 'medium', 'low'];
  if (req.body?.priority !== undefined && !validPriorities.includes(req.body.priority)) {
    res.status(400).json({ error: 'Invalid reminder priority.' });
    return;
  }
  if (req.body?.remindAt !== undefined && (typeof req.body.remindAt !== 'string' || Number.isNaN(Date.parse(req.body.remindAt)))) {
    res.status(400).json({ error: 'Invalid reminder date/time.' });
    return;
  }
  const updated = updateReminder(getParamId(req), req.body ?? {});
  if (!updated) {
    res.status(404).json({ error: 'Reminder not found.' });
    return;
  }
  res.json(updated);
});

app.delete('/api/reminders/:id', (req, res) => {
  if (!deleteReminder(getParamId(req))) {
    res.status(404).json({ error: 'Reminder not found.' });
    return;
  }
  res.json({ deleted: true });
});

// Notes
app.get('/api/notes', (_req, res) => {
  res.json(listNotes());
});

app.post('/api/notes', (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
  if (!title) {
    res.status(400).json({ error: 'Note title is required.' });
    return;
  }
  res.status(201).json(
    createNote({
      title,
      content,
      category: typeof req.body?.category === 'string' ? req.body.category : 'General',
    }),
  );
});

app.patch('/api/notes/:id', (req, res) => {
  const updated = updateNote(getParamId(req), req.body ?? {});
  if (!updated) {
    res.status(404).json({ error: 'Note not found.' });
    return;
  }
  res.json(updated);
});

app.delete('/api/notes/:id', (req, res) => {
  if (!deleteNote(getParamId(req))) {
    res.status(404).json({ error: 'Note not found.' });
    return;
  }
  res.json({ deleted: true });
});

// Approved Computer Actions
app.get('/api/actions', (_req, res) => {
  res.json(listApprovedActions());
});

app.post('/api/actions', (req, res) => {
  const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
  const kind = req.body?.kind === 'desktop_app' ? 'desktop_app' : 'website';
  const rawTarget = typeof req.body?.target === 'string' ? req.body.target.trim() : '';

  if (!label || !rawTarget) {
    res.status(400).json({ error: 'Label and target are required.' });
    return;
  }

  let target = rawTarget;
  if (kind === 'website') {
    const check = validateApprovedUrl(rawTarget);
    if (!check.valid || !check.normalized) {
      res.status(400).json({ error: check.error ?? 'Invalid URL.' });
      return;
    }
    target = check.normalized;
  }

  res.status(201).json(
    createApprovedAction({
      label,
      kind,
      target,
      commandHint: typeof req.body?.commandHint === 'string' ? req.body.commandHint : '',
      description: typeof req.body?.description === 'string' ? req.body.description : '',
      requiresConfirmation: req.body?.requiresConfirmation !== false,
    }),
  );
});

app.patch('/api/actions/:id', (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') {
    res.status(400).json({ error: 'enabled boolean is required.' });
    return;
  }
  const updated = toggleApprovedAction(getParamId(req), req.body.enabled);
  if (!updated) {
    res.status(404).json({ error: 'Action not found.' });
    return;
  }
  res.json(updated);
});

app.delete('/api/actions/:id', (req, res) => {
  if (!deleteApprovedAction(getParamId(req))) {
    res.status(404).json({ error: 'Action not found.' });
    return;
  }
  res.json({ deleted: true });
});

// Export SQLite snapshot JSON
app.get('/api/export', (_req, res) => {
  const payload = exportAllData();
  res.setHeader('Content-Disposition', 'attachment; filename="karen-phase1-backup.json"');
  res.json(payload);
});

async function startServer() {
  if (!IS_PROD) {
    app.get('/manifest.webmanifest', (_req, res) => {
      res.setHeader('Content-Type', 'application/manifest+json');
      res.json({
        id: '/',
        name: 'KAREN AI — Mobile Vision HUD',
        short_name: 'KAREN AI',
        description:
          'JANEX Robotics personal AI assistant with voice intelligence, persistent memory, and Android Mobile Vision HUD.',
        theme_color: '#090B10',
        background_color: '#090B10',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      });
    });

    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(500).send('Application build missing.');
      }
    });
  }

  const httpServer = http.createServer(app);
  visionController.setEventHooks({
    onStatus: (state) => hudWsHub.broadcastStatus(state),
    onHudAnalysis: (analysis) => hudWsHub.broadcastAnalysis(analysis),
    onError: (message) => hudWsHub.broadcastError(message),
    onPrivacyShutdown: () => hudWsHub.broadcastPrivacyShutdown(),
  });
  hudWsHub.attach(httpServer, () => visionController.getHudSnapshot());

  process.on('SIGTERM', () => {
    hudWsHub.close();
    httpServer.close();
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`KAREN AI server running at http://localhost:${PORT} (WS: ${HUD_WS_PATH})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start KAREN AI server:', err);
  process.exit(1);
});
