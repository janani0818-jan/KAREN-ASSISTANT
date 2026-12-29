import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampCameraTimeoutMs,
  clampVisionIntervalSec,
  computeResizedDimensions,
  deriveSnapshotUrl,
  detectImageMimeFromBytes,
  formatSafeCameraLabel,
  isPrivateLanUrl,
  shouldSkipDuplicateFrame,
  validateCameraUrl,
} from './visionLogic';

test('validateCameraUrl accepts LAN IP Webcam URLs and blocks unsafe targets', () => {
  assert.equal(validateCameraUrl('http://192.168.1.42:8080/shot.jpg').valid, true);
  assert.equal(validateCameraUrl('https://camera.local:8443/snapshot').valid, true);
  assert.equal(validateCameraUrl('http://10.0.0.15:8080').valid, true);

  assert.equal(validateCameraUrl('').valid, false);
  assert.equal(validateCameraUrl('file:///etc/passwd').valid, false);
  assert.equal(validateCameraUrl('ftp://192.168.1.2/shot.jpg').valid, false);
  assert.equal(validateCameraUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateCameraUrl('http://[::ffff:169.254.169.254]/latest/meta-data').valid, false);
  assert.equal(validateCameraUrl('http://metadata.google.internal/computeMetadata/v1/').valid, false);
});

test('isPrivateLanUrl detects RFC1918 and .local camera endpoints', () => {
  assert.equal(isPrivateLanUrl('http://192.168.1.25:8080/shot.jpg'), true);
  assert.equal(isPrivateLanUrl('http://10.0.0.12:8080/video'), true);
  assert.equal(isPrivateLanUrl('http://172.16.5.9:8080/shot.jpg'), true);
  assert.equal(isPrivateLanUrl('http://172.31.255.1:8080/shot.jpg'), true);
  assert.equal(isPrivateLanUrl('http://phone.local:8080/shot.jpg'), true);
  assert.equal(isPrivateLanUrl('http://172.32.0.1:8080/shot.jpg'), false);
  assert.equal(isPrivateLanUrl('https://example.com/shot.jpg'), false);
});

test('deriveSnapshotUrl maps base and /video IP Webcam URLs to /shot.jpg', () => {
  assert.equal(deriveSnapshotUrl('http://192.168.1.42:8080'), 'http://192.168.1.42:8080/shot.jpg');
  assert.equal(deriveSnapshotUrl('http://192.168.1.42:8080/'), 'http://192.168.1.42:8080/shot.jpg');
  assert.equal(deriveSnapshotUrl('http://192.168.1.42:8080/video'), 'http://192.168.1.42:8080/shot.jpg');
  assert.equal(deriveSnapshotUrl('http://192.168.1.42:8080/photo.jpg'), 'http://192.168.1.42:8080/photo.jpg');
});

test('formatSafeCameraLabel strips embedded credentials and query tokens', () => {
  assert.equal(
    formatSafeCameraLabel('http://user:secret@192.168.1.20:8080/shot.jpg?token=abc123'),
    'http://192.168.1.20:8080/shot.jpg',
  );
  assert.equal(formatSafeCameraLabel(''), 'Not configured');
});

test('clampVisionIntervalSec and clampCameraTimeoutMs keep safe bounds', () => {
  assert.equal(clampVisionIntervalSec(1), 3);
  assert.equal(clampVisionIntervalSec(12), 12);
  assert.equal(clampVisionIntervalSec(999), 120);
  assert.equal(clampVisionIntervalSec(NaN), 8);

  assert.equal(clampCameraTimeoutMs(500), 1500);
  assert.equal(clampCameraTimeoutMs(4500), 4500);
  assert.equal(clampCameraTimeoutMs(99999), 15000);
});

test('computeResizedDimensions scales large frames preserving aspect ratio', () => {
  assert.deepEqual(computeResizedDimensions(640, 480, 1024), {
    width: 640,
    height: 480,
    scaled: false,
  });
  assert.deepEqual(computeResizedDimensions(2048, 1024, 1024), {
    width: 1024,
    height: 512,
    scaled: true,
  });
  assert.deepEqual(computeResizedDimensions(1000, 2000, 1000), {
    width: 500,
    height: 1000,
    scaled: true,
  });
});

test('shouldSkipDuplicateFrame skips identical hashes unless forced', () => {
  assert.equal(shouldSkipDuplicateFrame('abc123', 'abc123', false), true);
  assert.equal(shouldSkipDuplicateFrame('abc123', 'abc123', true), false);
  assert.equal(shouldSkipDuplicateFrame('abc123', 'xyz789', false), false);
  assert.equal(shouldSkipDuplicateFrame(null, 'xyz789', false), false);
});

test('detectImageMimeFromBytes identifies JPEG, PNG, and WebP signatures', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  const invalid = new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0, 0, 0, 0, 0, 0]);

  assert.equal(detectImageMimeFromBytes(jpeg), 'image/jpeg');
  assert.equal(detectImageMimeFromBytes(png), 'image/png');
  assert.equal(detectImageMimeFromBytes(webp), 'image/webp');
  assert.equal(detectImageMimeFromBytes(invalid), null);
});
