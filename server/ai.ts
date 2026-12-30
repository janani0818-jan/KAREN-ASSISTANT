import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { isAbortError, sanitizeDiagnosticError } from '../src/lib/errorMessages.ts';
import {
  buildConversationContext,
  detectSensitiveContent,
  selectRelevantMemories,
} from '../src/lib/karenLogic.ts';
import { CONTEXT_PROFILES } from '../src/lib/standaloneLogic.ts';
import { executeWithSearchFallback } from '../src/lib/streamFallback.ts';
import { getVoiceLanguageOption, sanitizeVoiceLanguage } from '../src/lib/voiceLogic.ts';
import type {
  ActionProposal,
  ChatMessage,
  Citation,
  KarenSettings,
  MemoryCategory,
  MemoryProposal,
  NeuralVoiceId,
  Priority,
} from '../src/types.ts';
import {
  createNote,
  createReminder,
  createTask,
  getSystemTelemetry,
  listActiveContextMemories,
  listApprovedActions,
  listReminders,
  listTasks,
  TARGET_HARDWARE_PROFILE,
  searchConversationMessages,
} from './db.ts';
import { searchSemanticMemories } from './semanticMemory.ts';

let cachedAudioAi: GoogleGenAI | null = null;
let cachedAudioKey = '';

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Audio transcription requires v1beta (SDK 3.0+ defaults to v1).
function getAudioAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedAudioAi || cachedAudioKey !== apiKey) {
    cachedAudioKey = apiKey;
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAudioAi;
}

export function isAiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY;
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

export async function transcribeAudioBase64(
  base64Data: string,
  mimeType: string,
  languageHint?: string,
): Promise<string> {
  const audioAi = getAudioAiClient();
  if (!audioAi) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your key in the Settings > Secrets panel and retry.',
    );
  }

  const langOption = languageHint ? getVoiceLanguageOption(languageHint) : null;
  const prompt = langOption
    ? `Transcribe the spoken audio accurately in ${langOption.sttPromptHint}. Preserve natural conversational phrasing and normal punctuation. Return only the spoken words, or an empty string if no speech is audible.`
    : 'Transcribe this audio accurately with natural punctuation. Return only the spoken words, or an empty string if no speech is audible.';

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      {
        type: 'audio',
        data: base64Data,
        mime_type: mimeType,
      },
      {
        type: 'text',
        text: prompt,
      },
    ],
    store: false,
  } as never);

  const outputText = (interaction as { output_text?: string }).output_text;
  return typeof outputText === 'string' ? outputText.trim() : '';
}

