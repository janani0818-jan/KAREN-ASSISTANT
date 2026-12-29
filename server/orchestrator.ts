import {
  buildContextEnvelope,
  formatContextGuidance,
  type ConversationContextEnvelope,
  type VisualContextSnapshot,
} from '../src/lib/contextManager.ts';
import type {
  AllowedModel,
  ChatMessage,
  CloudAiDiagnostics,
  KarenSettings,
} from '../src/types.ts';
import {
  runKarenStreamTurn,
  type StreamCallbacks,
  type StreamTurnResult,
} from './ai.ts';

export type OrchestratorRunner = (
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
) => Promise<StreamTurnResult>;

export interface OrchestrateChatRequest {
  conversationId: string;
  history: ChatMessage[];
  userText: string;
  settings: KarenSettings;
  callbacks: StreamCallbacks;
  visualContext?: VisualContextSnapshot | null;
  contextResetAt?: string | null;
  privacyLocked?: boolean;
  signal?: AbortSignal;
  runner?: OrchestratorRunner;
}

export interface OrchestratedChatResult extends StreamTurnResult {
  envelope: ConversationContextEnvelope;
  latencyMs: number;
  suppressedStale: boolean;
  model: AllowedModel;
}

interface InFlightTurn {
  normalizedText: string;
  seq: number;
  startedAt: number;
}

const MAX_OUTPUT_CHARS = 32_000;

export class CloudAiOrchestrator {
  private readonly seqByConv = new Map<string, number>();
  private readonly inFlightByConv = new Map<string, InFlightTurn>();
  private stats = {
    totalRequests: 0,
    dedupedRequests: 0,
    staleSuppressed: 0,
    failedRequests: 0,
    fallbackToNoSearch: 0,
    lastLatencyMs: null as number | null,
    lastModel: null as AllowedModel | null,
  };

  getDiagnostics(): CloudAiDiagnostics {
    return {
      ...this.stats,
      inFlightConversations: this.inFlightByConv.size,
    };
  }

  resetForTesting(): void {
    this.seqByConv.clear();
    this.inFlightByConv.clear();
    this.stats = {
      totalRequests: 0,
      dedupedRequests: 0,
      staleSuppressed: 0,
      failedRequests: 0,
      fallbackToNoSearch: 0,
      lastLatencyMs: null,
      lastModel: null,
    };
  }

  async orchestrateChatTurn(req: OrchestrateChatRequest): Promise<OrchestratedChatResult> {
    const normalizedText = req.userText.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!normalizedText) {
      throw new Error('Message text cannot be empty.');
    }

    const active = this.inFlightByConv.get(req.conversationId);
    // Reject identical duplicate submits while an identical turn is already running
    if (active && active.normalizedText === normalizedText && Date.now() - active.startedAt < 15_000) {
      this.stats.dedupedRequests += 1;
      const err = new Error('Duplicate request ignored while an identical message is already processing.');
      (err as Error & { code?: string }).code = 'DUPLICATE_IN_FLIGHT';
      throw err;
    }

    const seq = (this.seqByConv.get(req.conversationId) ?? 0) + 1;
    this.seqByConv.set(req.conversationId, seq);
    this.inFlightByConv.set(req.conversationId, {
      normalizedText,
      seq,
      startedAt: Date.now(),
    });
    this.stats.totalRequests += 1;

    const privacyLocked = Boolean(req.privacyLocked);
    const envelope = buildContextEnvelope({
      conversationId: req.conversationId,
      history: req.history,
      userText: req.userText,
      visualContext: privacyLocked ? null : req.visualContext,
      privacyLocked,
      contextResetAt: req.contextResetAt ?? null,
    });
    const contextGuidance = formatContextGuidance(envelope);

    const isStillCurrent = () => this.seqByConv.get(req.conversationId) === seq;
    const wrappedCallbacks: StreamCallbacks = {
      onDelta: (chunk) => {
        if (!isStillCurrent()) return;
        req.callbacks.onDelta(chunk);
      },
      onTool: (name) => {
        if (!isStillCurrent()) return;
        req.callbacks.onTool(name);
      },
      onMemoryProposal: (proposal) => {
        if (!isStillCurrent() || privacyLocked) return;
        req.callbacks.onMemoryProposal(proposal);
      },
      onActionProposal: (proposal) => {
        if (!isStillCurrent()) return;
        req.callbacks.onActionProposal(proposal);
      },
      onOrganiserChanged: () => {
        if (!isStillCurrent()) return;
        req.callbacks.onOrganiserChanged();
      },
      onSearchFallback: (info) => {
        this.stats.fallbackToNoSearch += 1;
        if (!isStillCurrent()) return;
        req.callbacks.onSearchFallback?.(info);
      },
    };

    const runner = req.runner ?? runKarenStreamTurn;
    const startedAt = Date.now();
    try {
      const result = await runner(
        envelope.messages,
        req.userText,
        req.settings,
        wrappedCallbacks,
        {
          signal: req.signal,
          contextGuidance,
          // Privacy Shutdown suppresses background proactive memory retrieval as well as visual context
          suppressMemoryContext: privacyLocked || req.settings.proactiveMemoryRetrievalEnabled === false,
        },
      );

      const latencyMs = Date.now() - startedAt;
      const suppressedStale = !isStillCurrent();
      if (suppressedStale) {
        this.stats.staleSuppressed += 1;
      }

      // Response validation & safety bound
      const safeText = typeof result.text === 'string'
        ? result.text.slice(0, MAX_OUTPUT_CHARS)
        : '';

      this.stats.lastLatencyMs = latencyMs;
      this.stats.lastModel = req.settings.model;

      return {
        ...result,
        text: safeText,
        envelope,
        latencyMs,
        suppressedStale,
        model: req.settings.model,
      };
    } catch (err) {
      this.stats.failedRequests += 1;
      throw err;
    } finally {
      const currentInFlight = this.inFlightByConv.get(req.conversationId);
      if (currentInFlight && currentInFlight.seq === seq) {
        this.inFlightByConv.delete(req.conversationId);
      }
    }
  }
}

export const karenOrchestrator = new CloudAiOrchestrator();
