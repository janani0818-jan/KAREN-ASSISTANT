import { isAbortError, isTimeoutError } from './errorMessages.ts';

export interface SearchFallbackAttemptContext {
  useSearch: boolean;
  timeoutMs: number;
  signal: AbortSignal;
  attemptId: number;
  isActiveAttempt: () => boolean;
}

export interface SearchFallbackOptions<T> {
  enableSearch: boolean;
  searchTimeoutMs?: number;
  fallbackTimeoutMs?: number;
  signal?: AbortSignal;
  hasEmittedOutput: () => boolean;
  attempt: (ctx: SearchFallbackAttemptContext) => Promise<T>;
  onFallback?: (info: { reason: 'timeout' | 'search_error'; elapsedMs: number }) => void;
}

export interface SearchFallbackResult<T> {
  value: T;
  searchRequested: boolean;
  searchFallbackUsed: boolean;
  fallbackReason?: 'timeout' | 'search_error';
  attempts: number;
}

function createAbortError(message = 'Operation aborted.'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function linkParentSignal(parent: AbortSignal | undefined, child: AbortController): () => void {
  if (!parent) return () => {};
  if (parent.aborted) {
    child.abort(parent.reason);
    return () => {};
  }
  const onAbort = () => child.abort(parent.reason);
  parent.addEventListener('abort', onAbort, { once: true });
  return () => parent.removeEventListener('abort', onAbort);
}

/**
 * Runs an AI streaming turn with controlled, single-retry fallback when
 * Google Search grounding stalls or fails before any output/tool execution.
 *
 * Guarantees:
 * - At most 1 fallback retry (never loops).
 * - Immediately aborts the stalled attempt before launching retry so late
 *   chunks or callbacks cannot duplicate messages or tool calls.
 * - Never retries after caller cancellation or after output has already started.
 */
export async function executeWithSearchFallback<T>(
  options: SearchFallbackOptions<T>,
): Promise<SearchFallbackResult<T>> {
  const searchTimeoutMs = options.searchTimeoutMs ?? 8000;
  const fallbackTimeoutMs = options.fallbackTimeoutMs ?? 15000;
  let activeAttemptId = 0;

  if (options.signal?.aborted) {
    throw createAbortError('Request cancelled before start.');
  }

  const runOnce = async (useSearch: boolean, timeoutMs: number): Promise<T> => {
    const attemptId = ++activeAttemptId;
    const controller = new AbortController();
    const unlink = linkParentSignal(options.signal, controller);
    const isActiveAttempt = () => activeAttemptId === attemptId && !controller.signal.aborted;

    try {
      return await options.attempt({
        useSearch,
        timeoutMs,
        signal: controller.signal,
        attemptId,
        isActiveAttempt,
      });
    } finally {
      // Mark this attempt inactive on exit and cancel any lingering stream work.
      if (!controller.signal.aborted) {
        controller.abort();
      }
      unlink();
    }
  };

  const startedAt = Date.now();
  try {
    const value = await runOnce(
      options.enableSearch,
      options.enableSearch ? searchTimeoutMs : fallbackTimeoutMs,
    );
    return {
      value,
      searchRequested: options.enableSearch,
      searchFallbackUsed: false,
      attempts: 1,
    };
  } catch (err) {
    const callerAborted = Boolean(options.signal?.aborted) || isAbortError(err);
    const canFallback =
      options.enableSearch &&
      !callerAborted &&
      !options.hasEmittedOutput() &&
      (isTimeoutError(err) || /google_search|grounding|search tool/i.test(err instanceof Error ? err.message : ''));

    if (!canFallback) {
      throw err;
    }

    const reason: 'timeout' | 'search_error' = isTimeoutError(err) ? 'timeout' : 'search_error';
    options.onFallback?.({ reason, elapsedMs: Date.now() - startedAt });

    const value = await runOnce(false, fallbackTimeoutMs);
    return {
      value,
      searchRequested: true,
      searchFallbackUsed: true,
      fallbackReason: reason,
      attempts: 2,
    };
  }
}
