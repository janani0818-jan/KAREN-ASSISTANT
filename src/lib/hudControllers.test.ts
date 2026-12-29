import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampHudCaptureIntervalSec,
  createDisplayModeController,
  createVisionFrameGate,
  describeCameraStatusLabel,
  formatFrameBytes,
  shouldAutoResumeOnForeground,
} from './hudControllers.ts';

test('DisplayModeController supports switch, toggle, getter, and subscribers', () => {
  const ctrl = createDisplayModeController('camera_hud');
  const seen: string[] = [];
  const unsubscribe = ctrl.subscribe((m) => seen.push(m));

  assert.equal(ctrl.getCurrentDisplayMode(), 'camera_hud');
  ctrl.switchToFullScreenVision();
  assert.equal(ctrl.getCurrentDisplayMode(), 'fullscreen_vision');
  // Calling same mode does not emit duplicate event
  ctrl.switchToFullScreenVision();
  assert.deepEqual(seen, ['fullscreen_vision']);

  const toggled = ctrl.toggleDisplayMode();
  assert.equal(toggled, 'camera_hud');
  assert.equal(ctrl.getCurrentDisplayMode(), 'camera_hud');

  unsubscribe();
  ctrl.switchToFullScreenVision();
  assert.deepEqual(seen, ['fullscreen_vision', 'camera_hud']);
});

test('VisionFrameGate enforces single-flight concurrency, interval, offline deferral, and stop', () => {
  const gate = createVisionFrameGate();

  // First call allowed
  assert.equal(
    gate.canDispatch({
      nowMs: 1000,
      intervalSec: 4,
      isOnline: true,
      paused: false,
      privacyLocked: false,
    }).allowed,
    true,
  );

  // Concurrent call blocked while in-flight
  gate.beginRequest(1000);
  const busy = gate.canDispatch({
    nowMs: 1500,
    intervalSec: 4,
    isOnline: true,
    paused: false,
    privacyLocked: false,
    force: true,
  });
  assert.equal(busy.allowed, false);
  assert.equal(busy.reason, 'in_flight');
  assert.equal(gate.getStats().droppedConcurrent, 1);

  // Finish success and record timestamp + bytes
  gate.endRequest({
    success: true,
    analyzedAt: '2026-12-28T10:00:00.000Z',
    bytes: 48_000,
    width: 640,
    height: 360,
  });
  assert.equal(gate.getStats().totalAnalyzed, 1);
  assert.equal(gate.getStats().lastFrameBytes, 48_000);
  assert.equal(gate.getStats().lastSuccessAt, '2026-12-28T10:00:00.000Z');

  // Interval not yet elapsed
  const tooSoon = gate.canDispatch({
    nowMs: 3000,
    intervalSec: 4,
    isOnline: true,
    paused: false,
    privacyLocked: false,
  });
  assert.equal(tooSoon.allowed, false);
  assert.equal(tooSoon.reason, 'interval_not_elapsed');

  // Offline blocks transmission cleanly
  const off = gate.canDispatch({
    nowMs: 9000,
    intervalSec: 4,
    isOnline: false,
    paused: false,
    privacyLocked: false,
    force: true,
  });
  assert.equal(off.allowed, false);
  assert.equal(off.reason, 'offline');
  assert.equal(gate.getStats().blockedOffline, 1);

  // Stop blocks immediately even with force: true
  gate.stop();
  const halted = gate.canDispatch({
    nowMs: 12000,
    intervalSec: 4,
    isOnline: true,
    paused: false,
    privacyLocked: false,
    force: true,
  });
  assert.equal(halted.allowed, false);
  assert.equal(halted.reason, 'stopped');

  gate.resume();
  assert.equal(
    gate.canDispatch({
      nowMs: 12000,
      intervalSec: 4,
      isOnline: true,
      paused: false,
      privacyLocked: false,
      force: true,
    }).allowed,
    true,
  );
});

test('shouldAutoResumeOnForeground respects explicit stop and privacy lock', () => {
  assert.equal(
    shouldAutoResumeOnForeground({
      statusBeforeHide: 'background_suspended',
      explicitlyStopped: false,
      privacyLocked: false,
    }),
    true,
  );
  assert.equal(
    shouldAutoResumeOnForeground({
      statusBeforeHide: 'background_suspended',
      explicitlyStopped: true,
      privacyLocked: false,
    }),
    false,
  );
  assert.equal(
    shouldAutoResumeOnForeground({
      statusBeforeHide: 'background_suspended',
      explicitlyStopped: false,
      privacyLocked: true,
    }),
    false,
  );
  assert.equal(
    shouldAutoResumeOnForeground({
      statusBeforeHide: 'paused',
      explicitlyStopped: false,
      privacyLocked: false,
    }),
    false,
  );
});

test('describeCameraStatusLabel, clampHudCaptureIntervalSec, and formatFrameBytes stay accurate', () => {
  assert.equal(clampHudCaptureIntervalSec(1), 2);
  assert.equal(clampHudCaptureIntervalSec(60), 30);
  assert.equal(clampHudCaptureIntervalSec(Number.NaN), 4);
  assert.equal(describeCameraStatusLabel('active', 'environment', 'granted'), 'Cam live · Rear');
  assert.equal(describeCameraStatusLabel('paused', 'user', 'granted'), 'Cam paused · Front');
  assert.equal(describeCameraStatusLabel('idle', 'environment', 'insecure_context'), 'HTTPS required');
  assert.equal(describeCameraStatusLabel('stopped', 'environment', 'granted'), 'Cam stopped');
  assert.equal(formatFrameBytes(0), '—');
  assert.equal(formatFrameBytes(512), '512 B');
  assert.equal(formatFrameBytes(24576), '24 KB');
});
