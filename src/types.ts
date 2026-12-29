export type NavSection =
  | 'dashboard'
  | 'conversation'
  | 'vision'
  | 'hud'
  | 'organiser'
  | 'memory'
  | 'voice'
  | 'settings';

export type AssistantActivity = 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';

export type Priority = 'low' | 'medium' | 'high';

export type MemoryCategory =
  | 'preference'
  | 'project'
  | 'personal'
  | 'context'
  | 'visual_observation'
  | 'college_note'
  | 'shopping_note';

export type MemoryRetentionPolicy = 'permanent' | '90d' | '30d' | '7d' | 'session';

export type MemorySyncStatus =
  | 'local_only'
  | 'pending_sync'
  | 'synced'
  | 'conflict'
  | 'pending_delete';

export type ContextProfileId = 'default' | 'college' | 'supermarket' | 'outdoor' | 'library';

export type CloudNoteCategory = 'general' | 'college' | 'shopping' | 'architecture' | 'engineering';

export interface ApiUsageSnapshot {
  dateKey: string;
  requestCount: number;
  visionCount: number;
  voiceCount: number;
  estimatedUsd: number;
  dailyRequestLimit: number;
  dailySpendLimitUsd: number;
  limitReached: boolean;
  reason?: string;
}

export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export type AllowedModel = 'gemini-helium' | 'gemini-3.5-flash-lite';

export interface Citation {
  url: string;
  title?: string;
}

export interface MemoryProposal {
  id: string;
  content: string;
  category: MemoryCategory;
  reason?: string;
  status: 'pending' | 'approved' | 'dismissed';
}

export interface ActionProposal {
  id: string;
  actionId: string;
  label: string;
  kind: 'website' | 'desktop_app';
  target: string;
  commandHint?: string;
  reason?: string;
  status: 'pending' | 'confirmed' | 'cancelled';
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  citations?: Citation[];
  toolsUsed?: string[];
  memoryProposals?: MemoryProposal[];
  actionProposals?: ActionProposal[];
  error?: string;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface MemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  includeInContext: boolean;
  source: 'manual' | 'approved_proposal';
  createdAt: string;
  updatedAt: string;
  tags?: string[];
  retentionPolicy?: MemoryRetentionPolicy;
  expiresAt?: string | null;
  version?: number;
  syncStatus?: MemorySyncStatus;
  deletedAt?: string | null;
  encrypted?: boolean;
}

export interface MemoryEncryptionStatus {
  enabled: boolean;
  algorithm: 'aes-256-gcm' | 'none';
  keySource: 'env' | 'none';
  honestDisclosure: string;
}

export interface MemoryStoreStatusResponse {
  summary: {
    totalActive: number;
    inContextCount: number;
    expiredCount: number;
    pendingSyncCount: number;
    pendingDeleteCount: number;
    conflictCount: number;
    encryptedCount: number;
    approxBytes: number;
    byCategory: Record<string, number>;
  };
  encryption: MemoryEncryptionStatus;
  pendingTombstones: Array<{ id: string; deletedAt: string }>;
}

export interface ProactiveSuggestion {
  id: string;
  kind: 'reminder' | 'project_task' | 'memory_context' | 'notification';
  title: string;
  body: string;
  priority: Priority;
  requiresConfirmation: boolean;
  createdAt: string;
  relatedId?: string;
}

export interface CloudAiDiagnostics {
  totalRequests: number;
  dedupedRequests: number;
  staleSuppressed: number;
  failedRequests: number;
  fallbackToNoSearch: number;
  lastLatencyMs: number | null;
  lastModel: AllowedModel | null;
  inFlightConversations: number;
}

