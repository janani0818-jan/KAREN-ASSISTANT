import { useEffect, useRef, type RefObject } from 'react';
import {
  downsampleFrequencyBins,
  smoothSpectrumLevels,
  synthesizeActivitySpectrum,
  updatePeakHolds,
} from '../lib/audioSpectrum';
import type { AssistantActivity } from '../types';

interface KarenCoreProps {
  activity: AssistantActivity;
  micLevel: number;
  size?: 'lg' | 'sm';
  label?: string;
}

const ACTIVITY_LABELS: Record<AssistantActivity, string> = {
  idle: 'Standby',
  listening: 'Listening',
  thinking: 'Processing',
  speaking: 'Speaking',
  error: 'Attention required',
};

const ACTIVITY_COLORS: Record<
  AssistantActivity,
  { primary: string; secondary: string; core: string }
> = {
  idle: { primary: '#C5A46D', secondary: '#9299A5', core: '#E6E8ED' },
  listening: { primary: '#D9BC8A', secondary: '#C5A46D', core: '#FAF6EE' },
  thinking: { primary: '#C5A46D', secondary: '#B6BBC4', core: '#E6E8ED' },
  speaking: { primary: '#E0C696', secondary: '#C5A46D', core: '#FAF6EE' },
  error: { primary: '#E57373', secondary: '#9299A5', core: '#FDE8E8' },
};

export function KarenCore({ activity, micLevel, size = 'lg', label }: KarenCoreProps) {
  const palette = ACTIVITY_COLORS[activity];
  const dimension = size === 'lg' ? 236 : 124;
  const scaleBump = activity === 'listening' ? 1 + Math.min(0.16, micLevel * 0.16) : 1;

  return (
    <div
      className="flex flex-col items-center justify-center select-none"
      data-testid="karen-activity-core"
      data-activity={activity}
    >
      <div
        className="relative flex items-center justify-center"
        style={{ width: dimension, height: dimension }}
      >
        <svg
          viewBox="0 0 240 240"
          className="h-full w-full"
          role="img"
          aria-label={`KAREN assistant state: ${label ?? ACTIVITY_LABELS[activity]}`}
        >
          <defs>
            <radialGradient id="karen-core-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={palette.primary} stopOpacity="0.22" />
              <stop offset="50%" stopColor={palette.primary} stopOpacity="0.06" />
              <stop offset="100%" stopColor="#090B10" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="karen-inner-iris" cx="46%" cy="38%" r="60%">
              <stop offset="0%" stopColor={palette.core} stopOpacity="0.16" />
              <stop offset="44%" stopColor="#171B23" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#090B10" stopOpacity="0.98" />
            </radialGradient>
            <linearGradient id="karen-bezel-stroke" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#E6E8ED" stopOpacity="0.28" />
              <stop offset="50%" stopColor={palette.primary} stopOpacity="0.45" />
              <stop offset="100%" stopColor="#9299A5" stopOpacity="0.12" />
            </linearGradient>
          </defs>

          {/* Restrained ambient halo */}
          <circle
            cx="120"
            cy="120"
            r="112"
            fill="url(#karen-core-glow)"
            className="karen-core-halo"
          />

          {/* Outer precision bezel ring */}
          <circle
            cx="120"
            cy="120"
            r="102"
            fill="none"
            stroke="url(#karen-bezel-stroke)"
            strokeWidth="1"
          />

          {/* Watchmaker / automotive radial degree indices */}
          <g className={activity === 'thinking' ? 'karen-orbit-fast' : 'karen-orbit-slow'}>
            {Array.from({ length: 48 }).map((_, i) => {
              const angle = (i * 7.5 * Math.PI) / 180;
              const isMajor = i % 4 === 0;
              const r1 = isMajor ? 92 : 96;
              const r2 = 100;
              return (
                <line
                  key={i}
                  x1={120 + Math.cos(angle) * r1}
                  y1={120 + Math.sin(angle) * r1}
                  x2={120 + Math.cos(angle) * r2}
                  y2={120 + Math.sin(angle) * r2}
                  stroke={isMajor ? palette.primary : 'rgba(146,153,165,0.28)'}
                  strokeOpacity={isMajor ? (activity === 'idle' ? 0.52 : 0.9) : 0.42}
                  strokeWidth={isMajor ? 1.4 : 0.9}
                />
              );
            })}
          </g>

          {/* Counter-rotating champagne arc segments */}
          <g className="karen-orbit-reverse">
            <circle
              cx="120"
              cy="120"
              r="79"
              fill="none"
              stroke={palette.primary}
              strokeOpacity={activity === 'idle' ? 0.34 : 0.82}
              strokeWidth="1.6"
              strokeDasharray="58 34 26 34 98 46"
              strokeLinecap="round"
            />
          </g>

          {/* Secondary hairline ring */}
          <circle
            cx="120"
            cy="120"
            r="65"
            fill="none"
            stroke="rgba(230,232,237,0.14)"
            strokeWidth="0.9"
          />

          {/* Sculpted Obsidian glass core responding to live audio */}
          <g
            className="transition-transform duration-150 ease-out"
            style={{ transform: `scale(${scaleBump})`, transformOrigin: '120px 120px' }}
          >
            <circle
              cx="120"
              cy="120"
              r="52"
              fill="url(#karen-inner-iris)"
              stroke={palette.primary}
              strokeOpacity={activity === 'idle' ? 0.42 : 0.86}
              strokeWidth="1.2"
              className="karen-core-breathe"
            />
            <circle
              cx="120"
              cy="120"
              r="34"
              fill="none"
              stroke="rgba(230,232,237,0.18)"
              strokeWidth="0.9"
              strokeDasharray="8 10"
              className={
                activity === 'thinking' || activity === 'speaking'
                  ? 'karen-orbit-fast'
                  : 'karen-orbit-slow'
              }
            />
            {/* Minimal champagne aperture focal ring */}
            <circle
              cx="120"
              cy="120"
              r="18"
              fill="none"
              stroke={palette.primary}
              strokeOpacity={activity === 'idle' ? 0.45 : 0.8}
              strokeWidth="1.2"
            />
            <circle
              cx="120"
              cy="120"
              r="6"
              fill={palette.primary}
              fillOpacity={activity === 'idle' ? 0.85 : 1}
            />
          </g>
        </svg>
      </div>

      {size === 'lg' && (
        <p className="mt-2.5 text-xs font-medium tracking-[0.14em] text-[#C5A46D]">
          {label ?? ACTIVITY_LABELS[activity]}
        </p>
      )}
    </div>
  );
}