export async function streamKarenSpeech(
  text: string,
  voice: NeuralVoiceId,
  callbacks: {
    onChunk: (base64Pcm: string) => void;
    shouldStop?: () => boolean;
  },
  language?: string,
): Promise<void> {
  const audioAi = getAudioAiClient();
  if (!audioAi) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const safeLanguage = sanitizeVoiceLanguage(language);

  const stream = await audioAi.interactions.create({
    model: 'gemini-3.8-flash-lite-tts',
    input: [
      {
        type: 'text',
        text,
        annotations: [
          {
            type: 'speech_metadata',
            style: 'Calm, confident, intelligent, articulate female personal AI assistant with crisp natural pacing',
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [{ language: safeLanguage, voice }],
    },
    stream: true,
    store: false,
  } as never);

  for await (const event of stream as unknown as AsyncIterable<Record<string, unknown>>) {
    if (callbacks.shouldStop?.()) break;
    if (event.event_type === 'step.delta') {
      const delta = event.delta as Record<string, unknown> | undefined;
      if (delta?.type === 'audio' && typeof delta.data === 'string' && delta.data) {
        callbacks.onChunk(delta.data);
      }
    }
  }
}

function buildSystemInstruction(
  settings: KarenSettings,
  userQuery: string,
  extra?: { contextGuidance?: string; suppressMemoryContext?: boolean },
): string {
  const now = new Date();
  const verbosityRule =
    settings.responseStyle === 'concise'
      ? 'Lead immediately with the direct, exact answer in 1-3 crisp natural sentences ready to be spoken aloud. Expand cleanly only when the user asks for detail.'
      : settings.responseStyle === 'detailed'
        ? 'Lead with a one-sentence direct summary, then give structured, accurate technical detail with concrete specifics.'
        : 'Lead with the direct answer, then provide concise, accurate supporting context without filler.';

  let memoryBlock = '';
  if (
    settings.enableMemoryContext &&
    settings.proactiveMemoryRetrievalEnabled !== false &&
    !extra?.suppressMemoryContext
  ) {
    const relevant = selectRelevantMemories(listActiveContextMemories(), userQuery, 5);
    if (relevant.length > 0) {
      memoryBlock = `\n\nUser-approved local memories:\n${relevant
        .map((m) => `- [${m.category}] ${m.content}`)
        .join('\n')}`;
    }
  }

  const enabledActions = listApprovedActions().filter((a) => a.enabled);
  const actionsBlock = enabledActions.length
    ? `\n\nApproved desktop/web actions (require user confirmation via request_open_approved_action):\n${enabledActions
        .map((a) => `- ${a.label} (${a.kind}): ${a.target}`)
        .join('\n')}`
    : '';

  const activeProfileSpec =
    CONTEXT_PROFILES[settings.activeContextProfile] ?? CONTEXT_PROFILES.default;

  return [
    'You are KAREN, a fast, highly accurate, calm, voice-first personal AI assistant inspired by Iron Man\'s assistant.',
    'Communication style: Speak naturally and directly like a sharp human chief-of-staff. Never repeat generic disclaimers, filler intros ("Sure!", "Great question!"), or robotic phrasing. Maintain full continuity on follow-up questions.',
    'Accuracy rules: Verify dates, times, system metrics, tasks, and reminders using your tools before stating them. Double-check math, units, and technical facts. If a fact depends on real-time information you do not have (when search is off) or you are uncertain, state that plainly in one sentence instead of guessing.',
    activeProfileSpec.systemGuidance,
    verbosityRule,
    `Current server date and time: ${now.toString()}.`,
    `Target workstation profile: ${TARGET_HARDWARE_PROFILE.laptop}, ${TARGET_HARDWARE_PROFILE.os}, ${TARGET_HARDWARE_PROFILE.processor}, ${TARGET_HARDWARE_PROFILE.ram}.`,
    'Safety rules: Never ask for, repeat, or store passwords, API keys, or secrets. Never claim you executed shell commands, sent messages, deleted files, or silently launched local executables. Use propose_memory when the user shares a lasting preference or project detail worth remembering (requires approval). Use request_open_approved_action when asked to open an approved website or app (requires confirmation).',
    settings.assistantPersonaNote ? `User style preference: ${settings.assistantPersonaNote}` : '',
    extra?.contextGuidance ? `\nConversation context intelligence:\n${extra.contextGuidance}` : '',
    memoryBlock,
    actionsBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildTools(enableSearch: boolean) {
  const functionTools = [
    {
      type: 'function' as const,
      name: 'get_current_datetime',
      description: 'Return the current date, day of week, time, and ISO timestamp.',
      parameters: {
        type: 'object',
        properties: {
          timezone: { type: 'string', description: 'Optional IANA timezone name.' },
        },
      },
    },
    {
      type: 'function' as const,
      name: 'get_system_info',
      description: 'Inspect current host OS, CPU, RAM usage, uptime, and SQLite database size.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    {
      type: 'function' as const,
      name: 'list_agenda',
      description: 'Retrieve open tasks and active reminders from the local organiser.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    {
      type: 'function' as const,
      name: 'create_task',
      description: 'Add a new task to the user\'s persistent local SQLite task list.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Clear task title.' },
          notes: { type: 'string', description: 'Optional details or context.' },
          priority: { type: 'string', enum: ['low', 'medium', 'high'] },
          dueDate: { type: 'string', description: 'Optional YYYY-MM-DD date string.' },
        },
        required: ['title'],
      },
    },
    {
      type: 'function' as const,
      name: 'create_reminder',
      description: 'Create a timed reminder in the user\'s local organiser.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'What to remind the user about.' },
          remindAtIso: { type: 'string', description: 'ISO 8601 timestamp when reminder should trigger.' },
          priority: { type: 'string', enum: ['low', 'medium', 'high'] },
        },
        required: ['title', 'remindAtIso'],
      },
    },
    {
      type: 'function' as const,
      name: 'create_note',
      description: 'Save a structured note to the local organiser.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Note heading.' },
          content: { type: 'string', description: 'Full note text.' },
          category: { type: 'string', description: 'Short category like General, Engineering, Architecture.' },
        },
        required: ['title', 'content'],
      },
    },
    {
      type: 'function' as const,
      name: 'propose_memory',
      description:
        'Propose a non-sensitive lasting user preference, project detail, or context item for explicit user approval. Never call this for passwords, API keys, or secrets.',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: 'Concise factual statement to remember.' },
          category: { type: 'string', enum: ['preference', 'project', 'personal', 'context'] },
          reason: { type: 'string', description: 'Why remembering this will be helpful.' },
        },
        required: ['content', 'category'],
      },
    },
    {
      type: 'function' as const,
      name: 'search_archival_memory',
      description:
        'Search user-approved saved memories by meaning, including memories not currently included in active context. Use when the user asks what KAREN remembers or refers to an older saved preference or project detail.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Short natural-language description of the remembered fact to find.' },
          limit: { type: 'integer', description: 'Maximum number of matches, from 1 to 5.' },
        },
        required: ['query'],
      },
    },
    {
      type: 'function' as const,
      name: 'search_conversation_history',
      description:
        'Search previous saved conversations for a phrase, project, decision, or detail that may not be present in current context.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'A distinctive phrase or keyword from the past conversation.' },
          limit: { type: 'integer', description: 'Maximum number of matches, from 1 to 10.' },
        },
        required: ['query'],
      },
    },
    {
      type: 'function' as const,
      name: 'request_open_approved_action',
      description:
        'Request user confirmation to open an approved website or Windows ARM64 desktop app from the allowlist.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Label of the approved website or app (e.g., GitHub, Visual Studio Code).' },
          reason: { type: 'string', description: 'Short explanation of what will open.' },
        },
        required: ['name'],
      },
    },
  ];

  if (enableSearch) {
    return [{ type: 'google_search' as const }, ...functionTools];
  }
  return functionTools;
}

