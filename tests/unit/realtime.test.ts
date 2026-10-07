import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FOCUS_REFETCH_AFTER_MS,
  isStale,
  reconnectDelayMs,
} from "@/lib/realtime/backoff";
import { readOnline, subscribeOnline } from "@/lib/realtime/online";
import { createRefetchScheduler } from "@/lib/realtime/scheduler";

describe("createRefetchScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // A fetch that finishes only when the test says so.
  function controlledRun() {
    const finishers: Array<() => void> = [];
    let active = 0;
    let maxActive = 0;
    const run = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          finishers.push(() => {
            active -= 1;
            resolve();
          });
        }),
    );
    return {
      run,
      finish: async () => {
        finishers.shift()?.();
        await vi.advanceTimersByTimeAsync(0);
      },
      maxActive: () => maxActive,
    };
  }

  it("turns 10 events within 100 ms into one fetch", async () => {
    const { run, finish } = controlledRun();
    const scheduler = createRefetchScheduler(run, 300);
    for (let i = 0; i < 10; i++) {
      scheduler.notify();
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    expect(run).toHaveBeenCalledTimes(1);
    await finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("waits for the quiet period: an event restarts the 300 ms window", async () => {
    const { run } = controlledRun();
    const scheduler = createRefetchScheduler(run, 300);
    scheduler.notify();
    await vi.advanceTimersByTimeAsync(250);
    scheduler.notify();
    await vi.advanceTimersByTimeAsync(250);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("runs exactly one follow-up fetch for events that arrive during a fetch", async () => {
    const { run, finish, maxActive } = controlledRun();
    const scheduler = createRefetchScheduler(run, 300);
    scheduler.notify();
    await vi.advanceTimersByTimeAsync(300);
    expect(run).toHaveBeenCalledTimes(1);

    // five events while the first fetch is still running
    for (let i = 0; i < 5; i++) {
      scheduler.notify();
      await vi.advanceTimersByTimeAsync(20);
    }
    expect(run).toHaveBeenCalledTimes(1);

    await finish();
    expect(run).toHaveBeenCalledTimes(2);
    await finish();
    await vi.advanceTimersByTimeAsync(2000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(maxActive()).toBe(1);
  });

  it("never runs two fetches at once, also for trigger()", async () => {
    const { run, finish, maxActive } = controlledRun();
    const scheduler = createRefetchScheduler(run, 300);
    scheduler.trigger();
    scheduler.trigger();
    scheduler.trigger();
    expect(run).toHaveBeenCalledTimes(1);
    expect(scheduler.isRunning()).toBe(true);
    await finish();
    expect(run).toHaveBeenCalledTimes(2);
    await finish();
    expect(run).toHaveBeenCalledTimes(2);
    expect(maxActive()).toBe(1);
    expect(scheduler.isRunning()).toBe(false);
  });

  it("trigger() fetches at once, without the debounce", async () => {
    const { run } = controlledRun();
    const scheduler = createRefetchScheduler(run, 300);
    scheduler.trigger();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("keeps going after a fetch that throws", async () => {
    const run = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue(undefined);
    const scheduler = createRefetchScheduler(run, 300);
    scheduler.trigger();
    await vi.advanceTimersByTimeAsync(0);
    scheduler.notify();
    await vi.advanceTimersByTimeAsync(300);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("cancel() stops the pending timer and the follow-up", async () => {
    const { run, finish } = controlledRun();
    const scheduler = createRefetchScheduler(run, 300);
    scheduler.notify();
    scheduler.cancel();
    await vi.advanceTimersByTimeAsync(1000);
    expect(run).not.toHaveBeenCalled();

    const second = controlledRun();
    const other = createRefetchScheduler(second.run, 300);
    other.trigger();
    other.notify();
    other.cancel();
    await second.finish();
    expect(second.run).toHaveBeenCalledTimes(1);
    void finish;
  });
});

describe("reconnectDelayMs", () => {
  it("doubles from 1 s and stops at 30 s", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(reconnectDelayMs)).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
    ]);
  });

  it("copes with odd input", () => {
    expect(reconnectDelayMs(-3)).toBe(1000);
    expect(reconnectDelayMs(Number.NaN)).toBe(1000);
    expect(reconnectDelayMs(10_000)).toBe(30000);
  });
});

describe("isStale", () => {
  it("is stale when never fetched or older than 5 s", () => {
    expect(FOCUS_REFETCH_AFTER_MS).toBe(5000);
    expect(isStale(null, 100_000)).toBe(true);
    expect(isStale(100_000, 104_000)).toBe(false);
    expect(isStale(100_000, 105_000)).toBe(false);
    expect(isStale(100_000, 105_001)).toBe(true);
  });
});

describe("online state helper", () => {
  it("reads navigator.onLine, and treats unknown as online", () => {
    expect(readOnline({ onLine: true })).toBe(true);
    expect(readOnline({ onLine: false })).toBe(false);
    expect(readOnline({})).toBe(true);
    expect(readOnline(undefined)).toBe(true);
  });

  it("notifies on online and offline events and stops after unsubscribe", () => {
    const target = new EventTarget();
    const listener = vi.fn();
    const unsubscribe = subscribeOnline(target, listener);
    target.dispatchEvent(new Event("offline"));
    target.dispatchEvent(new Event("online"));
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    target.dispatchEvent(new Event("offline"));
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