export interface TaskItem {
  id: string;
  title: string;
  notes: string;
  priority: Priority;
  dueDate: string | null;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReminderItem {
  id: string;
  title: string;
  remindAt: string;
  priority: Priority;
  dismissed: boolean;
  createdAt: string;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  category: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovedAction {
  id: string;
  label: string;
  kind: 'website' | 'desktop_app';
  target: string;
  commandHint: string;
  description: string;
  requiresConfirmation: boolean;
  enabled: boolean;
  createdAt: string;
}

export type NeuralVoiceId = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export type CameraConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'paused'
  | 'error';

export type CameraSourceMode = 'ip_webcam' | 'browser_webcam' | 'uploaded_image';

export interface CameraStatusInfo {
  state: CameraConnectionState;
  configured: boolean;
  sourceMode: CameraSourceMode;
  lastFrameAt: string | null;
  lastFrameBytes: number;
  lastFrameMime: string | null;
  consecutiveErrors: number;
  lastError: string | null;
  lastLatencyMs: number | null;
}

export interface VisionAnalysisResult {
  id: string;
  question: string;
  answer: string;
  model: AllowedModel;
  analyzedAt: string;
  durationMs: number;
  skippedDuplicate?: boolean;
  sourceMode: CameraSourceMode;
  frameWidth?: number;
  frameHeight?: number;
}

export interface KarenSettings {
  model: AllowedModel;
  thinkingLevel: ThinkingLevel;
  responseStyle: 'concise' | 'balanced' | 'detailed';
  enableSearchGrounding: boolean;
  enableMemoryContext: boolean;
  assistantPersonaNote: string;
  voiceName: string;
  neuralVoice: NeuralVoiceId;
  useNeuralTts: boolean;
  voiceRate: number;
  voicePitch: number;
  autoSpeak: boolean;
  autoSendOnSilence: boolean;
  sttLanguage: string;
  wakeWordEnabled: boolean;
  wakePhrase: string;
  confirmActions: boolean;
  cameraUrl: string;
  cameraTimeoutMs: number;
  visionModel: AllowedModel;
  visionIntervalSec: number;
  visionAutoSpeak: boolean;
  hudServerUrl: string;
  hudIntervalSec: number;
  hudHideSensitiveNotifications: boolean;
  activeContextProfile: ContextProfileId;
  lowBandwidthMode: boolean;
  dailyRequestLimit: number;
  dailySpendLimitUsd: number;
  memorySyncEnabled: boolean;
  defaultMemoryRetention: MemoryRetentionPolicy;
  proactiveSuggestionsEnabled: boolean;
  proactiveNotificationsEnabled: boolean;
  proactiveRemindersEnabled: boolean;
  proactiveProjectAssistEnabled: boolean;
  proactiveMemoryRetrievalEnabled: boolean;
}

export type HudDisplayMode = 'camera_hud' | 'fullscreen_vision';

export type HudCameraFacing = 'environment' | 'user';

export type HudWsConnectionState = 'disconnected' | 'connecting' | 'connected' | 'auth_required' | 'error';

export type HudBoundingBox = [number, number, number, number]; // [ymin, xmin, ymax, xmax] normalized 0..1000

export interface HudDetectedObject {
  label: string;
  confidence?: number;
  box?: HudBoundingBox;
}

export interface HudVisionResult {
  id: string;
  question: string;
  sceneSummary: string;
  observation: string;
  spatialNote?: string;
  ocrText?: string;
  objects: HudDetectedObject[];
  uncertain: boolean;
  model: AllowedModel;
  analyzedAt: string;
  durationMs: number;
  skippedDuplicate?: boolean;
  frameWidth?: number;
  frameHeight?: number;
  sourceMode: CameraSourceMode;
}

export interface HudWsMessage {
  type: 'hud:init' | 'hud:status' | 'hud:analysis' | 'hud:error' | 'hud:privacy_shutdown' | 'hud:pong';
  timestamp: string;
  payload?: {
    inFlight?: boolean;
    paused?: boolean;
    privacyLocked?: boolean;
    authEnabled?: boolean;
    analysis?: HudVisionResult;
    message?: string;
    connectedClients?: number;
  };
}

export interface HudConfigInfo {
  authEnabled: boolean;
  wsPath: string;
  tokenPreview: string | null;
  requiresHttpsForMobileCamera: boolean;
  connectedClients?: number;
  status?: {
    inFlight: boolean;
    paused: boolean;
    privacyLocked: boolean;
  };
}

export interface SystemTelemetry {
  platform: string;
  osType: string;
  osRelease: string;
  arch: string;
  hostname: string;
  cpuModel: string;
  cpuCores: number;
  totalMemoryGb: number;
  freeMemoryGb: number;
  usedMemoryPercent: number;
  uptimeSeconds: number;
  nodeVersion: string;
  databasePath: string;
  databaseSizeKb: number;
  timestamp: string;
}

export interface ServerStatus {
  online: boolean;
  aiConfigured: boolean;
  activeModel: AllowedModel;
  databaseReady: boolean;
  counts: {
    conversations: number;
    memories: number;
    openTasks: number;
    activeReminders: number;
    notes: number;
    approvedActions: number;
  };
  targetHardwareProfile: {
    laptop: string;
    os: string;
    processor: string;
    ram: string;
    architecture: string;
  };
}