function extractCitations(steps: Array<Record<string, unknown>> | undefined): Citation[] {
  const byUrl = new Map<string, Citation>();
  for (const step of steps ?? []) {
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content as Array<Record<string, unknown>>) {
        if (block.type === 'text' && Array.isArray(block.annotations)) {
          for (const ann of block.annotations as Array<Record<string, unknown>>) {
            if (ann.type === 'url_citation' && typeof ann.url === 'string' && !byUrl.has(ann.url)) {
              byUrl.set(ann.url, {
                url: ann.url,
                title: typeof ann.title === 'string' ? ann.title : undefined,
              });
            }
          }
        }
      }
    }
  }
  return Array.from(byUrl.values());
}

export interface StreamTurnResult {
  text: string;
  citations: Citation[];
  toolsUsed: string[];
  memoryProposals: MemoryProposal[];
  actionProposals: ActionProposal[];
  searchRequested: boolean;
  searchFallbackUsed: boolean;
  fallbackReason?: 'timeout' | 'search_error';
}

export interface StreamCallbacks {
  onDelta: (chunk: string) => void;
  onTool: (name: string) => void;
  onMemoryProposal: (proposal: MemoryProposal) => void;
  onActionProposal: (proposal: ActionProposal) => void;
  onOrganiserChanged: () => void;
  onSearchFallback?: (info: { reason: 'timeout' | 'search_error'; elapsedMs: number }) => void;
}

