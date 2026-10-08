"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";

import { LiveStatus } from "@/components/live-status";
import { actionError, type ActionResult } from "@/lib/errors";
import { watchFormActivity } from "@/lib/realtime/form-idle";
import {
  useLiveQuery,
  type LiveSubscription,
} from "@/lib/realtime/use-live-query";

// Makes a server-rendered page follow the database (docs/phase-3 B2): the page is rendered by the
// server as before, and when a subscribed table changes this re-renders it with fresh data
// (router.refresh) using the same rules as every live screen (debounce, one fetch at a time,
// refetch after reconnect and on focus). Numbers are always the ones the server renders: nothing
// is calculated in the browser.
//
// A refresh is deferred while the user is typing (Phase 3 review MINOR-2): if the network drops
// during a refresh, Next reloads the whole page and the typed text would be lost. The refresh
// runs as soon as the form is idle again (the form was submitted or the field was cleared).
// How often a deferred refresh checks whether the form became idle.
const IDLE_POLL_MS = 400;

export function LiveRefresh({
  liveKey,
  subscriptions,
  pollMs,
  className,
}: {
  liveKey: string;
  subscriptions: readonly LiveSubscription[];
  pollMs?: number;
  className?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const waiting = useRef<(() => void) | null>(null);
  const activity = useRef<ReturnType<typeof watchFormActivity> | null>(null);
  const disposed = useRef(false);

  useEffect(() => {
    disposed.current = false;
    activity.current = watchFormActivity(document);
    return () => {
      disposed.current = true;
      activity.current?.dispose();
      activity.current = null;
    };
  }, []);

  // The refresh is finished when the transition that started it is no longer pending.
  useEffect(() => {
    if (!pending && waiting.current) {
      waiting.current();
      waiting.current = null;
    }
  }, [pending]);

  const fetcher = useCallback(async () => {
    while (activity.current?.isBusy() && !disposed.current) {
      await new Promise((resolve) => window.setTimeout(resolve, IDLE_POLL_MS));
    }
    return new Promise<ActionResult<number>>((resolve) => {
      const finish = () => resolve({ ok: true, data: Date.now() });
      // A refresh that fails because the network is not really back makes Next reload the whole
      // page (and lose what the user was typing). A tiny request to a static file first tells us
      // whether the network works; if not, report a failure and let the hook retry later.
      fetch("/icons/icon-192.png", { method: "HEAD", cache: "no-store" })
        .then((response) => {
          if (!response.ok) throw new Error("network");
          waiting.current = finish;
          window.setTimeout(() => {
            if (waiting.current === finish) {
              waiting.current = null;
              finish();
            }
          }, 4000);
          startTransition(() => router.refresh());
        })
        .catch(() => resolve({ ok: false, error: actionError("UNKNOWN") }));
    });
  }, [router]);

  const live = useLiveQuery<number>({
    key: liveKey,
    fetcher,
    initialData: 0,
    subscriptions,
    pollMs,
  });

  return (
    <LiveStatus
      status={live.status}
      lastUpdatedAt={live.lastUpdatedAt}
      failed={live.failed}
      className={className}
    />
  );
}

// The same for the client report, with a switch ("อัปเดตอัตโนมัติ", on by default).
export function AutoRefreshToggle({
  liveKey,
  subscriptions,
}: {
  liveKey: string;
  subscriptions: readonly LiveSubscription[];
}) {
  const [on, setOn] = useState(true);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <label className="flex min-h-11 items-center gap-2 text-base font-semibold">
        <input
          type="checkbox"
          checked={on}
          onChange={(event) => setOn(event.target.checked)}
          className="size-5 accent-primary"
          data-testid="auto-refresh-toggle"
        />
        อัปเดตอัตโนมัติ
      </label>
      {on ? (
        <LiveRefresh liveKey={liveKey} subscriptions={subscriptions} />
      ) : (
        <span className="text-[13px] text-muted-foreground">
          ปิดอยู่ ตัวเลขไม่เปลี่ยนจนกว่าจะโหลดหน้าใหม่
        </span>
      )}
    </div>
  );
}
