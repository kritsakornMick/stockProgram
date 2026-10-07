// The refetch scheduler behind useLiveQuery (Phase 3 B1). A change event can arrive many times
// in a burst, and a fetch can take a while, so:
//  * events are debounced: ten events within the window give one fetch;
//  * two fetches never run at the same time;
//  * events that arrive while a fetch runs give exactly one follow-up fetch after it.
// It is plain TypeScript with no React, so it is unit-tested with fake timers.

export const REFETCH_DEBOUNCE_MS = 300;

export type RefetchScheduler = {
  // A change event arrived: fetch after the debounce window.
  notify: () => void;
  // Fetch now (subscribed, window focus, manual refresh) unless one is already running, in which
  // case one follow-up fetch is queued.
  trigger: () => void;
  // Stop: no timer and no follow-up fetch will start any more.
  cancel: () => void;
  isRunning: () => boolean;
};

export function createRefetchScheduler(
  run: () => Promise<void>,
  debounceMs: number = REFETCH_DEBOUNCE_MS,
): RefetchScheduler {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let queued = false;
  let cancelled = false;

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function start() {
    if (cancelled) return;
    clearTimer();
    running = true;
    void run()
      .catch(() => {
        // The caller records its own errors; the scheduler only has to keep going.
      })
      .finally(() => {
        running = false;
        if (queued && !cancelled) {
          queued = false;
          start();
        }
      });
  }

  return {
    notify() {
      if (cancelled) return;
      if (running) {
        queued = true;
        return;
      }
      clearTimer();
      timer = setTimeout(start, debounceMs);
    },
    trigger() {
      if (cancelled) return;
      if (running) {
        queued = true;
        return;
      }
      start();
    },
    cancel() {
      cancelled = true;
      queued = false;
      clearTimer();
    },
    isRunning: () => running,
  };
}
