import { checkDailyBudget, estimateRequestCostUsd } from '../src/lib/standaloneLogic.ts';
import type { ApiUsageSnapshot, KarenSettings } from '../src/types.ts';
import { getServerKeyValue, setServerKeyValue } from './db.ts';

const USAGE_DB_KEY = 'api_usage_daily_v1';

interface StoredUsage {
  dateKey: string;
  requestCount: number;
  visionCount: number;
  voiceCount: number;
  estimatedUsd: number;
}

const burstWindowTimestamps: number[] = [];
const MAX_BURST_PER_MIN = 35;

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function readStoredUsage(): StoredUsage {
  const key = todayKey();
  const raw = getServerKeyValue(USAGE_DB_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<StoredUsage>;
      if (parsed.dateKey === key) {
        return {
          dateKey: key,
          requestCount: Number(parsed.requestCount) || 0,
          visionCount: Number(parsed.visionCount) || 0,
          voiceCount: Number(parsed.voiceCount) || 0,
          estimatedUsd: Number(parsed.estimatedUsd) || 0,
        };
      }
    } catch {
      // reset cleanly on parse error
    }
  }
  return { dateKey: key, requestCount: 0, visionCount: 0, voiceCount: 0, estimatedUsd: 0 };
}

export function getUsageSnapshot(settings: KarenSettings): ApiUsageSnapshot {
  const u = readStoredUsage();
  const gate = checkDailyBudget({
    requestCount: u.requestCount,
    estimatedUsd: u.estimatedUsd,
    dailyRequestLimit: settings.dailyRequestLimit,
    dailySpendLimitUsd: settings.dailySpendLimitUsd,
    nextCostUsd: 0,
  });
  return {
    ...u,
    estimatedUsd: Number(u.estimatedUsd.toFixed(4)),
    dailyRequestLimit: settings.dailyRequestLimit,
    dailySpendLimitUsd: settings.dailySpendLimitUsd,
    limitReached: !gate.allowed,
    reason: gate.reason,
  };
}

/**
 * Checks per-minute burst throttle and daily request/spending limits before invoking cloud AI APIs.
 */
export function enforceUsageLimit(
  kind: 'chat' | 'vision' | 'stt' | 'tts',
  settings: KarenSettings,
): { allowed: boolean; status: number; error?: string } {
  const now = Date.now();
  while (burstWindowTimestamps.length > 0 && now - burstWindowTimestamps[0] > 60_000) {
    burstWindowTimestamps.shift();
  }
  if (burstWindowTimestamps.length >= MAX_BURST_PER_MIN) {
    return {
      allowed: false,
      status: 429,
      error: 'Too many requests in the past minute. Wait a few seconds and try again.',
    };
  }

  const u = readStoredUsage();
  const nextCostUsd = estimateRequestCostUsd(kind);
  const budget = checkDailyBudget({
    requestCount: u.requestCount,
    estimatedUsd: u.estimatedUsd,
    dailyRequestLimit: settings.dailyRequestLimit,
    dailySpendLimitUsd: settings.dailySpendLimitUsd,
    nextCostUsd,
  });
  if (!budget.allowed) {
    return { allowed: false, status: 429, error: budget.reason };
  }

  burstWindowTimestamps.push(now);
  return { allowed: true, status: 200 };
}

export function recordApiUsage(kind: 'chat' | 'vision' | 'stt' | 'tts'): void {
  const u = readStoredUsage();
  const cost = estimateRequestCostUsd(kind);
  const next: StoredUsage = {
    dateKey: u.dateKey,
    requestCount: u.requestCount + 1,
    visionCount: u.visionCount + (kind === 'vision' ? 1 : 0),
    voiceCount: u.voiceCount + (kind === 'stt' || kind === 'tts' ? 1 : 0),
    estimatedUsd: Number((u.estimatedUsd + cost).toFixed(6)),
  };
  setServerKeyValue(USAGE_DB_KEY, JSON.stringify(next));
}
