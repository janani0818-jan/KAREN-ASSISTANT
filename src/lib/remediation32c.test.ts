import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  formatUserFriendlyError,
  isAbortError,
  isTimeoutError,
  sanitizeDiagnosticError,
} from './errorMessages.ts';
import { executeWithSearchFallback } from './streamFallback.ts';
import { matchWakeWord } from './karenLogic.ts';
import { parseHudVoiceCommand } from './hudLogic.ts';
import { parsePhase32Command } from './standaloneLogic.ts';
import {
  attachTrackEndedCleanup,
  createSpeechTurnBuffer,
  deriveVoiceHudState,
  parseVoiceCommand32C,
  shouldRouteToVision,
  type TrackLike,
} from './voiceLogic.ts';
import { visionController } from '../../server/integration/visionController.ts';
import { DEFAULT_SETTINGS } from '../../server/db.ts';
import type { KarenSettings } from '../types.ts';

function makeDummySettings(): KarenSettings {
  return {
    ...DEFAULT_SETTINGS,
    enableSearchGrounding: true,
    cameraUrl: 'http://192.168.1.50:8080',
  };
}

describe('BUG #1 — Wake phrase recognition ("Hello KAREN.")', () => {
  it('recognizes wake-only greetings across all parsers', () => {
    const wakeOnlySamples = [
      'Hello KAREN.',
      'Hello, Karen!',
      'Hey KAREN',
      'Hi Karen.',
      'Okay KAREN!',
      'OK, karen',
      'KAREN.',
      'Hello there Karen',
    ];

    for (const sample of wakeOnlySamples) {
      assert.equal(parseVoiceCommand32C(sample).kind, 'wake_ping', `3.2C failed for "${sample}"`);
      assert.equal(parsePhase32Command(sample).kind, 'wake_ping', `3.2A failed for "${sample}"`);
      assert.equal(parseHudVoiceCommand(sample).kind, 'none', `3.1 should ignore bare wake word "${sample}"`);
      assert.equal(matchWakeWord(sample).matched, true, `matchWakeWord failed for "${sample}"`);
    }
    assert.equal(parseHudVoiceCommand('Hello KAREN, describe the scene.').kind, 'vision_query');
  });

  it('ignores incidental mentions of Karen inside sentences', () => {
    const incidentalSamples = [
      'I met Karen yesterday at the library.',
      'Tell my friend Karen hello for me.',
      'Remember to ask Karen about optics tomorrow.',
      'My coworker Karen likes coffee.',
    ];

    for (const sample of incidentalSamples) {
      assert.equal(matchWakeWord(sample).matched, false, `Should not match "${sample}"`);
      const cmd = parseVoiceCommand32C(sample);
      assert.notEqual(cmd.kind, 'wake_ping', `Should not wake_ping on "${sample}"`);
    }
  });

  it('strips immediate duplicate wake prefixes once so one utterance triggers once', () => {
    const res = matchWakeWord('Hey Karen, hey Karen, stop speaking');
    assert.equal(res.matched, true);
    assert.equal(res.command, 'stop speaking');
  });
});

describe('BUG #2 — Negation, correction, quote & meta-question safety', () => {
  it('never executes destructive or control commands inside non-command contexts', () => {
    const unsafeSamples = [
      'Do not stop vision.',
      "Don't stop vision",
      'I did not mean to say stop vision.',
      "I didn't mean to stop speaking.",
      "Don't disable the camera.",
      'Never stop vision.',
      'What does stop vision mean?',
      'When I say "stop vision" what happens?',
      "How does 'camera hud' work?",
      'Please do not switch to full-screen vision.',
      'Explain why stop speaking is useful.',
      'Explain the stop vision command.',
      'Keep running without stopping vision.',
    ];

    for (const sample of unsafeSamples) {
      assert.equal(parseVoiceCommand32C(sample).kind, 'none', `3.2C wrongly triggered on "${sample}"`);
      assert.equal(parsePhase32Command(sample).kind, 'none', `3.2A wrongly triggered on "${sample}"`);
      assert.equal(parseHudVoiceCommand(sample).kind, 'none', `3.1 wrongly triggered on "${sample}"`);
    }
  });

  it('still matches genuine affirmative commands cleanly', () => {
    const stopCmd = parseVoiceCommand32C('KAREN, stop vision.');
    assert.equal(stopCmd.kind, 'stop_vision');
    if (stopCmd.kind === 'stop_vision') {
      assert.equal(stopCmd.requiresConfirmation, true);
    }

    assert.equal(parseVoiceCommand32C('Please stop vision').kind, 'stop_vision');
    assert.equal(parseVoiceCommand32C('Stop vision').kind, 'stop_vision');
    assert.equal(parseVoiceCommand32C('Hello KAREN, stop speaking.').kind, 'stop_speaking');
    assert.equal(parseVoiceCommand32C('KAREN, repeat that.').kind, 'repeat_last');
    assert.equal(parsePhase32Command('Stop vision').kind, 'stop_vision');
    assert.equal(parseHudVoiceCommand('Switch to camera HUD').kind, 'set_mode');
  });
});

