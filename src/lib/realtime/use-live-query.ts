"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ActionResult } from "@/lib/errors";
import { createClient } from "@/lib/supabase/client";

import { FOCUS_REFETCH_AFTER_MS, isStale, reconnectDelayMs } from "./backoff";
import { readOnline } from "./online";
import { createRefetchScheduler, type RefetchScheduler } from "./scheduler";

// useLiveQuery (docs/phase-3 B1): data that follows the database.
//  * The first data comes from the server component (`initialData`), so nothing flashes empty.
//  * `fetcher` (a server action) loads fresh data. It runs after any change event (debounced,
//    never two at once, one follow-up if events arrive meanwhile), after every (re)subscribe,
//    when the window gets focus again and the last fetch is older than 5 s, and every `pollMs`
//    if given (a safety net).
//  * If the channel fails, the status becomes "reconnecting" (the UI shows a Thai badge) and the
//    channel is rebuilt with exponential backoff from 1 s up to 30 s.
//  * Realtime uses the user's access token; the channel is removed on unmount. Every mount uses a
//    channel name of its own, so React StrictMode's double mount never leaves two channels behind.

export type LiveSubscription = {
  table: string;
  // A Postgres Changes filter such as "product_id=eq.<uuid>".
  filter?: string;
};

export type LiveStatus = "connecting" | "live" | "reconnecting";

export type LiveQueryOptions<T> = {
  // Names the channel; use something unique per screen, for example "stock-list".
  key: string;
  fetcher: () => Promise<ActionResult<T>>;
  initialData: T;
  subscriptions: readonly LiveSubscription[];
  // Also refetch on this interval (a safety net next to the events).
  pollMs?: number;
};

export type LiveQuery<T> = {
  data: T;
  status: LiveStatus;
  lastUpdatedAt: Date | null;
  // True while the last fetch failed; the data shown is the last good one.
  failed: boolean;
  refetch: () => void;
};

let channelCounter = 0;

const ONLINE_SETTLE_MS = 500;

