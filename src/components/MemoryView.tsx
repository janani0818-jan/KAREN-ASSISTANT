import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  Unlock,
} from 'lucide-react';
import { api } from '../lib/api';
import { detectSensitiveContent } from '../lib/karenLogic';
import { isMemoryExpired } from '../lib/memoryManager';
import { formatCloudMemoryCategoryLabel } from '../lib/standaloneLogic';
import type {
  Conversation,
  MemoryCategory,
  MemoryItem,
  MemoryRetentionPolicy,
  MemoryStoreStatusResponse,
} from '../types';

interface MemoryViewProps {
  memories: MemoryItem[];
  conversations?: Conversation[];
  defaultRetention?: MemoryRetentionPolicy;
  isOnline?: boolean;
  onSelectConversation?: (id: string) => void;
  onCreateMemory: (
    content: string,
    category: MemoryCategory,
    options?: { retentionPolicy?: MemoryRetentionPolicy },
  ) => Promise<void>;
  onUpdateMemory: (
    id: string,
    patch: Partial<Pick<MemoryItem, 'content' | 'category' | 'includeInContext' | 'retentionPolicy'>>,
  ) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<string | undefined>;
  onClearMemories?: (category: MemoryCategory | 'all') => Promise<string>;
}

const CATEGORIES: Array<{ id: MemoryCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'project', label: 'Project' },
  { id: 'preference', label: 'Preference' },
  { id: 'personal', label: 'Personal' },
  { id: 'context', label: 'Context' },
  { id: 'visual_observation', label: 'Visual' },
  { id: 'college_note', label: 'College' },
  { id: 'shopping_note', label: 'Shopping' },
];

