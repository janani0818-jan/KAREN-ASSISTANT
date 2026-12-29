import { useCallback, useEffect, useState } from 'react';
import {
  Cloud,
  CloudDownload,
  CloudUpload,
  Gauge,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { useCloudAuth } from '../hooks/useCloudAuth';
import { api } from '../lib/api';
import {
  type CloudPullResult,
  detectCloudMemoryConflicts,
  pullCloudRecords,
  syncLocalToCloud,
} from '../lib/cloudSync';
import type {
  ApiUsageSnapshot,
  Conversation,
  KarenSettings,
  MemoryItem,
  NoteItem,
} from '../types';

interface CloudSyncPanelProps {
  settings: KarenSettings;
  memories: MemoryItem[];
  notes: NoteItem[];
  conversations: Conversation[];
  isOnline: boolean;
  onUpdateSettings: (patch: Partial<KarenSettings>) => Promise<void>;
  onMergeCloudRecords: (pulled: CloudPullResult) => Promise<{
    addedMemories: number;
    addedNotes: number;
  }>;
}

export function CloudSyncPanel({
  settings,
  memories,
  notes,
  conversations,
  isOnline,
  onUpdateSettings,
  onMergeCloudRecords,
}: CloudSyncPanelProps) {
  const auth = useCloudAuth();
  const [usage, setUsage] = useState<ApiUsageSnapshot | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [reqLimitDraft, setReqLimitDraft] = useState(settings.dailyRequestLimit);
  const [spendLimitDraft, setSpendLimitDraft] = useState(settings.dailySpendLimitUsd);
  const [savingLimits, setSavingLimits] = useState(false);

  const [syncBusy, setSyncBusy] = useState<'push' | 'pull' | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  useEffect(() => {
    setReqLimitDraft(settings.dailyRequestLimit);
    setSpendLimitDraft(settings.dailySpendLimitUsd);
  }, [settings.dailyRequestLimit, settings.dailySpendLimitUsd]);

  const refreshUsage = useCallback(async () => {
    try {
      setUsageError(null);
      const snap = await api.getUsage();
      setUsage(snap);
    } catch (err) {
      setUsageError(err instanceof Error ? err.message : 'Unable to load usage metrics.');
    }
  }, []);

  useEffect(() => {
    void refreshUsage();
  }, [refreshUsage]);

  const handleSaveLimits = async () => {
    setSavingLimits(true);
    setSyncError(null);
    setSyncMessage(null);
    try {
      await onUpdateSettings({
        dailyRequestLimit: Math.min(10000, Math.max(1, Math.round(Number(reqLimitDraft) || 250))),
        dailySpendLimitUsd: Math.min(500, Math.max(0.05, Number(spendLimitDraft) || 1.0)),
      });
      await refreshUsage();
      setSyncMessage('Usage limits and spending cap saved.');
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to save limits.');
    } finally {
      setSavingLimits(false);
    }
  };

  const handlePush = async () => {
    if (!auth.user) return;
    setSyncBusy('push');
    setSyncError(null);
    setSyncMessage(null);
    try {
      const deviceLabel = /Android/i.test(navigator.userAgent)
        ? 'Android Mobile Companion'
        : 'Desktop / Web Client';
      const memStatus = await api.getMemoryStatus().catch(() => null);
      const pendingDeleteIds = memStatus?.pendingTombstones.map((t) => t.id) ?? [];
      const summary = await syncLocalToCloud({
        user: auth.user,
        settings,
        memories,
        notes,
        conversations,
        deviceLabel,
        pendingDeleteIds,
      });
      if (summary.confirmedDeletedIds.length > 0) {
        await api.confirmMemoryTombstones(summary.confirmedDeletedIds).catch(() => {});
      }
      if (summary.pushedMemoryIds.length > 0) {
        await api.markMemoriesSyncStatus(summary.pushedMemoryIds, 'synced').catch(() => {});
      }
      setLastSyncedAt(summary.syncedAt);
      setSyncMessage(
        summary.skippedMemorySync
          ? `Synced ${summary.pushedNotes} notes and ${summary.pushedConversations} chat titles. Memory sync is turned off.`
          : `Synced ${summary.pushedMemories} memories (${summary.confirmedDeletedIds.length} cloud deletions confirmed), ${summary.pushedNotes} notes, and ${summary.pushedConversations} chat titles.`,
      );
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Cloud sync failed.');
    } finally {
      setSyncBusy(null);
    }
  };

  const handlePull = async () => {
    if (!auth.user) return;
    setSyncBusy('pull');
    setSyncError(null);
    setSyncMessage(null);
    try {
      const pulled = await pullCloudRecords(auth.user.uid);
      const conflicts = detectCloudMemoryConflicts(memories, pulled.memories);
      const merged = await onMergeCloudRecords(pulled);
      if (pulled.lastSyncedAt) setLastSyncedAt(pulled.lastSyncedAt);
      setSyncMessage(
        conflicts.length > 0
          ? `Pulled cloud data: added ${merged.addedMemories} memories and ${merged.addedNotes} notes. ${conflicts.length} memory edit conflict(s) flagged for review.`
          : `Pulled cloud data: added ${merged.addedMemories} new memories and ${merged.addedNotes} new notes locally.`,
      );
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Could not pull cloud records.');
    } finally {
      setSyncBusy(null);
    }
  };

  const reqPct = usage
    ? Math.min(100, Math.round((usage.requestCount / Math.max(1, usage.dailyRequestLimit)) * 100))
    : 0;
  const usdPct = usage
    ? Math.min(
        100,
        Math.round((usage.estimatedUsd / Math.max(0.01, usage.dailySpendLimitUsd)) * 100),
      )
    : 0;

  return (
    <div className="space-y-6">
      {/* Cloud Account & Optional Laptop Sync */}
      <section className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E6E8ED]/10 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-[#C5A46D]" />
              <h2 className="font-display text-base font-semibold text-[#E6E8ED]">
                Standalone Cloud Sync & Optional Laptop Link
              </h2>
            </div>
            <p className="max-w-2xl text-xs text-[#9299A5]">
              Sign in with Google to sync approved memories, saved notes, conversation titles, and preferences across your Android phone and Windows laptop. Your phone works independently when the laptop is off.
            </p>
          </div>

          {!isOnline && (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/35 bg-[#1D1912]/40 px-2.5 py-1 text-xs font-medium text-amber-200">
              <WifiOff className="h-3.5 w-3.5" />
              <span>Offline · cached notes available</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#E6E8ED]/10 bg-[#090B10] p-4">
          <div className="min-w-0 space-y-0.5">
            {!auth.authReady ? (
              <p className="text-sm text-[#9299A5]">Checking account session...</p>
            ) : auth.user ? (
              <>
                <p className="text-sm font-medium text-[#E6E8ED]">
                  Signed in as {auth.user.displayName || auth.user.email}
                </p>
                <p className="text-xs text-emerald-300">
                  {auth.user.email} {auth.user.emailVerified ? '· verified' : '· verify email to sync'}
                </p>
                {lastSyncedAt && (
                  <p className="text-[11px] text-[#9299A5]">
                    Last synced: {new Date(lastSyncedAt).toLocaleString()}
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-[#E6E8ED]">Not signed in to cloud sync</p>
                <p className="text-xs text-[#9299A5]">
                  Local SQLite storage stays active on this device without signing in.
                </p>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {auth.user ? (
              <>
                <button
                  type="button"
                  onClick={() => void handlePush()}
                  disabled={syncBusy !== null || !isOnline}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#C5A46D] px-3.5 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#D6BA88] disabled:opacity-50"
                  data-testid="cloud-sync-push"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  <span>{syncBusy === 'push' ? 'Syncing...' : 'Sync to Cloud'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handlePull()}
                  disabled={syncBusy !== null || !isOnline}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E8ED]/14 bg-[#12161E] px-3.5 py-2 text-xs font-medium text-[#E6E8ED] hover:bg-[#1E232E] disabled:opacity-50"
                  data-testid="cloud-sync-pull"
                >
                  <CloudDownload className="h-3.5 w-3.5" />
                  <span>{syncBusy === 'pull' ? 'Pulling...' : 'Pull from Cloud'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void auth.signOutUser()}
                  disabled={auth.authBusy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E8ED]/14 px-3 py-2 text-xs text-[#C9CED8] hover:bg-[#1E232E] disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign out</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void auth.signInWithGoogle()}
                disabled={!auth.authReady || auth.authBusy || !isOnline}
                className="inline-flex items-center gap-2 rounded-lg bg-[#C5A46D] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#D6BA88] disabled:opacity-50"
                data-testid="cloud-signin-btn"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>{auth.authBusy ? 'Signing in...' : 'Sign in with Google'}</span>
              </button>
            )}
          </div>
        </div>

        {(syncMessage || syncError || auth.authError) && (
          <div
            className={`rounded-lg border px-3.5 py-2 text-xs ${
              syncError || auth.authError
                ? 'border-rose-500/35 bg-rose-950/30 text-rose-200'
                : 'border-emerald-500/35 bg-emerald-950/25 text-emerald-200'
            }`}
          >
            {syncError || auth.authError || syncMessage}
          </div>
        )}

        <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-[#E6E8ED]/10 pt-4 text-sm text-[#E6E8ED]">
          <div>
            <p className="font-medium">Sync approved memories with cloud account</p>
            <p className="text-xs text-[#9299A5]">
              Turn off to keep all memories strictly local on this device. Deletions made while off wait in a local tombstone queue until sync resumes.
            </p>
          </div>
          <input
            type="checkbox"
            checked={settings.memorySyncEnabled}
            onChange={(e) => void onUpdateSettings({ memorySyncEnabled: e.target.checked })}
            className="h-4 w-4 shrink-0 accent-[#C5A46D]"
            data-testid="toggle-memory-sync"
          />
        </label>

        <div className="flex items-start gap-2.5 rounded-lg border border-[#E6E8ED]/10 bg-[#090B10]/50 px-3.5 py-2.5 text-[11px] text-[#9299A5]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <p>
            Privacy guarantee: raw camera frames, microphone audio, and server API keys are never uploaded to cloud storage. Only approved text memories, saved notes, conversation titles, and preferences sync under your private user ID.
          </p>
        </div>
      </section>

      {/* Daily Usage, Budget Caps & Mobile Bandwidth */}
      <section className="rounded-xl border border-[#E6E8ED]/10 bg-[#171B23] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E8ED]/10 pb-4">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-[#C5A46D]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[#E6E8ED]">
                API Usage, Cost Caps & Mobile Data Saver
              </h2>
              <p className="text-xs text-[#9299A5]">
                Daily limits are enforced on the server (<code className="font-mono">429</code> stop) to prevent runaway cloud charges.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refreshUsage()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E8ED]/14 bg-[#12161E] px-3 py-1.5 text-xs text-[#E6E8ED] hover:bg-[#1E232E]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {usageError && (
          <p className="text-xs text-rose-300">{usageError}</p>
        )}

        {usage && (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2 rounded-lg border border-[#E6E8ED]/10 bg-[#090B10] p-4">
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-[#9299A5]">Requests today ({usage.dateKey})</span>
                <span className="font-mono tabular-nums text-[#E6E8ED]">
                  {usage.requestCount} / {usage.dailyRequestLimit}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#1E232E]">
                <div
                  className={`h-full transition-all ${
                    reqPct >= 90 ? 'bg-rose-400' : reqPct >= 70 ? 'bg-amber-400' : 'bg-[#C5A46D]'
                  }`}
                  style={{ width: `${reqPct}%` }}
                />
              </div>
              <p className="text-[11px] text-[#9299A5]">
                Vision: {usage.visionCount} · Voice (STT/TTS): {usage.voiceCount}
              </p>
            </div>

            <div className="space-y-2 rounded-lg border border-[#E6E8ED]/10 bg-[#090B10] p-4">
              <div className="flex items-baseline justify-between text-xs">
                <span className="text-[#9299A5]">Estimated spend today</span>
                <span className="font-mono tabular-nums text-[#E6E8ED]">
                  ${usage.estimatedUsd.toFixed(4)} / ${usage.dailySpendLimitUsd.toFixed(2)}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#1E232E]">
                <div
                  className={`h-full transition-all ${
                    usdPct >= 90 ? 'bg-rose-400' : usdPct >= 70 ? 'bg-amber-400' : 'bg-emerald-400'
                  }`}
                  style={{ width: `${usdPct}%` }}
                />
              </div>
              <p className="text-[11px] text-[#9299A5]">
                {usage.limitReached
                  ? usage.reason || 'Daily limit reached.'
                  : 'Conservative client/server estimate (exact billing is in your cloud console).'}
              </p>
            </div>
          </div>
        )}

        <div className="grid gap-4 pt-1 md:grid-cols-3">
          <div>
            <label htmlFor="daily-req-limit" className="mb-1 block text-xs text-[#9299A5]">
              Daily request limit
            </label>
            <input
              id="daily-req-limit"
              type="number"
              min={1}
              max={10000}
              value={reqLimitDraft}
              onChange={(e) => setReqLimitDraft(Number(e.target.value))}
              className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 font-mono text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="daily-spend-limit" className="mb-1 block text-xs text-[#9299A5]">
              Daily spend cap (USD)
            </label>
            <input
              id="daily-spend-limit"
              type="number"
              min={0.05}
              max={500}
              step={0.05}
              value={spendLimitDraft}
              onChange={(e) => setSpendLimitDraft(Number(e.target.value))}
              className="w-full rounded-lg border border-[#E6E8ED]/14 bg-[#090B10] px-3 py-2 font-mono text-sm text-[#E6E8ED] focus:border-[#C5A46D]/70 focus:outline-none"
            />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => void handleSaveLimits()}
              disabled={savingLimits}
              className="w-full rounded-lg bg-[#C5A46D] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#D6BA88] disabled:opacity-50"
              data-testid="save-usage-limits"
            >
              {savingLimits ? 'Saving...' : 'Save limits'}
            </button>
          </div>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-[#E6E8ED]/10 pt-4 text-sm text-[#E6E8ED]">
          <div>
            <p className="font-medium">Low-bandwidth mobile mode</p>
            <p className="text-xs text-[#9299A5]">
              Shrinks uploaded camera frames from 960px to 640px and lowers JPEG quality to save mobile data and battery.
            </p>
          </div>
          <input
            type="checkbox"
            checked={settings.lowBandwidthMode}
            onChange={(e) => void onUpdateSettings({ lowBandwidthMode: e.target.checked })}
            className="h-4 w-4 shrink-0 accent-[#C5A46D]"
            data-testid="toggle-low-bandwidth"
          />
        </label>
      </section>
    </div>
  );
}