export function useLiveQuery<T>({
  key,
  fetcher,
  initialData,
  subscriptions,
  pollMs,
}: LiveQueryOptions<T>): LiveQuery<T> {
  const [data, setData] = useState<T>(initialData);
  const [previousInitial, setPreviousInitial] = useState<T>(initialData);
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [failed, setFailed] = useState(false);
  const fetcherRef = useRef(fetcher);
  const schedulerRef = useRef<RefetchScheduler | null>(null);

  // New data from the server component (for example after a server action revalidated the page)
  // replaces what is shown.
  if (initialData !== previousInitial) {
    setPreviousInitial(initialData);
    setData(initialData);
  }

  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  const subscriptionsKey = JSON.stringify(subscriptions);
  const stableSubscriptions = useMemo(
    () => JSON.parse(subscriptionsKey) as LiveSubscription[],
    [subscriptionsKey],
  );

  useEffect(() => {
    const supabase = createClient();
    let disposed = false;
    let channel: RealtimeChannel | null = null;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let lastFetchAt: number | null = null;
    let failures = 0;
    let loadRetryTimer: ReturnType<typeof setTimeout> | undefined;

    // The data on the screen came from the server just now.
    lastFetchAt = Date.now();
    queueMicrotask(() => {
      if (!disposed) setLastUpdatedAt(new Date());
    });

    async function load() {
      if (disposed) return;
      // Offline: do not fetch (it would fail); the "online" event triggers a fetch.
      if (!readOnline(navigator)) return;
      try {
        const result = await fetcherRef.current();
        if (disposed) return;
        lastFetchAt = Date.now();
        if (result.ok) {
          failures = 0;
          setData(result.data);
          setLastUpdatedAt(new Date());
          setFailed(false);
        } else {
          markFailed();
        }
      } catch {
        if (!disposed) markFailed();
      }
    }

    // A failed fetch is retried with the same backoff as a failed channel, so a screen that
    // missed an update (for example the network was not really back yet) catches up by itself.
    function markFailed() {
      setFailed(true);
      if (loadRetryTimer !== undefined) return;
      const delay = reconnectDelayMs(failures);
      failures += 1;
      loadRetryTimer = setTimeout(() => {
        loadRetryTimer = undefined;
        scheduler.trigger();
      }, delay);
    }

    const scheduler = createRefetchScheduler(load);
    schedulerRef.current = scheduler;

    function teardownChannel() {
      if (channel) {
        const old = channel;
        channel = null;
        void supabase.removeChannel(old);
      }
    }

    function scheduleRetry() {
      if (disposed || retryTimer !== undefined) return;
      const delay = reconnectDelayMs(attempt);
      attempt += 1;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        void connect();
      }, delay);
    }

    async function connect() {
      if (disposed) return;
      teardownChannel();
      // Realtime must run with the user's current access token, or row-level security would
      // treat the channel as anonymous. supabase-js also updates it on every token refresh.
      const { data: sessionData } = await supabase.auth.getSession();
      if (disposed) return;
      const token = sessionData.session?.access_token;
      if (token) await supabase.realtime.setAuth(token);
      if (disposed) return;

      channelCounter += 1;
      // replication_ready: the server tells us when the database connection behind the channel can
      // really stream changes. Changes made between "subscribed" and that moment would be missed,
      // so the screen fetches once more when it arrives.
      const next = supabase.channel(`live:${key}:${channelCounter}`, {
        config: { broadcast: { replication_ready: true } },
      });
      next.on("system", {}, (payload: { status?: string }) => {
        if (disposed || channel !== next) return;
        if (payload.status === "ok") scheduler.trigger();
      });
      for (const subscription of stableSubscriptions) {
        next.on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: subscription.table,
            ...(subscription.filter ? { filter: subscription.filter } : {}),
          },
          () => scheduler.notify(),
        );
      }
      next.subscribe((state) => {
        // Ignore callbacks of a channel that was already replaced or removed.
        if (disposed || channel !== next) return;
        if (state === "SUBSCRIBED") {
          attempt = 0;
          if (retryTimer !== undefined) {
            clearTimeout(retryTimer);
            retryTimer = undefined;
          }
          setStatus("live");
          // Events can be missed while (re)connecting: always fetch once subscribed, and again
          // shortly after in case the server's "replication ready" message never arrives.
          scheduler.trigger();
          window.setTimeout(() => {
            if (!disposed && channel === next) scheduler.trigger();
          }, 2500);
        } else if (
          state === "CHANNEL_ERROR" ||
          state === "TIMED_OUT" ||
          state === "CLOSED"
        ) {
          setStatus("reconnecting");
          scheduleRetry();
        }
      });
      channel = next;
    }

    function onOffline() {
      setStatus("reconnecting");
    }
    function onOnline() {
      attempt = 0;
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer);
        retryTimer = undefined;
      }
      // Give the network a moment to settle: a request made in the very instant the connection
      // returns can be cut off, and a cut-off page refresh makes Next reload the whole page.
      window.setTimeout(() => scheduler.trigger(), ONLINE_SETTLE_MS);
      void connect();
    }
    function onVisible() {
      if (document.visibilityState !== "visible") return;
      if (isStale(lastFetchAt, Date.now(), FOCUS_REFETCH_AFTER_MS)) {
        scheduler.trigger();
      }
    }

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    const pollTimer =
      pollMs !== undefined
        ? setInterval(() => scheduler.trigger(), pollMs)
        : undefined;

    if (readOnline(navigator)) {
      void connect();
    } else {
      queueMicrotask(() => {
        if (!disposed) setStatus("reconnecting");
      });
    }

    return () => {
      disposed = true;
      scheduler.cancel();
      schedulerRef.current = null;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      if (loadRetryTimer !== undefined) clearTimeout(loadRetryTimer);
      if (pollTimer !== undefined) clearInterval(pollTimer);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      teardownChannel();
    };
  }, [key, stableSubscriptions, pollMs]);

  const refetch = useCallback(() => schedulerRef.current?.trigger(), []);

  return { data, status, lastUpdatedAt, failed, refetch };
}