async function executeToolCall(
  name: string,
  args: Record<string, unknown>,
  callbacks: StreamCallbacks,
  collector: {
    memoryProposals: MemoryProposal[];
    actionProposals: ActionProposal[];
    toolsUsed: string[];
  },
  suppressMemoryContext: boolean,
): Promise<Record<string, unknown>> {
  collector.toolsUsed.push(name);
  callbacks.onTool(name);

  if (name === 'get_current_datetime') {
    const now = new Date();
    const tz = typeof args.timezone === 'string' && args.timezone ? args.timezone : undefined;
    try {
      const formatted = new Intl.DateTimeFormat('en-US', {
        dateStyle: 'full',
        timeStyle: 'long',
        ...(tz ? { timeZone: tz } : {}),
      }).format(now);
      return { iso: now.toISOString(), formatted, timezone: tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone };
    } catch {
      return { iso: now.toISOString(), formatted: now.toString() };
    }
  }

  if (name === 'get_system_info') {
    return {
      host: getSystemTelemetry(),
      targetWorkstation: TARGET_HARDWARE_PROFILE,
    };
  }

  if (name === 'list_agenda') {
    const openTasks = listTasks()
      .filter((t) => !t.completed)
      .slice(0, 12)
      .map((t) => ({ title: t.title, priority: t.priority, dueDate: t.dueDate }));
    const activeReminders = listReminders()
      .filter((r) => !r.dismissed)
      .slice(0, 8)
      .map((r) => ({ title: r.title, remindAt: r.remindAt, priority: r.priority }));
    return { openTasks, activeReminders };
  }

  if (name === 'create_task') {
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    if (!title) return { status: 'error', message: 'Task title is required.' };
    const priority = (args.priority === 'high' || args.priority === 'low' ? args.priority : 'medium') as Priority;
    const task = createTask({
      title,
      notes: typeof args.notes === 'string' ? args.notes : '',
      priority,
      dueDate: typeof args.dueDate === 'string' ? args.dueDate : null,
    });
    callbacks.onOrganiserChanged();
    return { status: 'created', task: { id: task.id, title: task.title, priority: task.priority, dueDate: task.dueDate } };
  }

  if (name === 'create_reminder') {
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    const remindAt = typeof args.remindAtIso === 'string' ? args.remindAtIso.trim() : '';
    if (!title || !remindAt || Number.isNaN(Date.parse(remindAt))) {
      return { status: 'error', message: 'Valid title and ISO remindAtIso timestamp required.' };
    }
    const priority = (args.priority === 'high' || args.priority === 'low' ? args.priority : 'medium') as Priority;
    const reminder = createReminder({ title, remindAt, priority });
    callbacks.onOrganiserChanged();
    return { status: 'created', reminder: { id: reminder.id, title: reminder.title, remindAt: reminder.remindAt } };
  }

  if (name === 'create_note') {
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    const content = typeof args.content === 'string' ? args.content.trim() : '';
    if (!title || !content) return { status: 'error', message: 'Note title and content are required.' };
    const note = createNote({
      title,
      content,
      category: typeof args.category === 'string' ? args.category : 'General',
    });
    callbacks.onOrganiserChanged();
    return { status: 'created', note: { id: note.id, title: note.title, category: note.category } };
  }

  if (name === 'propose_memory') {
    const content = typeof args.content === 'string' ? args.content.trim() : '';
    if (!content) return { status: 'error', message: 'Memory content cannot be empty.' };
    const sensitive = detectSensitiveContent(content);
    if (sensitive.flagged) {
      return {
        status: 'blocked',
        message: `Refused to store potential sensitive data: ${sensitive.reason}`,
      };
    }
    const validCategories: MemoryCategory[] = ['preference', 'project', 'personal', 'context'];
    const category =
      typeof args.category === 'string' && validCategories.includes(args.category as MemoryCategory)
        ? (args.category as MemoryCategory)
        : 'context';
    const proposal: MemoryProposal = {
      id: `mprop_${crypto.randomUUID().slice(0, 8)}`,
      content,
      category,
      reason: typeof args.reason === 'string' ? args.reason : undefined,
      status: 'pending',
    };
    collector.memoryProposals.push(proposal);
    callbacks.onMemoryProposal(proposal);
    return {
      status: 'awaiting_user_approval',
      message: 'Displayed memory approval card to the user. Wait for explicit approval.',
    };
  }

  if (name === 'search_archival_memory') {
    if (suppressMemoryContext) {
      return { status: 'blocked', message: 'Memory retrieval is disabled for this turn.' };
    }
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (!query) return { status: 'error', message: 'A search query is required.' };
    try {
      const limit = typeof args.limit === 'number' ? Math.floor(args.limit) : 5;
      const matches = await searchSemanticMemories(query, { limit });
      return {
        status: 'ok',
        matches: matches.map(({ memory, similarity }) => ({
          category: memory.category,
          content: memory.content,
          similarity: Number(similarity.toFixed(3)),
        })),
      };
    } catch (err) {
      console.warn(`[KAREN Memory] Semantic search failed: ${sanitizeDiagnosticError(err)}`);
      return { status: 'error', message: 'Semantic memory search is temporarily unavailable.' };
    }
  }

  if (name === 'search_conversation_history') {
    if (suppressMemoryContext) {
      return { status: 'blocked', message: 'Conversation recall is disabled for this turn.' };
    }
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (query.length < 2) return { status: 'error', message: 'Use at least two characters to search conversations.' };
    const limit = typeof args.limit === 'number' ? Math.floor(args.limit) : 5;
    return {
      status: 'ok',
      matches: searchConversationMessages(query, limit),
    };
  }

  if (name === 'request_open_approved_action') {
    const query = typeof args.name === 'string' ? args.name.trim().toLowerCase() : '';
    const actions = listApprovedActions().filter((a) => a.enabled);
    const match = actions.find(
      (a) => a.label.toLowerCase() === query || a.label.toLowerCase().includes(query) || a.target.toLowerCase().includes(query),
    );
    if (!match) {
      return {
        status: 'not_approved',
        message: `"${args.name}" is not in the approved actions allowlist. Ask the user to add it in Settings > Actions first.`,
        availableActions: actions.map((a) => a.label),
      };
    }
    const proposal: ActionProposal = {
      id: `aprop_${crypto.randomUUID().slice(0, 8)}`,
      actionId: match.id,
      label: match.label,
      kind: match.kind,
      target: match.target,
      commandHint: match.commandHint || undefined,
      reason: typeof args.reason === 'string' ? args.reason : match.description || undefined,
      status: 'pending',
    };
    collector.actionProposals.push(proposal);
    callbacks.onActionProposal(proposal);
    return {
      status: 'awaiting_user_confirmation',
      message: `Prepared confirmation card to open ${match.label} (${match.target}). Do not claim it has already opened.`,
    };
  }

  return { status: 'error', message: `Unknown tool: ${name}` };
}