export function MemoryView({
  memories,
  conversations = [],
  defaultRetention = 'permanent',
  isOnline = true,
  onSelectConversation,
  onCreateMemory,
  onUpdateMemory,
  onDeleteMemory,
  onClearMemories,
}: MemoryViewProps) {
  const [filter, setFilter] = useState<MemoryCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('preference');
  const [newRetention, setNewRetention] = useState<MemoryRetentionPolicy>(defaultRetention);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusInfo, setStatusInfo] = useState<MemoryStoreStatusResponse | null>(null);
  const [confirmClearTarget, setConfirmClearTarget] = useState<MemoryCategory | 'all' | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editCategory, setEditCategory] = useState<MemoryCategory>('context');
  const [editRetention, setEditRetention] = useState<MemoryRetentionPolicy>('permanent');

  const refreshStatus = useCallback(async () => {
    try {
      const s = await api.getMemoryStatus();
      setStatusInfo(s);
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [memories.length, refreshStatus]);

  useEffect(() => {
    setNewRetention(defaultRetention);
  }, [defaultRetention]);

  const sensitivePreview = detectSensitiveContent(newContent);

  const filtered = memories.filter((m) => {
    if (filter !== 'all' && m.category !== filter) return false;
    if (query.trim() && !m.content.toLowerCase().includes(query.trim().toLowerCase())) return false;
    return true;
  });

  const recentConversations = conversations.slice(0, 4);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = newContent.trim();
    if (!trimmed) {
      setError('Enter a fact or preference for KAREN to remember.');
      return;
    }
    const check = detectSensitiveContent(trimmed);
    if (check.flagged) {
      setError(`Blocked for your privacy: ${check.reason}`);
      return;
    }
    try {
      await onCreateMemory(trimmed, newCategory, { retentionPolicy: newRetention });
      setNewContent('');
      setNotice('Saved to hybrid memory store.');
      void refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save memory.');
    }
  };

  const handleSaveEdit = async (id: string) => {
    setError(null);
    const check = detectSensitiveContent(editContent);
    if (check.flagged) {
      setError(`Blocked for your privacy: ${check.reason}`);
      return;
    }
    try {
      await onUpdateMemory(id, {
        content: editContent.trim(),
        category: editCategory,
        retentionPolicy: editRetention,
      });
      setEditingId(null);
      setNotice('Memory updated.');
      void refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update memory.');
    }
  };

  const handleDeleteClick = async (id: string) => {
    setError(null);
    try {
      const msg = await onDeleteMemory(id);
      if (msg) setNotice(msg);
      void refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete memory.');
    }
  };

  const handleConfirmClear = async (target: MemoryCategory | 'all') => {
    if (!onClearMemories) return;
    setError(null);
    try {
      const msg = await onClearMemories(target);
      setNotice(msg);
      setConfirmClearTarget(null);
      void refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clear memories.');
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div>
        <p className="text-[11px] font-medium tracking-[0.2em] text-[#C5A46D]">
          HYBRID MEMORY
        </p>
        <h1 className="mt-1 font-display text-2xl font-semibold text-[#E6E8ED]">
          Memory centre
        </h1>
        <p className="mt-1 text-sm text-[#9299A5]">
          Recent conversations, project context, approved memories, and local/cloud synchronization status. Secrets are blocked automatically.
        </p>
        {!isOnline && (
          <p className="mt-2 inline-block rounded-lg border border-[#C5A46D]/35 bg-[#C5A46D]/10 px-3 py-1 text-xs text-[#E6E8ED]">
            Offline mode — showing cached read-only memories from this device.
          </p>
        )}
      </div>

      {/* Honest Encryption & Storage Status Banner */}
      {statusInfo && (
        <section
          className={`flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-xs ${
            statusInfo.encryption.enabled
              ? 'border-emerald-500/25 bg-emerald-950/15 text-emerald-100'
              : 'border-[#C5A46D]/28 bg-[#171B23]/80 text-[#E6E8ED]'
          }`}
          data-testid="memory-encryption-banner"
        >
          {statusInfo.encryption.enabled ? (
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
          ) : (
            <Unlock className="mt-0.5 h-4 w-4 shrink-0 text-[#C5A46D]" />
          )}
          <div className="min-w-0 space-y-1">
            <p className="font-medium">
              {statusInfo.encryption.enabled
                ? 'AES-256-GCM encryption at rest active (server-side)'
                : 'Local storage unencrypted (KAREN_MEMORY_KEY not configured)'}
              {' · '}
              <span className="font-mono text-[11px] tabular-nums text-[#9299A5]">
                {statusInfo.summary.totalActive} active · {statusInfo.summary.expiredCount} expired ·{' '}
                {statusInfo.summary.pendingDeleteCount} pending cloud delete(s) · ~
                {(statusInfo.summary.approxBytes / 1024).toFixed(1)} KB
              </span>
            </p>
            <p className="text-[11px] text-[#9299A5]">{statusInfo.encryption.honestDisclosure}</p>
          </div>
        </section>
      )}

      {notice && (
        <div
          className="rounded-xl border border-[#C5A46D]/30 bg-[#C5A46D]/10 px-4 py-2.5 text-xs text-[#E6E8ED]"
          data-testid="memory-notice"
        >
          {notice}
        </div>
      )}

      {/* Recent Conversations Quick Strip */}
      {recentConversations.length > 0 && onSelectConversation && (
        <section className="karen-glass rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#E6E8ED]">
              Recent conversations
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-[#9299A5]">
              {conversations.length} thread{conversations.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {recentConversations.map((conv) => (
              <button
                key={conv.id}
                type="button"
                onClick={() => onSelectConversation(conv.id)}
                className="flex min-h-14 items-start gap-2.5 rounded-xl border border-[#E6E8ED]/8 bg-[#090B10]/50 px-3.5 py-2.5 text-left transition-colors hover:border-[#C5A46D]/35 hover:bg-[#171B23]"
              >
                <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#C5A46D]" />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-medium text-[#E6E8ED]">
                    {conv.title}
                  </span>
                  <span className="mt-0.5 block text-[11px] tabular-nums text-[#9299A5]">
                    {new Date(conv.updatedAt).toLocaleDateString([], {
                      month: 'short',
                      day: 'numeric',
                    })}
                    {typeof conv.messageCount === 'number' ? ` · ${conv.messageCount} msgs` : ''}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Add Memory Form */}
      <section className="karen-glass rounded-2xl p-6">
        <form onSubmit={handleAdd} className="space-y-3">
          <div className="grid gap-3 md:grid-cols-12">
            <div className="md:col-span-6">
              <label htmlFor="memory-content-input" className="mb-1.5 block text-xs text-[#9299A5]">
                Add approved memory
              </label>
              <input
                id="memory-content-input"
                type="text"
                value={newContent}
                onChange={(e) => {
                  setNewContent(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="e.g. Prefer TypeScript examples for my Dell Inspiron 14 setup"
                className="w-full rounded-xl border border-[#E6E8ED]/10 bg-[#090B10] px-3.5 py-2.5 text-sm text-[#E6E8ED] placeholder:text-[#9299A5]/70 focus:border-[#C5A46D]/60 focus:outline-none"
              />
            </div>
            <div className="md:col-span-3">
              <label htmlFor="memory-category-select" className="mb-1.5 block text-xs text-[#9299A5]">
                Category
              </label>
              <select
                id="memory-category-select"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                className="w-full rounded-xl border border-[#E6E8ED]/10 bg-[#090B10] px-3 py-2.5 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/60 focus:outline-none"
              >
                <option value="preference">Preference</option>
                <option value="project">Project</option>
                <option value="personal">Personal</option>
                <option value="context">Context</option>
                <option value="visual_observation">Visual observation</option>
                <option value="college_note">College note</option>
                <option value="shopping_note">Shopping note</option>
              </select>
            </div>
            <div className="md:col-span-3">
              <label htmlFor="memory-retention-select" className="mb-1.5 block text-xs text-[#9299A5]">
                Retention
              </label>
              <select
                id="memory-retention-select"
                value={newRetention}
                onChange={(e) => setNewRetention(e.target.value as MemoryRetentionPolicy)}
                className="w-full rounded-xl border border-[#E6E8ED]/10 bg-[#090B10] px-3 py-2.5 text-sm text-[#E6E8ED] focus:border-[#C5A46D]/60 focus:outline-none"
              >
                <option value="permanent">Permanent</option>
                <option value="90d">90 days</option>
                <option value="30d">30 days</option>
                <option value="7d">7 days</option>
                <option value="session">Session (12h)</option>
              </select>
            </div>
          </div>

          {(sensitivePreview.flagged || error) && (
            <div className="flex items-start gap-2 rounded-xl border border-[#E57373]/35 bg-[#E57373]/10 px-3.5 py-2.5 text-xs text-[#F4B4B4]">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error || `Sensitive data detected: ${sensitivePreview.reason}`}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <p className="text-xs text-[#9299A5]">
              {memories.filter((m) => m.includeInContext).length} of {memories.length} items active in AI context
            </p>
            <button
              type="submit"
              className="karen-btn-gold inline-flex min-h-10 items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold"
            >
              <Plus className="h-4 w-4" />
              <span>Save memory</span>
            </button>
          </div>
        </form>
      </section>

      {/* Filter & Memory List */}
      <section className="karen-glass rounded-2xl p-6">
        <div className="flex flex-col justify-between gap-4 border-b border-[#E6E8ED]/8 pb-4 sm:flex-row sm:items-center">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilter(cat.id)}
                className={`border-b-2 pb-1.5 font-medium transition-colors whitespace-nowrap ${
                  filter === cat.id
                    ? 'border-[#C5A46D] text-[#E6E8ED]'
                    : 'border-transparent text-[#9299A5] hover:text-[#E6E8ED]'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 rounded-xl border border-[#E6E8ED]/10 bg-[#090B10] px-3 py-2 sm:w-56">
              <Search className="h-3.5 w-3.5 text-[#9299A5]" />
              <label htmlFor="memory-search-input" className="sr-only">
                Search memories
              </label>
              <input
                id="memory-search-input"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search memories..."
                className="w-full bg-transparent text-xs text-[#E6E8ED] placeholder:text-[#9299A5]/70 focus:outline-none"
              />
            </div>

            {onClearMemories && filtered.length > 0 && (
              confirmClearTarget === filter ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleConfirmClear(filter)}
                    className="rounded-lg bg-[#E57373] px-3 py-2 text-[11px] font-semibold text-[#090B10] hover:brightness-105"
                  >
                    Confirm clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearTarget(null)}
                    className="rounded-lg border border-[#E6E8ED]/15 px-2.5 py-2 text-[11px] text-[#E6E8ED] hover:bg-[#171B23]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearTarget(filter)}
                  className="rounded-lg border border-[#E57373]/30 px-3 py-2 text-[11px] text-[#F4B4B4] hover:bg-[#E57373]/10 whitespace-nowrap"
                >
                  {filter === 'all' ? 'Clear all' : 'Clear category'}
                </button>
              )
            )}
          </div>
        </div>

        <ul className="mt-2 divide-y divide-[#E6E8ED]/7">
          {filtered.map((item) => {
            const isEditing = editingId === item.id;
            return (
              <li key={item.id} className="py-4">
                {isEditing ? (
                  <div className="space-y-2.5">
                    <textarea
                      rows={2}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="w-full rounded-xl border border-[#C5A46D]/45 bg-[#090B10] px-3.5 py-2.5 text-sm text-[#E6E8ED] focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
                          className="rounded-lg border border-[#E6E8ED]/12 bg-[#090B10] px-2.5 py-1.5 text-xs text-[#E6E8ED]"
                        >
                          <option value="preference">Preference</option>
                          <option value="project">Project</option>
                          <option value="personal">Personal</option>
                          <option value="context">Context</option>
                          <option value="visual_observation">Visual observation</option>
                          <option value="college_note">College note</option>
                          <option value="shopping_note">Shopping note</option>
                        </select>
                        <select
                          value={editRetention}
                          onChange={(e) => setEditRetention(e.target.value as MemoryRetentionPolicy)}
                          className="rounded-lg border border-[#E6E8ED]/12 bg-[#090B10] px-2.5 py-1.5 text-xs text-[#E6E8ED]"
                        >
                          <option value="permanent">Permanent</option>
                          <option value="90d">90 days</option>
                          <option value="30d">30 days</option>
                          <option value="7d">7 days</option>
                          <option value="session">Session (12h)</option>
                        </select>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-lg border border-[#E6E8ED]/15 px-3 py-1.5 text-xs text-[#9299A5] hover:text-[#E6E8ED]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(item.id)}
                          className="karen-btn-gold rounded-lg px-3.5 py-1.5 text-xs font-semibold"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-[#9299A5]">
                        <span className="text-[#C5A46D]">
                          {formatCloudMemoryCategoryLabel(item.category)}
                        </span>
                        {' · '}
                        {item.source === 'approved_proposal' ? 'Approved suggestion' : 'Manual'}
                        {' · '}
                        {new Date(item.updatedAt).toLocaleDateString()}
                        {item.retentionPolicy && item.retentionPolicy !== 'permanent'
                          ? ` · Retention: ${item.retentionPolicy}`
                          : ''}
                        {item.syncStatus ? ` · ${item.syncStatus.replace('_', ' ')}` : ''}
                        {item.encrypted ? ' · Encrypted' : ''}
                        {isMemoryExpired(item) ? ' · Expired (excluded from AI)' : ''}
                      </p>
                      <p className="mt-1 text-sm leading-relaxed text-[#E6E8ED]">{item.content}</p>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs text-[#9299A5]">
                        <input
                          type="checkbox"
                          checked={item.includeInContext}
                          onChange={(e) =>
                            onUpdateMemory(item.id, { includeInContext: e.target.checked })
                          }
                          className="h-3.5 w-3.5 accent-[#C5A46D]"
                        />
                        <span>Use in context</span>
                      </label>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditContent(item.content);
                          setEditCategory(item.category);
                          setEditRetention(item.retentionPolicy ?? 'permanent');
                        }}
                        aria-label={`Edit memory '${item.content.slice(0, 24)}'`}
                        className="rounded-lg p-2 text-[#9299A5] hover:bg-[#171B23] hover:text-[#E6E8ED]"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDeleteClick(item.id)}
                        aria-label={`Delete memory '${item.content.slice(0, 24)}'`}
                        className="rounded-lg p-2 text-[#9299A5] hover:bg-[#171B23] hover:text-[#E57373]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
          {filtered.length === 0 && (
            <li className="py-10 text-center text-sm text-[#9299A5]">
              No saved memories match this filter.
            </li>
          )}
        </ul>
      </section>
    </div>
  );
}
