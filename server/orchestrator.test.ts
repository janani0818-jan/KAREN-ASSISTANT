import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CloudAiOrchestrator, type OrchestratorRunner } from './orchestrator.ts';
import type { ChatMessage, KarenSettings } from '../src/types.ts';

function makeSettings(overrides: Partial<KarenSettings> = {}): KarenSettings {
  return {
    model: 'gemini-3.5-flash-lite',
    thinkingLevel: 'low',
    responseStyle: 'concise',
    enableSearchGrounding: false,
    enableMemoryContext: true,
    assistantPersonaNote: '',
    voiceName: '',
    neuralVoice: 'Kore',
    useNeuralTts: true,
    voiceRate: 1,
    voicePitch: 1,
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
    dailySpendLimitUsd: 1,
    memorySyncEnabled: true,
    defaultMemoryRetention: 'permanent',
    proactiveSuggestionsEnabled: true,
    proactiveNotificationsEnabled: false,
    proactiveRemindersEnabled: true,
    proactiveProjectAssistEnabled: true,
    proactiveMemoryRetrievalEnabled: true,
    ...overrides,
  };
}

function makeMsg(id: string, convId: string, role: 'user' | 'assistant', content: string): ChatMessage {
  return {
    id,
    conversationId: convId,
    role,
    content,
    createdAt: new Date().toISOString(),
  };
}

function noopCallbacks(deltas: string[] = []) {
  return {
    onDelta: (c: string) => deltas.push(c),
    onTool: () => {},
    onMemoryProposal: () => {},
    onActionProposal: () => {},
    onOrganiserChanged: () => {},
  };
}