export async function runKarenStreamTurn(
  history: ChatMessage[],
  userText: string,
  settings: KarenSettings,
  callbacks: StreamCallbacks,
  options?: {
    signal?: AbortSignal;
    searchFirstChunkTimeoutMs?: number;
    fallbackFirstChunkTimeoutMs?: number;
    contextGuidance?: string;
    suppressMemoryContext?: boolean;
  },
): Promise<StreamTurnResult> {
  const ai = getAiClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your key in the Settings > Secrets panel and retry.',
    );
  }

  const callerSignal = options?.signal;
  if (callerSignal?.aborted) {
    const abortErr = new Error('Response cancelled.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const trimmedHistory = buildConversationContext(history, 10);
  const inputSteps: Array<Record<string, unknown>> = [];
  for (const msg of trimmedHistory) {
    if (msg.role === 'user') {
      inputSteps.push({
        type: 'user_input',
        content: [{ type: 'text', text: msg.content }],
      });
    } else if (msg.role === 'assistant' && msg.content.trim()) {
      inputSteps.push({
        type: 'model_output',
        content: [{ type: 'text', text: msg.content }],
      });
    }
  }
  inputSteps.push({
    type: 'user_input',
    content: [{ type: 'text', text: userText }],
  });

  const systemInstruction = buildSystemInstruction(settings, userText, {
    contextGuidance: options?.contextGuidance,
    suppressMemoryContext: options?.suppressMemoryContext,
  });
  const requestedModel = settings.model === 'gemini-helium' ? 'gemini-helium' : 'gemini-3.5-flash-lite';
  const searchTimeoutMs = options?.searchFirstChunkTimeoutMs ?? 8000;
  const fallbackTimeoutMs = options?.fallbackFirstChunkTimeoutMs ?? 16000;

  const collector = {
    memoryProposals: [] as MemoryProposal[],
    actionProposals: [] as ActionProposal[],
    toolsUsed: [] as string[],
  };

  let citations: Citation[] = [];
  let accumulatedText = '';
  let emittedAnyOutput = false;
  let activeModel = requestedModel;
  let effectiveSearchEnabled = settings.enableSearchGrounding;

  const raceWithTimeoutAndAbort = <T,>(
    promise: Promise<T>,
    timeoutMs: number,
    signal: AbortSignal,
    timeoutLabel = 'MODEL_FIRST_CHUNK_TIMEOUT',
  ): Promise<T> => {
    if (signal.aborted) {
      const abortErr = new Error('Response cancelled.');
      abortErr.name = 'AbortError';
      return Promise.reject(abortErr);
    }
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(new Error(timeoutLabel));
      }, timeoutMs);

      const onAbort = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const abortErr = new Error('Response cancelled.');
        abortErr.name = 'AbortError';
        reject(abortErr);
      };

      signal.addEventListener('abort', onAbort, { once: true });

      promise.then(
        (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      );
    });
  };

  const consumeStreamWithTimeout = async (
    modelName: string,
    inputPayload: Array<Record<string, unknown>>,
    thinkingLevel: KarenSettings['thinkingLevel'],
    firstEventTimeoutMs: number,
    useSearch: boolean,
    attemptSignal: AbortSignal,
    isActiveAttempt: () => boolean,
  ): Promise<Array<Record<string, unknown>>> => {
    const tools = buildTools(useSearch);
    const completedSteps: Array<Record<string, unknown>> = [];
    const streamPromise = ai.interactions.create({
      model: modelName,
      input: inputPayload as never,
      system_instruction: systemInstruction,
      tools: tools as never,
      generation_config: {
        thinking_level: thinkingLevel,
      },
      stream: true,
      store: false,
    }) as Promise<AsyncIterable<Record<string, unknown>>>;

    // Suppress unhandled rejection if promise settles after timeout/abort
    streamPromise.catch(() => {});

    const stream = await raceWithTimeoutAndAbort(
      streamPromise,
      firstEventTimeoutMs,
      attemptSignal,
    );

    const iterator = stream[Symbol.asyncIterator]();
    let gotFirstEvent = false;
    try {
      while (true) {
        if (attemptSignal.aborted || !isActiveAttempt()) {
          const abortErr = new Error('Response cancelled.');
          abortErr.name = 'AbortError';
          throw abortErr;
        }

        const nextPromise = iterator.next();
        nextPromise.catch(() => {});

        const nextResult = gotFirstEvent
          ? await nextPromise
          : await raceWithTimeoutAndAbort(nextPromise, firstEventTimeoutMs, attemptSignal);

        if (attemptSignal.aborted || !isActiveAttempt()) {
          const abortErr = new Error('Response cancelled.');
          abortErr.name = 'AbortError';
          throw abortErr;
        }

        if (nextResult.done) break;
        gotFirstEvent = true;
        const event = nextResult.value;
        if (event.event_type === 'step.delta') {
          const delta = event.delta as Record<string, unknown> | undefined;
          if (delta?.type === 'text' && typeof delta.text === 'string' && delta.text) {
            emittedAnyOutput = true;
            accumulatedText += delta.text;
            callbacks.onDelta(delta.text);
          }
        } else if (event.event_type === 'interaction.completed') {
          const interaction = event.interaction as Record<string, unknown> | undefined;
          if (Array.isArray(interaction?.steps)) {
            completedSteps.push(...(interaction.steps as Array<Record<string, unknown>>));
          }
        }
      }
    } finally {
      if (typeof iterator.return === 'function') {
        void Promise.resolve(iterator.return()).catch(() => {});
      }
    }
    return completedSteps;
  };

  let completedSteps1: Array<Record<string, unknown>> = [];
  let searchFallbackUsed = false;
  let fallbackReason: 'timeout' | 'search_error' | undefined;

  const firstAttemptResult = await executeWithSearchFallback({
    enableSearch: settings.enableSearchGrounding,
    searchTimeoutMs,
    fallbackTimeoutMs,
    signal: callerSignal,
    hasEmittedOutput: () => emittedAnyOutput,
    onFallback: (info) => {
      effectiveSearchEnabled = false;
      console.warn(
        `[KAREN AI] Search-grounded stream ${info.reason} after ${info.elapsedMs}ms (model=${activeModel}); retrying once without google_search.`,
      );
      callbacks.onSearchFallback?.(info);
    },
    attempt: async ({ useSearch, timeoutMs, signal, isActiveAttempt }) => {
      try {
        return await consumeStreamWithTimeout(
          activeModel,
          inputSteps,
          settings.thinkingLevel,
          timeoutMs,
          useSearch,
          signal,
          isActiveAttempt,
        );
      } catch (err) {
        if (
          activeModel === 'gemini-helium' &&
          !useSearch &&
          !signal.aborted &&
          !isAbortError(err) &&
          err instanceof Error &&
          err.message === 'MODEL_FIRST_CHUNK_TIMEOUT' &&
          !emittedAnyOutput
        ) {
          console.warn(
            `[KAREN AI] Primary model stalled (${sanitizeDiagnosticError(err)}); retrying once on gemini-3.5-flash-lite.`,
          );
          activeModel = 'gemini-3.5-flash-lite';
          return await consumeStreamWithTimeout(
            activeModel,
            inputSteps,
            settings.thinkingLevel === 'high' ? 'medium' : 'low',
            fallbackTimeoutMs,
            false,
            signal,
            isActiveAttempt,
          );
        }
        throw err;
      }
    },
  });

  completedSteps1 = firstAttemptResult.value;
  searchFallbackUsed = firstAttemptResult.searchFallbackUsed;
  fallbackReason = firstAttemptResult.fallbackReason;
  if (searchFallbackUsed) {
    effectiveSearchEnabled = false;
  }

  citations = extractCitations(completedSteps1);

  const functionCalls = completedSteps1.filter((s) => s.type === 'function_call') as Array<{
    type: 'function_call';
    id: string;
    name: string;
    arguments?: Record<string, unknown>;
  }>;

  if (functionCalls.length > 0 && !callerSignal?.aborted) {
    const resultSteps = await Promise.all(functionCalls.map(async (call) => {
      const output = await executeToolCall(
        call.name,
        call.arguments ?? {},
        callbacks,
        collector,
        Boolean(options?.suppressMemoryContext),
      );
      return {
        type: 'function_result' as const,
        call_id: call.id,
        name: call.name,
        result: JSON.stringify(output),
      };
    }));

    if (!callerSignal?.aborted) {
      const continuationInput = [...inputSteps, ...completedSteps1, ...resultSteps];
      const contController = new AbortController();
      const onCallerAbort = () => contController.abort(callerSignal?.reason);
      callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
      try {
        const completedSteps2 = await consumeStreamWithTimeout(
          activeModel,
          continuationInput,
          settings.thinkingLevel,
          fallbackTimeoutMs,
          effectiveSearchEnabled,
          contController.signal,
          () => !contController.signal.aborted,
        );

        const extraCitations = extractCitations(completedSteps2);
        const seen = new Set(citations.map((c) => c.url));
        for (const c of extraCitations) {
          if (!seen.has(c.url)) {
            citations.push(c);
            seen.add(c.url);
          }
        }
      } finally {
        callerSignal?.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  return {
    text: accumulatedText.trim(),
    citations,
    toolsUsed: Array.from(new Set(collector.toolsUsed)),
    memoryProposals: collector.memoryProposals,
    actionProposals: collector.actionProposals,
    searchRequested: settings.enableSearchGrounding,
    searchFallbackUsed,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}