describe('BUG #3 — Vision prompt preservation', () => {
  it('preserves specific user vision phrasing verbatim instead of flattening', () => {
    const cases = [
      'Read this paragraph about photosynthesis.',
      'Describe the objects on this table.',
      'Describe this room carefully.',
      'Explain the diagram.',
      'Identify the text visible in the image.',
      'Identify text visible in the image.',
      'Read the whiteboard equation for velocity.',
      'Explain this paragraph in detail.',
    ];

    for (const prompt of cases) {
      const cmd = parseVoiceCommand32C(prompt);
      assert.equal(cmd.kind, 'vision_query', `Expected vision_query for "${prompt}", got ${cmd.kind}`);
      if (cmd.kind === 'vision_query') {
        assert.equal(cmd.question, prompt, `Prompt was flattened for "${prompt}"`);
      }
    }
  });

  it('preserves multilingual phrasing in vision queries', () => {
    const prompt = 'Describe this label in தமிழ் (Tamil) please.';
    const cmd = parseVoiceCommand32C(prompt);
    assert.equal(cmd.kind, 'vision_query');
    if (cmd.kind === 'vision_query') {
      assert.equal(cmd.question, prompt);
    }
  });

  it('keeps sensible default instructions for terse generic vision triggers', () => {
    const desc = parseVoiceCommand32C('Describe this.');
    assert.equal(desc.kind, 'vision_query');
    if (desc.kind === 'vision_query') {
      assert.match(desc.question, /2 crisp sentences/i);
    }
    const read = parseVoiceCommand32C('Read this text.');
    assert.equal(read.kind, 'vision_query');
    if (read.kind === 'vision_query') {
      assert.match(read.question, /verbatim/i);
    }
  });
});

describe('BUG #4 — General chat routing with camera open', () => {
  it('routes general conversational questions to chat even when camera is active', () => {
    const chatQuestions = [
      'What can you do?',
      'Tell me about yourself.',
      'Explain quantum physics.',
      'What is photosynthesis?',
      'How are you?',
      'Thank you KAREN.',
      'Who invented the transistor?',
      'Summarize the French Revolution in 3 lines.',
    ];

    for (const q of chatQuestions) {
      assert.equal(shouldRouteToVision(q, true), false, `Wrongly routed to vision: "${q}"`);
    }
  });

  it('routes explicit visual requests to vision when a visual source is available', () => {
    const visionQuestions = [
      'What am I looking at?',
      'What is this object?',
      'Read the text in front of me.',
      'Describe what you see.',
      'Read this paragraph about photosynthesis.',
      'Explain the diagram.',
      'What does this sign say?',
    ];

    for (const q of visionQuestions) {
      assert.equal(shouldRouteToVision(q, true), true, `Should route to vision: "${q}"`);
    }
  });

  it('never routes to vision when no visual source exists', () => {
    assert.equal(shouldRouteToVision('What am I looking at?', false), false);
    assert.equal(shouldRouteToVision('Describe this room carefully.', false), false);
  });
});