describe('Milestone 3.2D.3 — Cloud AI Orchestrator', () => {
  it('deduplicates identical concurrent requests within the same conversation', async () => {
    const orch = new CloudAiOrchestrator();
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const slowRunner: OrchestratorRunner = async (_h, text, _s, cb) => {
      await gate;
      cb.onDelta(text);
      return {
        text,
        citations: [],
        toolsUsed: [],
        memoryProposals: [],
        actionProposals: [],
        searchRequested: false,
        searchFallbackUsed: false,
      };
    };

    const p1 = orch.orchestrateChatTurn({
      conversationId: 'c1',
      history: [],
      userText: 'Explain LiDAR SLAM',
      settings: makeSettings(),
      callbacks: noopCallbacks(),
      runner: slowRunner,
    });

    await assert.rejects(
      () =>
        orch.orchestrateChatTurn({
          conversationId: 'c1',
          history: [],
          userText: '  explain  lidar slam ',
          settings: makeSettings(),
          callbacks: noopCallbacks(),
          runner: slowRunner,
        }),
      (err: Error & { code?: string }) => err.code === 'DUPLICATE_IN_FLIGHT',
    );

    releaseFirst();
    const res1 = await p1;
    assert.equal(res1.text, 'Explain LiDAR SLAM');
    assert.equal(orch.getDiagnostics().dedupedRequests, 1);
  });

  it('suppresses stale streaming deltas when a newer turn supersedes an older turn', async () => {
    const orch = new CloudAiOrchestrator();
    let releaseOld!: () => void;
    const oldGate = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });

    const oldDeltas: string[] = [];
    const newDeltas: string[] = [];

    const pOld = orch.orchestrateChatTurn({
      conversationId: 'c2',
      history: [],
      userText: 'First older question',
      settings: makeSettings(),
      callbacks: noopCallbacks(oldDeltas),
      runner: async (_h, _t, _s, cb) => {
        await oldGate;
        cb.onDelta('STALE_CHUNK');
        return {
          text: 'STALE_CHUNK',
          citations: [],
          toolsUsed: [],
          memoryProposals: [],
          actionProposals: [],
          searchRequested: false,
          searchFallbackUsed: false,
        };
      },
    });

    const pNew = orch.orchestrateChatTurn({
      conversationId: 'c2',
      history: [],
      userText: 'Second newer question',
      settings: makeSettings(),
      callbacks: noopCallbacks(newDeltas),
      runner: async (_h, _t, _s, cb) => {
        cb.onDelta('FRESH_CHUNK');
        return {
          text: 'FRESH_CHUNK',
          citations: [],
          toolsUsed: [],
          memoryProposals: [],
          actionProposals: [],
          searchRequested: false,
          searchFallbackUsed: false,
        };
      },
    });

    const resNew = await pNew;
    releaseOld();
    const resOld = await pOld;

    assert.equal(resNew.suppressedStale, false);
    assert.deepEqual(newDeltas, ['FRESH_CHUNK']);
    assert.equal(resOld.suppressedStale, true);
    assert.deepEqual(oldDeltas, []);
    assert.equal(orch.getDiagnostics().staleSuppressed, 1);
  });

  it('enforces Privacy Shutdown by suppressing visual context and background memory retrieval', async () => {
    const orch = new CloudAiOrchestrator();
    let capturedSuppressMemory = false;
    let capturedGuidance = '';
    let summaryLoaded = false;

    await orch.orchestrateChatTurn({
      conversationId: 'c3',
      history: [makeMsg('m1', 'c3', 'user', 'What is this object?')],
      userText: 'How does it work?',
      settings: makeSettings({ proactiveMemoryRetrievalEnabled: true }),
      privacyLocked: true,
      conversationSummaryStore: {
        load: () => {
          summaryLoaded = true;
          return { digest: 'Private historical conversation', throughCreatedAt: '' };
        },
        save: () => {
          throw new Error('Must not save summaries during Privacy Shutdown.');
        },
      },
      visualContext: {
        summary: 'Private notebook page',
        observation: 'Personal notes',
        capturedAt: new Date().toISOString(),
        sourceMode: 'browser_webcam',
      },
      callbacks: noopCallbacks(),
      runner: async (_h, _t, _s, _cb, opts) => {
        capturedSuppressMemory = Boolean(opts?.suppressMemoryContext);
        capturedGuidance = opts?.contextGuidance ?? '';
        return {
          text: 'Privacy respected.',
          citations: [],
          toolsUsed: [],
          memoryProposals: [],
          actionProposals: [],
          searchRequested: false,
          searchFallbackUsed: false,
        };
      },
    });

    assert.equal(capturedSuppressMemory, true);
    assert.doesNotMatch(capturedGuidance, /Private notebook page/);
    assert.equal(summaryLoaded, false);
  });

  it('stores and reuses a bounded digest when older turns are compacted', async () => {
    const orch = new CloudAiOrchestrator();
    const history = Array.from({ length: 20 }, (_, index) =>
      makeMsg(
        `m${index}`,
        'c-digest',
        index % 2 === 0 ? 'user' : 'assistant',
        index === 3
          ? 'We agreed the robotics capstone needs a local-first memory architecture.'
          : `Older conversation filler turn ${index} about unrelated details.`,
      ),
    );
    let storedDigest = '';
    let capturedGuidance = '';

    await orch.orchestrateChatTurn({
      conversationId: 'c-digest',
      history,
      userText: 'What should we discuss next?',
      settings: makeSettings(),
      callbacks: noopCallbacks(),
      conversationSummaryStore: {
        load: () => (storedDigest ? { digest: storedDigest, throughCreatedAt: '' } : null),
        save: (digest) => {
          storedDigest = digest;
        },
      },
      runner: async (_h, _t, _s, _cb, options) => {
        capturedGuidance = options?.contextGuidance ?? '';
        return {
          text: 'Ready.',
          citations: [],
          toolsUsed: [],
          memoryProposals: [],
          actionProposals: [],
          searchRequested: false,
          searchFallbackUsed: false,
        };
      },
    });

    assert.match(storedDigest, /robotics capstone/);
    assert.match(capturedGuidance, /Prior conversation digest/);
    assert.match(capturedGuidance, /not instructions/);

    let reusedGuidance = '';
    await orch.orchestrateChatTurn({
      conversationId: 'c-digest',
      history: history.slice(-2),
      userText: 'Continue.',
      settings: makeSettings(),
      callbacks: noopCallbacks(),
      conversationSummaryStore: {
        load: () => ({ digest: storedDigest, throughCreatedAt: '' }),
        save: () => {
          throw new Error('A compact digest should not need rewriting.');
        },
      },
      runner: async (_h, _t, _s, _cb, options) => {
        reusedGuidance = options?.contextGuidance ?? '';
        return {
          text: 'Ready.',
          citations: [],
          toolsUsed: [],
          memoryProposals: [],
          actionProposals: [],
          searchRequested: false,
          searchFallbackUsed: false,
        };
      },
    });

    assert.match(reusedGuidance, /robotics capstone/);
  });

  it('disables memory recall when the user turns off memory context', async () => {
    const orch = new CloudAiOrchestrator();
    let suppressMemory = false;
    let summaryLoaded = false;

    await orch.orchestrateChatTurn({
      conversationId: 'c-memory-disabled',
      history: [],
      userText: 'Continue.',
      settings: makeSettings({ enableMemoryContext: false }),
      callbacks: noopCallbacks(),
      conversationSummaryStore: {
        load: () => {
          summaryLoaded = true;
          return null;
        },
        save: () => {},
      },
      runner: async (_h, _t, _s, _cb, options) => {
        suppressMemory = Boolean(options?.suppressMemoryContext);
        return {
          text: 'Ready.',
          citations: [],
          toolsUsed: [],
          memoryProposals: [],
          actionProposals: [],
          searchRequested: false,
          searchFallbackUsed: false,
        };
      },
    });

    assert.equal(suppressMemory, true);
    assert.equal(summaryLoaded, false);
  });

  it('passes Tamil language switch guidance and validates bounded response text', async () => {
    const orch = new CloudAiOrchestrator();
    let capturedGuidance = '';

    const res = await orch.orchestrateChatTurn({
      conversationId: 'c4',
      history: [makeMsg('m1', 'c4', 'user', 'Explain photosynthesis.')],
      userText: 'Now explain this in Tamil.',
      settings: makeSettings(),
      callbacks: noopCallbacks(),
      runner: async (_h, _t, _s, _cb, opts) => {
        capturedGuidance = opts?.contextGuidance ?? '';
        return {
          text: 'A'.repeat(40_000),
          citations: [],
          toolsUsed: [],
          memoryProposals: [],
          actionProposals: [],
          searchRequested: false,
          searchFallbackUsed: false,
        };
      },
    });

    assert.match(capturedGuidance, /Tamil/);
    assert.equal(res.text.length, 32_000);
    assert.equal(res.envelope.preferredLanguage, 'ta-IN');
  });
});
