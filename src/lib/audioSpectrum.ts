import type { AssistantActivity } from '../types';

/**
 * Downsamples raw FFT byte bins (0..255) into `barCount` normalized levels (0..1)
 * using a logarithmic curve so voice frequencies spread naturally across the graph.
 */
export function downsampleFrequencyBins(
  rawBins: Uint8Array | ArrayLike<number>,
  barCount: number,
): number[] {
  if (barCount <= 0) return [];
  const length = rawBins.length;
  if (length === 0) return Array.from({ length: barCount }, () => 0);

  // Skip bin 0 (DC offset) when possible and cap at 88% of Nyquist for voice/music focus
  const minBin = length > 4 ? 1 : 0;
  const maxBin = Math.max(minBin + 1, Math.floor(length * 0.88));
  const span = maxBin - minBin;

  const result: number[] = [];
  for (let i = 0; i < barCount; i++) {
    const t0 = i / barCount;
    const t1 = (i + 1) / barCount;
    const start = minBin + Math.floor(Math.pow(t0, 1.55) * span);
    const endRaw = minBin + Math.ceil(Math.pow(t1, 1.55) * span);
    const end = Math.min(length, Math.max(start + 1, endRaw));

    let peak = 0;
    let sum = 0;
    let count = 0;
    for (let b = start; b < end; b++) {
      const value = rawBins[b] ?? 0;
      if (value > peak) peak = value;
      sum += value;
      count++;
    }
    const avg = count > 0 ? sum / count : 0;
    const blended = avg * 0.45 + peak * 0.55;
    // Slight gentle gamma lift so quieter speech nuances remain clearly legible
    const normalized = Math.min(1, Math.max(0, Math.pow(blended / 255, 0.88)));
    result.push(normalized);
  }
  return result;
}

/**
 * Applies fast-attack, smooth-release smoothing across frequency bars.
 */
export function smoothSpectrumLevels(
  previous: number[],
  target: number[],
  attack = 0.58,
  release = 0.16,
): number[] {
  const safeAttack = Math.min(1, Math.max(0.01, attack));
  const safeRelease = Math.min(1, Math.max(0.01, release));

  return target.map((nextVal, i) => {
    const clampedTarget = Math.min(1, Math.max(0, nextVal));
    const prevVal = previous[i] ?? 0;
    const coeff = clampedTarget >= prevVal ? safeAttack : safeRelease;
    const smoothed = prevVal + (clampedTarget - prevVal) * coeff;
    return smoothed < 0.002 ? 0 : smoothed;
  });
}

/**
 * Tracks floating peak-hold markers per bar with steady decay when signal falls.
 */
export function updatePeakHolds(
  previousPeaks: number[],
  currentLevels: number[],
  decay = 0.018,
): number[] {
  const safeDecay = Math.max(0, decay);
  return currentLevels.map((level, i) => {
    const clamped = Math.min(1, Math.max(0, level));
    const prev = previousPeaks[i] ?? 0;
    if (clamped >= prev) {
      return clamped;
    }
    return Math.max(clamped, prev - safeDecay);
  });
}

/**
 * Computes responsive fallback spectrum levels when a live microphone AnalyserNode
 * is inactive (standby, thinking, speaking TTS, or error state).
 */
export function synthesizeActivitySpectrum(
  barCount: number,
  activity: AssistantActivity,
  phase: number,
  micLevel = 0,
): number[] {
  if (barCount <= 0) return [];
  const clampedMic = Math.min(1, Math.max(0, micLevel));
  const levels: number[] = [];

  for (let i = 0; i < barCount; i++) {
    const norm = barCount === 1 ? 0.5 : i / (barCount - 1);
    // Natural spectral roll-off envelope centered slightly left of middle
    const envelope = 0.35 + 0.65 * Math.sin(Math.pow(norm, 0.85) * Math.PI);
    let value = 0.08;

    if (activity === 'listening') {
      const energy = Math.max(0.24, clampedMic);
      const wave =
        0.52 +
        0.3 * Math.sin(phase * 2.2 + i * 0.44) +
        0.18 * Math.cos(phase * 1.15 - i * 0.72);
      value = Math.min(1, (0.14 + energy * 0.86 * wave) * envelope);
    } else if (activity === 'speaking') {
      const cadence =
        0.42 +
        0.36 * Math.abs(Math.sin(phase * 1.65 + i * 0.31)) +
        0.22 * Math.abs(Math.cos(phase * 0.92 - i * 0.53));
      const syllableGate = 0.72 + 0.28 * Math.sin(phase * 0.55);
      value = Math.min(1, (0.16 + 0.76 * cadence * syllableGate) * envelope);
    } else if (activity === 'thinking') {
      const sweepPos = (Math.sin(phase * 0.85) + 1) / 2;
      const distance = Math.abs(norm - sweepPos);
      const beam = Math.max(0, 1 - distance * 3.4);
      value = Math.min(1, (0.11 + beam * 0.52 + 0.08 * Math.sin(phase * 1.4 + i * 0.5)));
    } else if (activity === 'error') {
      value = 0.12 + 0.08 * Math.abs(Math.sin(phase * 0.4 + i * 0.3));
    } else {
      // Calm standby harmonic skyline with clearly legible vertical gradient bars
      const shimmer =
        0.5 +
        0.3 * Math.sin(phase * 0.6 + i * 0.36) +
        0.2 * Math.cos(phase * 0.34 - i * 0.58);
      const skyline = 0.42 + 0.58 * Math.sin(Math.pow(norm, 0.85) * Math.PI);
      value = (0.16 + 0.34 * shimmer) * skyline;
    }

    levels.push(Math.min(1, Math.max(0.03, value)));
  }

  return levels;
}