describe('BUG #5 — Controlled search-grounding timeout fallback', () => {
  it('returns immediately on attempt 1 when search succeeds', async () => {
    const seen: boolean[] = [];
    const res = await executeWithSearchFallback({
      enableSearch: true,
      searchTimeoutMs: 500,
      fallbackTimeoutMs: 1000,
      hasEmittedOutput: () => false,
      attempt: async ({ useSearch }) => {
        seen.push(useSearch);
        return 'live grounded answer';
      },
    });

    assert.equal(res.value, 'live grounded answer');
    assert.equal(res.searchRequested, true);
    assert.equal(res.searchFallbackUsed, false);
    assert.equal(res.attempts, 1);
    assert.deepEqual(seen, [true]);
  });

  it('aborts stalled search attempt, falls back ONCE without search, and prevents late duplicates', async () => {
    const seenSearchFlags: boolean[] = [];
    let attempt1Aborted = false;
    let fallbackEvents = 0;
    const emittedChunks: string[] = [];

    const res = await executeWithSearchFallback({
      enableSearch: true,
      searchTimeoutMs: 50,
      fallbackTimeoutMs: 500,
      hasEmittedOutput: () => emittedChunks.length > 0,
      onFallback: ({ reason }) => {
        fallbackEvents += 1;
        assert.equal(reason, 'timeout');
      },
      attempt: async ({ useSearch, signal, isActiveAttempt }) => {
        seenSearchFlags.push(useSearch);
        if (useSearch) {
          signal.addEventListener('abort', () => {
            attempt1Aborted = true;
          });
          // Simulate a stalled search attempt that later tries to emit after abort
          setTimeout(() => {
            if (isActiveAttempt()) {
              emittedChunks.push('LATE_STALE_CHUNK');
            }
          }, 30);
          throw new Error('MODEL_FIRST_CHUNK_TIMEOUT');
        }
        if (isActiveAttempt()) {
          emittedChunks.push('Clean fallback response.');
        }
        return 'Clean fallback response.';
      },
    });

    // Wait briefly so the simulated late callback from attempt 1 runs and proves it is ignored
    await new Promise((r) => setTimeout(r, 50));

    assert.equal(res.value, 'Clean fallback response.');
    assert.equal(res.searchRequested, true);
    assert.equal(res.searchFallbackUsed, true);
    assert.equal(res.fallbackReason, 'timeout');
    assert.equal(res.attempts, 2);
    assert.equal(attempt1Aborted, true);
    assert.equal(fallbackEvents, 1);
    assert.deepEqual(seenSearchFlags, [true, false]);
    assert.deepEqual(emittedChunks, ['Clean fallback response.']);
  });

  it('stops after max 2 attempts when both search and fallback fail (no infinite loop)', async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        executeWithSearchFallback({
          enableSearch: true,
          hasEmittedOutput: () => false,
          attempt: async () => {
            calls += 1;
            throw new Error('MODEL_FIRST_CHUNK_TIMEOUT');
          },
        }),
      /MODEL_FIRST_CHUNK_TIMEOUT/,
    );
    assert.equal(calls, 2);
  });

  it('does NOT retry after partial output has already been emitted', async () => {
    let calls = 0;
    let emitted = false;
    await assert.rejects(
      () =>
        executeWithSearchFallback({
          enableSearch: true,
          hasEmittedOutput: () => emitted,
          attempt: async () => {
            calls += 1;
            emitted = true;
            throw new Error('MODEL_FIRST_CHUNK_TIMEOUT');
          },
        }),
      /MODEL_FIRST_CHUNK_TIMEOUT/,
    );
    assert.equal(calls, 1);
  });

  it('does NOT retry when caller cancels mid-flight', async () => {
    const controller = new AbortController();
    let calls = 0;
    await assert.rejects(
      () =>
        executeWithSearchFallback({
          enableSearch: true,
          signal: controller.signal,
          hasEmittedOutput: () => false,
          attempt: async () => {
            calls += 1;
            controller.abort();
            const err = new Error('Operation aborted');
            err.name = 'AbortError';
            throw err;
          },
        }),
      (err: unknown) => isAbortError(err),
    );
    assert.equal(calls, 1);
  });
});