export interface FrequencyBarGraphProps {
  activity: AssistantActivity;
  micLevel: number;
  frequencyDataRef?: RefObject<Uint8Array | null>;
  height?: number;
  barCount?: number;
  variant?: 'header' | 'compact' | 'panel';
  showPeaks?: boolean;
  className?: string;
  testId?: string;
}

export function FrequencyBarGraph({
  activity,
  micLevel,
  frequencyDataRef,
  height = 46,
  barCount,
  variant = 'panel',
  showPeaks = true,
  className = '',
  testId,
}: FrequencyBarGraphProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const micRef = useRef(micLevel);
  const activityRef = useRef(activity);
  const freqRef = useRef(frequencyDataRef);

  const resolvedBars = barCount ?? (variant === 'header' ? 16 : variant === 'compact' ? 28 : 48);

  useEffect(() => {
    micRef.current = micLevel;
  }, [micLevel]);

  useEffect(() => {
    activityRef.current = activity;
  }, [activity]);

  useEffect(() => {
    freqRef.current = frequencyDataRef;
  }, [frequencyDataRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
        document.documentElement.classList.contains('karen-reduced-motion'));

    let rafId = 0;
    let phase = 0;
    let initialized = false;
    let smoothedLevels = Array.from({ length: resolvedBars }, () => 0);
    let peakLevels = Array.from({ length: resolvedBars }, () => 0);

    const drawBars = (w: number, h: number, dpr: number, act: AssistantActivity) => {
      ctx.clearRect(0, 0, w, h);

      const bottomPad = variant === 'header' ? 1 * dpr : 2 * dpr;
      const topPad = variant === 'header' ? 2 * dpr : 4 * dpr;
      const usableH = Math.max(8 * dpr, h - bottomPad - topPad);
      const baselineY = h - bottomPad;

      // Subtle hairline baseline
      ctx.fillStyle =
        act === 'error'
          ? 'rgba(229, 115, 115, 0.28)'
          : 'rgba(230, 232, 237, 0.1)';
      ctx.fillRect(0, baselineY, w, Math.max(1, dpr));

      if (variant === 'panel') {
        ctx.fillStyle = 'rgba(230, 232, 237, 0.045)';
        ctx.fillRect(0, topPad + usableH * 0.5, w, Math.max(1, dpr * 0.75));
      }

      const gap = (variant === 'header' ? 2 : variant === 'compact' ? 2.5 : 3.2) * dpr;
      const totalGap = gap * Math.max(0, resolvedBars - 1);
      const barWidth = Math.max(1.8 * dpr, (w - totalGap) / resolvedBars);

      const gradient = ctx.createLinearGradient(0, topPad, 0, baselineY);
      if (act === 'error') {
        gradient.addColorStop(0, 'rgba(229, 115, 115, 0.92)');
        gradient.addColorStop(0.55, 'rgba(185, 84, 84, 0.68)');
        gradient.addColorStop(1, 'rgba(127, 29, 29, 0.28)');
      } else if (act === 'listening') {
        gradient.addColorStop(0, 'rgba(240, 224, 192, 0.98)');
        gradient.addColorStop(0.46, 'rgba(197, 164, 109, 0.9)');
        gradient.addColorStop(1, 'rgba(146, 153, 165, 0.24)');
      } else if (act === 'speaking') {
        gradient.addColorStop(0, 'rgba(230, 232, 237, 0.94)');
        gradient.addColorStop(0.48, 'rgba(197, 164, 109, 0.84)');
        gradient.addColorStop(1, 'rgba(146, 153, 165, 0.22)');
      } else if (act === 'thinking') {
        gradient.addColorStop(0, 'rgba(214, 186, 136, 0.88)');
        gradient.addColorStop(0.55, 'rgba(146, 153, 165, 0.56)');
        gradient.addColorStop(1, 'rgba(23, 27, 35, 0.3)');
      } else {
        gradient.addColorStop(0, 'rgba(197, 164, 109, 0.68)');
        gradient.addColorStop(0.55, 'rgba(146, 153, 165, 0.36)');
        gradient.addColorStop(1, 'rgba(146, 153, 165, 0.14)');
      }

      const peakColor =
        act === 'error'
          ? 'rgba(229, 115, 115, 0.8)'
          : act === 'idle'
            ? 'rgba(197, 164, 109, 0.56)'
            : 'rgba(230, 232, 237, 0.9)';

      for (let i = 0; i < resolvedBars; i++) {
        const level = smoothedLevels[i] ?? 0;
        const barH = Math.max(2 * dpr, level * usableH);
        const x = i * (barWidth + gap);
        const y = baselineY - barH;
        const radius = Math.min(barWidth / 2, 2 * dpr);

        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, [radius, radius, 0, 0]);
        ctx.fill();

        if (showPeaks && variant !== 'header') {
          const peakVal = peakLevels[i] ?? level;
          const peakY = baselineY - Math.max(2 * dpr, peakVal * usableH) - 2.5 * dpr;
          if (peakY >= 0 && peakY < y - 1 * dpr) {
            ctx.fillStyle = peakColor;
            ctx.fillRect(x, peakY, barWidth, Math.max(1.25 * dpr, 1.25));
          }
        }
      }
    };

    const renderFrame = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(60, Math.round(rect.width * dpr));
      const targetH = Math.max(16, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const act = activityRef.current;
      const liveBins = freqRef.current?.current ?? null;
      let targetLevels: number[];

      if (act === 'listening' && liveBins && liveBins.length > 0) {
        const maxSample = liveBins.reduce((m, v) => (v > m ? v : m), 0);
        targetLevels =
          maxSample > 2
            ? downsampleFrequencyBins(liveBins, resolvedBars)
            : synthesizeActivitySpectrum(resolvedBars, act, phase, micRef.current);
      } else {
        targetLevels = synthesizeActivitySpectrum(resolvedBars, act, phase, micRef.current);
      }

      if (!initialized) {
        smoothedLevels = [...targetLevels];
        peakLevels = targetLevels.map((v) => Math.min(1, v + 0.05));
        initialized = true;
      } else {
        smoothedLevels = smoothSpectrumLevels(
          smoothedLevels,
          targetLevels,
          act === 'listening' ? 0.62 : 0.4,
          act === 'idle' ? 0.1 : 0.16,
        );
        peakLevels = updatePeakHolds(peakLevels, smoothedLevels, act === 'idle' ? 0.008 : 0.015);
      }

      drawBars(canvas.width, canvas.height, dpr, act);

      if (!prefersReduced) {
        phase += act === 'idle' ? 0.04 : act === 'thinking' ? 0.085 : 0.1;
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();
    return () => cancelAnimationFrame(rafId);
  }, [resolvedBars, showPeaks, variant]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height }}
      className={`block w-full ${className}`}
      data-testid={testId}
      aria-hidden="true"
    />
  );
}

interface AudioWaveformProps {
  activity: AssistantActivity;
  micLevel: number;
  frequencyDataRef?: RefObject<Uint8Array | null>;
  height?: number;
}

export function AudioWaveform({
  activity,
  micLevel,
  frequencyDataRef,
  height = 46,
}: AudioWaveformProps) {
  return (
    <FrequencyBarGraph
      activity={activity}
      micLevel={micLevel}
      frequencyDataRef={frequencyDataRef}
      height={height}
      variant="panel"
      testId="panel-frequency-graph"
    />
  );
}
