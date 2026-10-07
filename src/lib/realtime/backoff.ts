// Reconnect delays for a realtime channel (Phase 3 B1): 1 s, 2 s, 4 s ... up to 30 s.

export const RECONNECT_MIN_MS = 1_000;
export const RECONNECT_MAX_MS = 30_000;

// attempt 0 is the first retry after a failure.
export function reconnectDelayMs(attempt: number): number {
  const safe =
    Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  // 2 ** 40 is far above the cap; limiting the exponent keeps the number finite.
  return Math.min(RECONNECT_MIN_MS * 2 ** Math.min(safe, 40), RECONNECT_MAX_MS);
}

// A screen that has not fetched for this long refetches when the window gets focus again.
export const FOCUS_REFETCH_AFTER_MS = 5_000;

export function isStale(
  lastFetchAt: number | null,
  now: number,
  afterMs: number = FOCUS_REFETCH_AFTER_MS,
): boolean {
  return lastFetchAt === null || now - lastFetchAt > afterMs;
}