describe('BUG #6 — Repeat speech turn isolation', () => {
  it('replays ONLY the latest completed turn across multiple consecutive turns', () => {
    const buf = createSpeechTurnBuffer(1200);

    buf.beginTurn();
    buf.appendChunk('Turn one part A.');
    buf.appendChunk('Turn one part B.');
    buf.completeTurn();
    assert.equal(buf.getLastCompletedText(), 'Turn one part A. Turn one part B.');

    buf.beginTurn();
    buf.appendChunk('Turn two answer.');
    buf.completeTurn();
    assert.equal(buf.getLastCompletedText(), 'Turn two answer.');

    buf.beginTurn();
    buf.appendChunk('Turn three start');
    buf.appendChunk('and finish.');
    buf.completeTurn();
    assert.equal(buf.getLastCompletedText(), 'Turn three start and finish.');
  });

  it('preserves previous completed turn if a subsequent turn finishes empty', () => {
    const buf = createSpeechTurnBuffer(1200);
    buf.beginTurn();
    buf.appendChunk('Latest valid answer.');
    buf.completeTurn();

    buf.beginTurn();
    buf.completeTurn();
    assert.equal(buf.getLastCompletedText(), 'Latest valid answer.');
  });

  it('replaces buffer cleanly for single utterances (e.g. vision results)', () => {
    const buf = createSpeechTurnBuffer(1200);
    buf.setSingleUtterance('First response.');
    buf.setSingleUtterance('Second vision response.');
    assert.equal(buf.getLastCompletedText(), 'Second vision response.');
  });

  it('isolates consecutive multilingual responses (English, Tamil, Japanese)', () => {
    const buf = createSpeechTurnBuffer(1200);
    buf.beginTurn();
    buf.appendChunk('Hello, I am KAREN.');
    buf.completeTurn();
    assert.equal(buf.getLastCompletedText(), 'Hello, I am KAREN.');

    buf.beginTurn();
    buf.appendChunk('வணக்கம், நான் கேரன்.');
    buf.completeTurn();
    assert.equal(buf.getLastCompletedText(), 'வணக்கம், நான் கேரன்.');

    buf.beginTurn();
    buf.appendChunk('こんにちは、カレンです。');
    buf.completeTurn();
    assert.equal(buf.getLastCompletedText(), 'こんにちは、カレンです。');
  });
});

describe('BUG #7 — Unexpected microphone track revocation cleanup', () => {
  function createMockTrack() {
    const listeners = new Set<() => void>();
    const track: TrackLike & { emitEnded: () => void; listenerCount: () => number } = {
      addEventListener(type, listener) {
        if (type === 'ended') listeners.add(listener);
      },
      removeEventListener(type, listener) {
        if (type === 'ended') listeners.delete(listener);
      },
      emitEnded() {
        for (const l of [...listeners]) l();
      },
      listenerCount() {
        return listeners.size;
      },
    };
    return track;
  }

  it('invokes cleanup exactly once when tracks end unexpectedly', () => {
    const t1 = createMockTrack();
    const t2 = createMockTrack();
    let calls = 0;

    attachTrackEndedCleanup({ getTracks: () => [t1, t2] }, () => {
      calls += 1;
    });

    t1.emitEnded();
    t2.emitEnded();

    assert.equal(calls, 1);
    assert.equal(t1.listenerCount(), 0);
    assert.equal(t2.listenerCount(), 0);
  });

  it('does NOT fire unexpected cleanup if detached before manual track.stop()', () => {
    const t1 = createMockTrack();
    let calls = 0;

    const detach = attachTrackEndedCleanup({ getTracks: () => [t1] }, () => {
      calls += 1;
    });
    detach();
    t1.emitEnded();

    assert.equal(calls, 0);
    assert.equal(t1.listenerCount(), 0);
  });
});

