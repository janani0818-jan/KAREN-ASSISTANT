import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createTranscriptDeduplicator,
  deriveVoiceHudState,
  formatMicPermissionLabel,
  getVoiceLanguageOption,
  isLikelySelfEcho,
  parseVoiceCommand32C,
  sanitizeVoiceLanguage,
  SUPPORTED_VOICE_LANGUAGES,
} from './voiceLogic.ts';

test('SUPPORTED_VOICE_LANGUAGES includes English, Tamil, and Japanese with honest device flags', () => {
  const codes = SUPPORTED_VOICE_LANGUAGES.map((l) => l.code);
  assert.ok(codes.includes('en-US'));
  assert.ok(codes.includes('ta-IN'));
  assert.ok(codes.includes('ja-JP'));

  assert.equal(getVoiceLanguageOption('ta-IN').verificationStatus, 'verify_on_device');
  assert.equal(getVoiceLanguageOption('ja-JP').verificationStatus, 'verify_on_device');
  assert.equal(getVoiceLanguageOption('en-US').verificationStatus, 'primary');

  assert.equal(sanitizeVoiceLanguage('ta'), 'ta-IN');
  assert.equal(sanitizeVoiceLanguage('ja'), 'ja-JP');
  assert.equal(sanitizeVoiceLanguage('en-in'), 'en-IN');
  assert.equal(sanitizeVoiceLanguage('xx-INVALID'), 'en-US');
  assert.equal(sanitizeVoiceLanguage(''), 'en-US');
});

test('parseVoiceCommand32C parses all 10 required Milestone 3.2C commands', () => {
  const lookingAt = parseVoiceCommand32C('KAREN, what am I looking at?');
  assert.equal(lookingAt.kind, 'vision_query');

  const describe = parseVoiceCommand32C('KAREN, describe this.');
  assert.equal(describe.kind, 'vision_query');
  if (describe.kind === 'vision_query') assert.equal(describe.label, 'Describe this');

  const explain = parseVoiceCommand32C('KAREN, explain this.');
  assert.equal(explain.kind, 'vision_query');

  const readText = parseVoiceCommand32C('KAREN, read this text.');
  assert.equal(readText.kind, 'vision_query');
  if (readText.kind === 'vision_query') assert.equal(readText.label, 'Read this text');

  const repeat = parseVoiceCommand32C('KAREN, repeat that.');
  assert.deepEqual(repeat, { kind: 'repeat_last' });

  const stopSpeak = parseVoiceCommand32C('KAREN, stop speaking.');
  assert.deepEqual(stopSpeak, { kind: 'stop_speaking' });

  const cameraHud = parseVoiceCommand32C('KAREN, switch to camera HUD.');
  assert.deepEqual(cameraHud, { kind: 'set_mode', mode: 'camera_hud' });

  const fullScreen = parseVoiceCommand32C('KAREN, switch to full-screen mode.');
  assert.deepEqual(fullScreen, { kind: 'set_mode', mode: 'fullscreen_vision' });

  const stopVision = parseVoiceCommand32C('KAREN, stop vision.');
  assert.deepEqual(stopVision, { kind: 'stop_vision', requiresConfirmation: true });

  const remember = parseVoiceCommand32C('KAREN, remember this.');
  assert.deepEqual(remember, { kind: 'remember_this', text: '', requiresConfirmation: true });

  const general = parseVoiceCommand32C('What is the capital of Japan?');
  assert.deepEqual(general, { kind: 'none' });
});

test('createTranscriptDeduplicator blocks duplicates within window including Unicode text', () => {
  const dedup = createTranscriptDeduplicator(2000);
  assert.equal(dedup.shouldProcess('Hello KAREN!', 1000), true);
  assert.equal(dedup.shouldProcess('hello karen', 1800), false);
  assert.equal(dedup.shouldProcess('Hello KAREN', 3500), true);

  assert.equal(dedup.shouldProcess('இதை விவரிக்கவும்', 4000), true);
  assert.equal(dedup.shouldProcess('இதை விவரிக்கவும்', 4500), false);

  assert.equal(dedup.shouldProcess('これを説明して', 5000), true);
  assert.equal(dedup.shouldProcess('これを説明して', 5500), false);

  dedup.reset();
  assert.equal(dedup.shouldProcess('これを説明して', 5600), true);
});

test('isLikelySelfEcho filters KAREN speaker feedback while allowing real barge-in questions', () => {
  const spoken = 'I see a black laptop sitting on a wooden desk beside a ceramic mug.';
  assert.equal(
    isLikelySelfEcho('black laptop sitting on a wooden desk', spoken, 400),
    true,
  );
  // Real user interruption passes cleanly
  assert.equal(
    isLikelySelfEcho('stop speaking and tell me the time', spoken, 400),
    false,
  );
  // Outside echo window passes cleanly
  assert.equal(
    isLikelySelfEcho('black laptop sitting on a wooden desk', spoken, 5000),
    false,
  );
});

test('deriveVoiceHudState covers all HUD voice states and permission labels', () => {
  assert.deepEqual(
    deriveVoiceHudState({
      listening: false,
      recognising: false,
      thinking: false,
      speaking: false,
      isOnline: true,
      micPermission: 'denied',
    }),
    { state: 'mic_disabled', label: 'Mic disabled' },
  );
  assert.deepEqual(
    deriveVoiceHudState({
      listening: false,
      recognising: false,
      thinking: false,
      speaking: true,
      speechPaused: true,
      isOnline: true,
      micPermission: 'granted',
    }),
    { state: 'paused', label: 'Speech paused' },
  );
  assert.deepEqual(
    deriveVoiceHudState({
      listening: false,
      recognising: false,
      thinking: false,
      speaking: true,
      isOnline: true,
      micPermission: 'granted',
    }),
    { state: 'speaking', label: 'Speaking' },
  );
  assert.deepEqual(
    deriveVoiceHudState({
      listening: false,
      recognising: true,
      thinking: false,
      speaking: false,
      isOnline: true,
      micPermission: 'granted',
    }),
    { state: 'recognising', label: 'Recognising...' },
  );
  assert.deepEqual(
    deriveVoiceHudState({
      listening: true,
      recognising: false,
      thinking: false,
      speaking: false,
      isOnline: true,
      micPermission: 'granted',
    }),
    { state: 'listening', label: 'Listening...' },
  );
  assert.deepEqual(
    deriveVoiceHudState({
      listening: false,
      recognising: false,
      thinking: false,
      speaking: false,
      isOnline: false,
      micPermission: 'granted',
    }),
    { state: 'connection_lost', label: 'Connection lost' },
  );
  assert.deepEqual(
    deriveVoiceHudState({
      listening: false,
      recognising: false,
      thinking: true,
      speaking: false,
      isOnline: true,
      micPermission: 'granted',
    }),
    { state: 'thinking', label: 'Thinking...' },
  );
  assert.equal(formatMicPermissionLabel('granted'), 'Allowed');
  assert.equal(formatMicPermissionLabel('denied'), 'Blocked');
  assert.equal(formatMicPermissionLabel('prompt'), 'Ask on tap');
});
