import type {
  ActionProposal,
  ApiUsageSnapshot,
  ApprovedAction,
  CameraSourceMode,
  CameraStatusInfo,
  ChatMessage,
  CloudAiDiagnostics,
  Conversation,
  HudConfigInfo,
  HudVisionResult,
  KarenSettings,
  MemoryCategory,
  MemoryItem,
  MemoryProposal,
  MemoryRetentionPolicy,
  MemoryStoreStatusResponse,
  MemorySyncStatus,
  NoteItem,
  Priority,
  ProactiveSuggestion,
  ReminderItem,
  ServerStatus,
  SystemTelemetry,
  TaskItem,
  VisionAnalysisResult,
} from '../types';
import type { VisualContextSnapshot } from './contextManager';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(data?.error || `Request failed (${response.status})`);
  }
  return data as T;
}

export const api = {
  getStatus: () => requestJson<ServerStatus>('/api/status'),
  getSystem: () => requestJson<SystemTelemetry>('/api/system'),
  getSettings: () => requestJson<KarenSettings>('/api/settings'),
  updateSettings: (patch: Partial<KarenSettings>) =>
    requestJson<KarenSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  getUsage: () => requestJson<ApiUsageSnapshot>('/api/usage'),
  getOrchestratorStatus: () => requestJson<CloudAiDiagnostics>('/api/orchestrator/status'),
  getProactiveSuggestions: (params?: { topic?: string; tz?: string }) => {
    const qs = new URLSearchParams();
    if (params?.topic) qs.set('topic', params.topic);
    if (params?.tz) qs.set('tz', params.tz);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ privacyLocked: boolean; suggestions: ProactiveSuggestion[] }>(
      `/api/proactive/suggestions${suffix}`,
    );
  },
  searchArchive: (payload: { query: string; mode?: 'all' | 'yesterday' }) =>
    requestJson<{
      query: string;
      mode: string;
      memories: MemoryItem[];
      notes: NoteItem[];
      conversations: Conversation[];
    }>('/api/memory/search', { method: 'POST', body: JSON.stringify(payload) }),

  listConversations: () => requestJson<Conversation[]>('/api/conversations'),
  createConversation: (title?: string) =>
    requestJson<Conversation>('/api/conversations', { method: 'POST', body: JSON.stringify({ title }) }),
  renameConversation: (id: string, title: string) =>
    requestJson<Conversation>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }),
  resetConversationContext: (id: string) =>
    requestJson<{ ok: boolean; resetAt: string }>(
      `/api/conversations/${encodeURIComponent(id)}/reset-context`,
      { method: 'POST' },
    ),
  deleteConversation: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  clearConversations: () =>
    requestJson<{ cleared: boolean }>('/api/conversations', { method: 'DELETE' }),
  listMessages: (conversationId: string) =>
    requestJson<ChatMessage[]>(`/api/conversations/${encodeURIComponent(conversationId)}/messages`),
  resolveProposal: (
    messageId: string,
    payload: {
      conversationId: string;
      proposalType: 'memory' | 'action';
      proposalId: string;
      resolution: 'approved' | 'dismissed' | 'confirmed' | 'cancelled';
    },
  ) =>
    requestJson<{
      ok: boolean;
      savedMemory: MemoryItem | null;
      memoryProposals?: MemoryProposal[];
      actionProposals?: ActionProposal[];
    }>(`/api/messages/${encodeURIComponent(messageId)}/proposals/resolve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listMemories: () => requestJson<MemoryItem[]>('/api/memories'),
  getMemoryStatus: () => requestJson<MemoryStoreStatusResponse>('/api/memories/status'),
  createMemory: (
    content: string,
    category: MemoryCategory,
    options?: { retentionPolicy?: MemoryRetentionPolicy; tags?: string[] },
  ) =>
    requestJson<MemoryItem>('/api/memories', {
      method: 'POST',
      body: JSON.stringify({ content, category, ...options }),
    }),
  updateMemory: (
    id: string,
    patch: Partial<Pick<MemoryItem, 'content' | 'category' | 'includeInContext' | 'retentionPolicy' | 'tags'>>,
  ) =>
    requestJson<MemoryItem>(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteMemory: (id: string, signedIn = false) =>
    requestJson<{
      deleted: boolean;
      deletionPlan?: {
        localDeleted: boolean;
        requiresCloudDelete: boolean;
        tombstoneCreated: boolean;
        userConfirmationMessage: string;
      };
    }>(`/api/memories/${encodeURIComponent(id)}${signedIn ? '?signedIn=true' : ''}`, { method: 'DELETE' }),
  clearMemories: (category: MemoryCategory | 'all' = 'all') =>
    requestJson<{ deletedCount: number; tombstonedIds: string[]; message: string }>('/api/memories/clear', {
      method: 'POST',
      body: JSON.stringify({ category }),
    }),
  confirmMemoryTombstones: (ids: string[]) =>
    requestJson<{ confirmed: number; remaining: number }>('/api/memories/tombstones/confirm', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  markMemoriesSyncStatus: (ids: string[], syncStatus: MemorySyncStatus) =>
    requestJson<{ updated: number; syncStatus: MemorySyncStatus }>('/api/memories/sync-mark', {
      method: 'POST',
      body: JSON.stringify({ ids, syncStatus }),
    }),

  listTasks: () => requestJson<TaskItem[]>('/api/tasks'),
  createTask: (input: { title: string; notes?: string; priority: Priority; dueDate?: string | null }) =>
    requestJson<TaskItem>('/api/tasks', { method: 'POST', body: JSON.stringify(input) }),
  updateTask: (id: string, patch: Partial<TaskItem>) =>
    requestJson<TaskItem>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteTask: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listReminders: () => requestJson<ReminderItem[]>('/api/reminders'),
  createReminder: (input: { title: string; remindAt: string; priority: Priority }) =>
    requestJson<ReminderItem>('/api/reminders', { method: 'POST', body: JSON.stringify(input) }),
  updateReminder: (id: string, patch: Partial<ReminderItem>) =>
    requestJson<ReminderItem>(`/api/reminders/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteReminder: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/reminders/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listNotes: () => requestJson<NoteItem[]>('/api/notes'),
  createNote: (input: { title: string; content: string; category?: string }) =>
    requestJson<NoteItem>('/api/notes', { method: 'POST', body: JSON.stringify(input) }),
  updateNote: (id: string, patch: Partial<NoteItem>) =>
    requestJson<NoteItem>(`/api/notes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteNote: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listActions: () => requestJson<ApprovedAction[]>('/api/actions'),
  createAction: (input: {
    label: string;
    kind: 'website' | 'desktop_app';
    target: string;
    commandHint?: string;
    description?: string;
    requiresConfirmation?: boolean;
  }) => requestJson<ApprovedAction>('/api/actions', { method: 'POST', body: JSON.stringify(input) }),
  toggleAction: (id: string, enabled: boolean) =>
    requestJson<ApprovedAction>(`/api/actions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),
  deleteAction: (id: string) =>
    requestJson<{ deleted: boolean }>(`/api/actions/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  transcribeAudio: (
    payload: { audioBase64: string; mimeType: string; language?: string },
    options?: { signal?: AbortSignal },
  ) =>
    requestJson<{ text: string }>('/api/transcribe', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: options?.signal,
    }),

  getVisionStatus: () =>
    requestJson<{
      camera: CameraStatusInfo;
      inFlight: boolean;
      paused: boolean;
      lastResult: VisionAnalysisResult | null;
      resolvedIntervalSec: number;
      resolvedModel: string;
      resolvedTimeoutMs: number;
      configError: string | null;
    }>('/api/vision/status'),

  testCameraConnection: () =>
    requestJson<{
      ok: boolean;
      status: CameraStatusInfo;
      frameBytes: number;
      mimeType: string;
      latencyMs: number;
    }>('/api/camera/test', { method: 'POST' }),

  controlCamera: (action: 'pause' | 'resume' | 'stop') =>
    requestJson<{
      camera: CameraStatusInfo;
      inFlight: boolean;
      paused: boolean;
    }>('/api/camera/control', {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),

  analyzeVision: (payload: {
    question?: string;
    force?: boolean;
    imageBase64?: string;
    sourceMode?: CameraSourceMode;
    width?: number;
    height?: number;
  }) =>
    requestJson<VisionAnalysisResult>('/api/vision/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getHudConfig: (baseUrl = '') =>
    requestJson<HudConfigInfo>(`${baseUrl.replace(/\/+$/, '')}/api/hud/config`),

  rotateHudToken: (baseUrl = '') =>
    requestJson<{ authEnabled: boolean; token: string; tokenPreview: string }>(
      `${baseUrl.replace(/\/+$/, '')}/api/hud/token/rotate`,
      { method: 'POST' },
    ),

  clearHudToken: (baseUrl = '') =>
    requestJson<{ authEnabled: boolean; tokenPreview: null }>(
      `${baseUrl.replace(/\/+$/, '')}/api/hud/token/clear`,
      { method: 'POST' },
    ),

  hudPrivacyShutdown: (baseUrl = '', token = '') =>
    requestJson<{ ok: boolean }>(`${baseUrl.replace(/\/+$/, '')}/api/hud/privacy-shutdown`, {
      method: 'POST',
      headers: token.trim() ? { Authorization: `Bearer ${token.trim()}` } : undefined,
    }),

  hudPrivacyReset: (baseUrl = '', token = '') =>
    requestJson<{ ok: boolean }>(`${baseUrl.replace(/\/+$/, '')}/api/hud/privacy-reset`, {
      method: 'POST',
      headers: token.trim() ? { Authorization: `Bearer ${token.trim()}` } : undefined,
    }),

  analyzeHudFrame: (
    payload: {
      imageBase64: string;
      question?: string;
      force?: boolean;
      sourceMode: CameraSourceMode;
      width?: number;
      height?: number;
    },
    options?: { baseUrl?: string; token?: string; signal?: AbortSignal },
  ) => {
    const base = (options?.baseUrl ?? '').replace(/\/+$/, '');
    const headers: Record<string, string> = {};
    if (options?.token?.trim()) {
      headers.Authorization = `Bearer ${options.token.trim()}`;
    }
    return requestJson<HudVisionResult>(`${base}/api/vision/hud/analyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: options?.signal,
    });
  },
};

