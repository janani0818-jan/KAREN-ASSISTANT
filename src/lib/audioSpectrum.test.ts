import test from 'node:test';
import assert from 'node:assert/strict';
import {
  downsampleFrequencyBins,
  smoothSpectrumLevels,
  synthesizeActivitySpectrum,
  updatePeakHolds,
} from './audioSpectrum';

test('downsampleFrequencyBins maps raw FFT bins logarithmically into normalized bars', () => {
  const bins = new Uint8Array(128);
  bins[2] = 255;
  bins[40] = 128;
  bins[110] = 200;

  const bars = downsampleFrequencyBins(bins, 16);
  assert.equal(bars.length, 16);
  assert.ok(bars.every((v) => v >= 0 && v <= 1));
  assert.ok(bars[0] > 0.4, 'Low voice frequency bin should drive lower bars');
  assert.ok(bars[14] > 0.2 || bars[15] > 0.2, 'Upper active bin should appear in higher bars');
  assert.deepEqual(downsampleFrequencyBins(new Uint8Array(0), 4), [0, 0, 0, 0]);
  assert.deepEqual(downsampleFrequencyBins(bins, 0), []);
});

test('smoothSpectrumLevels rises faster on attack than it falls on release', () => {
  const rising = smoothSpectrumLevels([0.1, 0.2], [0.9, 0.2], 0.6, 0.15);
  const falling = smoothSpectrumLevels([0.9, 0.2], [0.1, 0.2], 0.6, 0.15);

  const riseDelta = rising[0] - 0.1;
  const fallDelta = 0.9 - falling[0];
  assert.ok(riseDelta > fallDelta * 2, 'Attack step should exceed release step significantly');
  assert.equal(rising[1], 0.2);
});

test('updatePeakHolds captures new peaks immediately and decays older peaks smoothly', () => {
  const peaks1 = updatePeakHolds([0.2, 0.8], [0.65, 0.3], 0.05);
  assert.equal(peaks1[0], 0.65);
  assert.ok(Math.abs(peaks1[1] - 0.75) < 0.0001);

  const peaks2 = updatePeakHolds([0.2], [0.19], 0.05);
  assert.equal(peaks2[0], 0.19, 'Peak should never drop below current bar level');
});

test('synthesizeActivitySpectrum produces distinct bounded energy profiles per state', () => {
  const idle = synthesizeActivitySpectrum(24, 'idle', 1.2, 0);
  const speaking = synthesizeActivitySpectrum(24, 'speaking', 1.2, 0);
  const listening = synthesizeActivitySpectrum(24, 'listening', 1.2, 0.85);
  const error = synthesizeActivitySpectrum(24, 'error', 1.2, 0);

  const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;

  assert.equal(idle.length, 24);
  assert.ok(speaking.every((v) => v >= 0 && v <= 1));
  assert.ok(avg(speaking) > avg(idle), 'Speaking should render higher energy than idle');
  assert.ok(avg(listening) > avg(idle), 'Active listening should render higher energy than idle');
  assert.ok(avg(error) < avg(speaking), 'Error state should remain subdued compared to speaking');
});
