import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import zlib from 'node:zlib';
import type { KarenSettings } from '../../src/types.ts';
import { fetchCameraSnapshot } from '../camera/cameraClient.ts';
import { resolveCameraConfig } from '../camera/cameraConfig.ts';
import { CameraStatusTracker } from '../camera/cameraStatus.ts';
import { DEFAULT_SETTINGS } from '../db.ts';
import { DEFAULT_VISION_QUESTION, sanitizeVisionQuestion, VISION_SYSTEM_INSTRUCTION } from '../vision/visionPrompts.ts';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const t = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makeTinyPng(): Buffer {
  const w = 8;
  const h = 8;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

test('resolveCameraConfig clamps bounds and normalizes /video URLs to /shot.jpg', () => {
  const unconf = resolveCameraConfig({ ...DEFAULT_SETTINGS, cameraUrl: '' });
  assert.equal(unconf.configured, false);
  assert.equal(unconf.snapshotUrl, null);

  const settings: KarenSettings = {
    ...DEFAULT_SETTINGS,
    cameraUrl: 'http://192.168.1.42:8080/video',
    cameraTimeoutMs: 200,
    visionIntervalSec: 1,
    visionModel: 'gemini-3.5-flash-lite',
  };
  const resolved = resolveCameraConfig(settings);
  assert.equal(resolved.configured, true);
  assert.equal(resolved.snapshotUrl, 'http://192.168.1.42:8080/shot.jpg');
  assert.equal(resolved.timeoutMs, 1500);
  assert.equal(resolved.intervalSec, 3);

  const blocked = resolveCameraConfig({
    ...DEFAULT_SETTINGS,
    cameraUrl: 'http://[::ffff:169.254.169.254]/latest/meta-data',
  });
  assert.equal(blocked.configured, false);
  assert.ok(blocked.error);
});

test('CameraStatusTracker transitions cleanly through connect, pause, resume, error, and disconnect', () => {
  const tracker = new CameraStatusTracker();
  assert.equal(tracker.getSnapshot(false).state, 'disconnected');

  tracker.setConnecting('ip_webcam');
  assert.equal(tracker.getSnapshot(true).state, 'connecting');

  tracker.setPaused();
  assert.equal(tracker.getSnapshot(true).state, 'paused');
  tracker.resume();
  assert.equal(tracker.getSnapshot(true).state, 'disconnected');

  tracker.recordSuccess(2048, 'image/jpeg', 42, 'ip_webcam');
  const connected = tracker.getSnapshot(true);
  assert.equal(connected.state, 'connected');
  assert.equal(connected.lastFrameBytes, 2048);
  assert.equal(connected.lastLatencyMs, 42);

  tracker.setPaused();
  tracker.resume();
  assert.equal(tracker.getSnapshot(true).state, 'connected');

  tracker.recordError('Camera request timed out.');
  const errored = tracker.getSnapshot(true);
  assert.equal(errored.state, 'error');
  assert.equal(errored.consecutiveErrors, 1);

  tracker.setDisconnected();
  assert.equal(tracker.getSnapshot(true).state, 'disconnected');
  assert.equal(tracker.getSnapshot(true).consecutiveErrors, 0);
});

test('fetchCameraSnapshot handles valid images, redirects, HTTP 500, invalid MIME, oversized content, and timeouts', async () => {
  const png = makeTinyPng();
  let mode: 'ok' | 'redirect' | 'http500' | 'html' | 'huge' | 'hang' = 'ok';
  const server = http.createServer((_req, res) => {
    if (mode === 'hang') return;
    if (mode === 'redirect') {
      res.writeHead(302, { Location: '/next' });
      res.end();
      return;
    }
    if (mode === 'http500') {
      res.writeHead(500);
      res.end('boom');
      return;
    }
    if (mode === 'html') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>not image</html>');
      return;
    }
    if (mode === 'huge') {
      res.writeHead(200, { 'Content-Length': String(7 * 1024 * 1024) });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(png.length) });
    res.end(png);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const url = `http://127.0.0.1:${addr.port}/shot.jpg`;

  try {
    mode = 'ok';
    const frame = await fetchCameraSnapshot(url, 1500);
    assert.equal(frame.mimeType, 'image/png');
    assert.equal(frame.bytes, png.length);
    assert.equal(frame.sha256Short.length, 16);

    mode = 'redirect';
    await assert.rejects(() => fetchCameraSnapshot(url, 1500), /redirect/i);

    mode = 'http500';
    await assert.rejects(() => fetchCameraSnapshot(url, 1500), /HTTP 500/i);

    mode = 'html';
    await assert.rejects(() => fetchCameraSnapshot(url, 1500), /valid JPEG, PNG, or WebP/i);

    mode = 'huge';
    await assert.rejects(() => fetchCameraSnapshot(url, 1500), /6 MB safety limit/i);

    mode = 'hang';
    await assert.rejects(() => fetchCameraSnapshot(url, 300), /timed out/i);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('visionPrompts enforces grounded privacy-safe instructions and sanitizes input length', () => {
  assert.equal(sanitizeVisionQuestion('   '), DEFAULT_VISION_QUESTION);
  assert.equal(sanitizeVisionQuestion('x'.repeat(900)).length, 600);
  assert.match(VISION_SYSTEM_INSTRUCTION, /Never claim to see/i);
  assert.match(VISION_SYSTEM_INSTRUCTION, /Do not identify specific individuals/i);
  assert.match(VISION_SYSTEM_INSTRUCTION, /sensitive personal characteristics/i);
});