export interface StreamHandlers {
  onStart?: (data: { conversation: Conversation; userMessage: ChatMessage }) => void;
  onDelta?: (text: string) => void;
  onTool?: (name: string) => void;
  onMemoryProposal?: (proposal: MemoryProposal) => void;
  onActionProposal?: (proposal: ActionProposal) => void;
  onOrganiserChanged?: () => void;
  onSearchFallback?: (data: { searchDisabledForTurn: boolean; reason: string; elapsedMs: number }) => void;
  onDone?: (data: {
    assistantMessage: ChatMessage;
    conversation: Conversation | null;
    searchRequested?: boolean;
    searchFallbackUsed?: boolean;
    fallbackReason?: string;
  }) => void;
  onError?: (data: { message: string; assistantMessage?: ChatMessage }) => void;
}

export async function streamChat(
  payload: { conversationId: string | null; prompt: string; visualContext?: VisualContextSnapshot | null },
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => '');
    let message = `Request failed (${response.status})`;
    try {
      const parsed = JSON.parse(errText);
      if (parsed?.error) message = parsed.error;
    } catch {
      if (errText) message = errText;
    }
    handlers.onError?.({ message });
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchBlock = (block: string) => {
    const lines = block.split('\n');
    let eventName = 'message';
    let dataLine = '';
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLine += line.slice(5).trim();
      }
    }
    if (!dataLine) return;
    const data = JSON.parse(dataLine);
    if (eventName === 'start') handlers.onStart?.(data);
    else if (eventName === 'delta') handlers.onDelta?.(data.text ?? '');
    else if (eventName === 'tool') handlers.onTool?.(data.name ?? '');
    else if (eventName === 'memory_proposal') handlers.onMemoryProposal?.(data.proposal);
    else if (eventName === 'action_proposal') handlers.onActionProposal?.(data.proposal);
    else if (eventName === 'organiser_changed') handlers.onOrganiserChanged?.();
    else if (eventName === 'search_fallback') handlers.onSearchFallback?.(data);
    else if (eventName === 'done') handlers.onDone?.(data);
    else if (eventName === 'error') handlers.onError?.(data);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let separatorIdx = buffer.indexOf('\n\n');
    while (separatorIdx !== -1) {
      const block = buffer.slice(0, separatorIdx).trim();
      buffer = buffer.slice(separatorIdx + 2);
      if (block) dispatchBlock(block);
      separatorIdx = buffer.indexOf('\n\n');
    }
  }
}

export async function streamTts(
  payload: { text: string; voice: string; language?: string },
  handlers: {
    onAudioChunk: (base64Pcm: string) => void;
    onDone?: () => void;
    onError?: (message: string) => void;
  },
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch('/api/tts/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok || !response.body) {
    handlers.onError?.(`Speech stream failed (${response.status})`);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchBlock = (block: string) => {
    const lines = block.split('\n');
    let eventName = 'message';
    let dataLine = '';
    for (const line of lines) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
    }
    if (!dataLine) return;
    const data = JSON.parse(dataLine);
    if (eventName === 'audio' && typeof data.data === 'string') handlers.onAudioChunk(data.data);
    else if (eventName === 'done') handlers.onDone?.();
    else if (eventName === 'error') handlers.onError?.(data.message ?? 'TTS error');
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep = buffer.indexOf('\n\n');
    while (sep !== -1) {
      const block = buffer.slice(0, sep).trim();
      buffer = buffer.slice(sep + 2);
      if (block) dispatchBlock(block);
      sep = buffer.indexOf('\n\n');
    }
  }
}