describe('BUG #8 — Centralized friendly error mapping & secret redaction', () => {
  it('never exposes raw MODEL_FIRST_CHUNK_TIMEOUT to users', () => {
    assert.equal(isTimeoutError(new Error('MODEL_FIRST_CHUNK_TIMEOUT')), true);
    const msg = formatUserFriendlyError(new Error('MODEL_FIRST_CHUNK_TIMEOUT'), 'chat');
    assert.equal(msg, "KAREN couldn't complete that response right now. Please try again.");
    assert.doesNotMatch(msg, /MODEL_FIRST_CHUNK_TIMEOUT/);
  });

  it('maps auth, quota, missing model, 5xx server, network, mic, and privacy errors cleanly', () => {
    assert.match(formatUserFriendlyError(new Error('403 PERMISSION_DENIED'), 'chat'), /GEMINI_API_KEY/i);
    assert.match(formatUserFriendlyError(new Error('429 RESOURCE_EXHAUSTED'), 'stt'), /rate limit/i);
    assert.match(formatUserFriendlyError(new Error('404 NOT_FOUND'), 'chat'), /unavailable/i);
    assert.match(formatUserFriendlyError(new Error('HTTP 500 Internal Server Error'), 'chat'), /server issue/i);
    assert.doesNotMatch(formatUserFriendlyError(new Error('HTTP 500 Internal Server Error'), 'chat'), /500|Internal Server Error/i);
    assert.match(formatUserFriendlyError(new Error('Failed to fetch'), 'chat'), /internet connection/i);

    const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
    assert.match(formatUserFriendlyError(denied, 'mic'), /denied/i);

    const privacy = new Error('Privacy shutdown is active.');
    assert.match(formatUserFriendlyError(privacy, 'stt'), /privacy shutdown/i);
  });

  it('redacts keys, bearer tokens, and query secrets in diagnostic logs', () => {
    const raw =
      'Failed calling https://example.com?key=secret123&ok=1 with Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def and AIzaSyA1234567890abcdef1234567890';
    const sanitized = sanitizeDiagnosticError(new Error(raw));
    assert.doesNotMatch(sanitized, /secret123/);
    assert.doesNotMatch(sanitized, /eyJhbGciOiJIUzI1NiJ9/);
    assert.doesNotMatch(sanitized, /AIzaSyA1234567890abcdef/);
    assert.match(sanitized, /\[REDACTED/);
  });

  it('blocks raw UPPER_SNAKE internal error codes and stack traces from UI', () => {
    const msg = formatUserFriendlyError(new Error('INTERNAL_PIPELINE_EXPLOSION'), 'vision');
    assert.doesNotMatch(msg, /INTERNAL_PIPELINE_EXPLOSION/);
    const trace = formatUserFriendlyError(
      new Error('Something broke\n    at foo (server/ai.ts:10:5)'),
      'chat',
    );
    assert.doesNotMatch(trace, /server\/ai\.ts/);
  });
});

describe('BUG #9 — Privacy shutdown backend enforcement & HUD state', () => {
  it('enforces privacyLocked across resume, stop, IP Webcam, and HUD frame analysis', async () => {
    const settings = makeDummySettings();
    visionController.triggerPrivacyShutdown();

    try {
      assert.equal(visionController.getHudSnapshot().privacyLocked, true);
      assert.equal(visionController.getHudSnapshot().paused, true);

      // setPaused(false) must refuse to bypass privacy lock
      assert.throws(() => visionController.setPaused(false), /privacy shutdown/i);

      // stop() must preserve privacyLocked
      visionController.stop();
      assert.equal(visionController.getHudSnapshot().privacyLocked, true);

      // analyzeFromIpWebcam must reject
      await assert.rejects(
        () => visionController.analyzeFromIpWebcam(settings, { question: 'Test' }),
        /privacy shutdown/i,
      );

      // analyzeProvidedFrame for live camera source must reject
      await assert.rejects(
        () =>
          visionController.analyzeProvidedFrame(settings, {
            base64Data: 'AAAA',
            mimeType: 'image/jpeg',
            sourceMode: 'browser_webcam',
          }),
        /privacy shutdown/i,
      );

      // analyzeHudProvidedFrame must reject while locked
      await assert.rejects(
        () =>
          visionController.analyzeHudProvidedFrame(settings, {
            base64Data: 'AAAA',
            mimeType: 'image/jpeg',
            sourceMode: 'browser_webcam',
          }),
        /privacy shutdown/i,
      );

      // Voice HUD state reports mic_disabled
      const voiceState = deriveVoiceHudState({
        listening: false,
        recognising: false,
        thinking: false,
        speaking: false,
        isOnline: true,
        micPermission: 'granted',
        privacyLocked: true,
      });
      assert.equal(voiceState.state, 'mic_disabled');
      assert.equal(voiceState.label, 'Mic disabled');
    } finally {
      // Always restore unlocked state after test
      visionController.clearPrivacyShutdown();
    }

    assert.equal(visionController.getHudSnapshot().privacyLocked, false);
    assert.equal(visionController.getHudSnapshot().paused, false);
  });
});
