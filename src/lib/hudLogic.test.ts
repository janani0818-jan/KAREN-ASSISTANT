import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boxToPercentRect,
  buildHudWsUrl,
  normalizeServerBaseUrl,
  parseHudVoiceCommand,
  parseStructuredVisionPayload,
  validateHudBoundingBox,
} from './hudLogic.ts';

test('parseHudVoiceCommand handles all required Phase 3.1 commands with or without wake prefix', () => {
  assert.deepEqual(parseHudVoiceCommand('KAREN, what am I looking at?').kind, 'vision_query');
  assert.deepEqual(parseHudVoiceCommand('Hey Karen, describe the scene!').kind, 'vision_query');
  assert.equal(parseHudVoiceCommand('read the text').kind, 'vision_query');
  assert.equal(parseHudVoiceCommand('explain this').kind, 'vision_query');

  assert.deepEqual(parseHudVoiceCommand('switch to camera HUD'), {
    kind: 'set_mode',
    mode: 'camera_hud',
  });
  assert.deepEqual(parseHudVoiceCommand('KAREN, switch to full-screen mode'), {
    kind: 'set_mode',
    mode: 'fullscreen_vision',
  });
  assert.deepEqual(parseHudVoiceCommand('stop vision'), { kind: 'stop_vision' });
  assert.deepEqual(parseHudVoiceCommand('Karen, resume vision'), { kind: 'resume_vision' });
  assert.deepEqual(parseHudVoiceCommand('random unrelated sentence'), { kind: 'none' });
});

test('validateHudBoundingBox accepts valid normalized coordinates and rejects invalid ones', () => {
  assert.deepEqual(validateHudBoundingBox([100, 200, 500, 750]), [100, 200, 500, 750]);
  assert.equal(validateHudBoundingBox([500, 200, 100, 750]), null); // inverted y
  assert.equal(validateHudBoundingBox([0, 0, 1005, 500]), null); // out of range
  assert.equal(validateHudBoundingBox([100, 100, 105, 105]), null); // degenerate tiny box
  assert.equal(validateHudBoundingBox([100, 200, 500]), null); // wrong length
  assert.equal(validateHudBoundingBox(['100', 200, 500, 600]), null); // non-numeric
  assert.equal(validateHudBoundingBox(undefined), null);
});

test('parseStructuredVisionPayload parses valid JSON and strips bad bounding boxes', () => {
  const payload = parseStructuredVisionPayload(
    '```json\n{"sceneSummary":"Desk workspace","observation":"A laptop and mug sit on a wooden desk.","spatialNote":"Mug is right of the laptop.","ocrText":"JANEX","objects":[{"label":"laptop","confidence":0.94,"box":[120,100,720,640]},{"label":"mug","confidence":0.81,"box":[900,900,1200,1100]}],"uncertain":false}\n```',
  );
  assert.equal(payload.sceneSummary, 'Desk workspace');
  assert.equal(payload.objects.length, 2);
  assert.deepEqual(payload.objects[0].box, [120, 100, 720, 640]);
  assert.equal(payload.objects[1].box, undefined); // invalid box stripped, never fabricated
  assert.equal(payload.ocrText, 'JANEX');
  assert.equal(payload.uncertain, false);
});

test('parseStructuredVisionPayload falls back cleanly to plain text with zero fabricated boxes', () => {
  const fallback = parseStructuredVisionPayload('The scene is too dark and blurry to identify objects.');
  assert.equal(fallback.objects.length, 0);
  assert.equal(fallback.uncertain, true);
  assert.match(fallback.observation, /dark and blurry/i);
});

test('normalizeServerBaseUrl validates schemes and blocks metadata host', () => {
  assert.deepEqual(normalizeServerBaseUrl(''), { valid: true, normalized: '' });
  assert.deepEqual(normalizeServerBaseUrl('https://karen.example.com/'), {
    valid: true,
    normalized: 'https://karen.example.com',
  });
  assert.equal(normalizeServerBaseUrl('http://192.168.1.50:3000/').valid, true);
  assert.equal(normalizeServerBaseUrl('javascript:alert(1)').valid, false);
  assert.equal(normalizeServerBaseUrl('http://169.254.169.254/latest').valid, false);
});

test('buildHudWsUrl selects ws/wss protocol and appends optional token', () => {
  assert.equal(
    buildHudWsUrl('https://karen.local:3443', '/ws/hud', 'tok123'),
    'wss://karen.local:3443/ws/hud?token=tok123',
  );
  assert.equal(
    buildHudWsUrl('', '/ws/hud', '', 'http://localhost:3000'),
    'ws://localhost:3000/ws/hud',
  );
});

test('boxToPercentRect converts 0..1000 box accurately to CSS percentages', () => {
  assert.deepEqual(boxToPercentRect([100, 250, 600, 750]), {
    top: '10.00%',
    left: '25.00%',
    width: '50.00%',
    height: '50.00%',
  });
});
