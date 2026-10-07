"use client";

import { useSyncExternalStore } from "react";

// Browser online/offline state (Phase 3 B6). `navigator.onLine` is only a hint (it can say
// "online" with no route to the internet), but "offline" is reliable, and that is what the
// offline banner and the disabled stock buttons need.

type OnlineTarget = Pick<
  EventTarget,
  "addEventListener" | "removeEventListener"
>;

export function readOnline(nav?: { onLine?: boolean }): boolean {
  // Unknown (server render, odd browser) counts as online.
  return nav?.onLine !== false;
}

// Calls `listener` whenever the browser goes online or offline. Returns the unsubscribe function.
export function subscribeOnline(
  target: OnlineTarget,
  listener: () => void,
): () => void {
  target.addEventListener("online", listener);
  target.addEventListener("offline", listener);
  return () => {
    target.removeEventListener("online", listener);
    target.removeEventListener("offline", listener);
  };
}

function subscribe(listener: () => void): () => void {
  return subscribeOnline(window, listener);
}

function getSnapshot(): boolean {
  return readOnline(navigator);
}

function getServerSnapshot(): boolean {
  return true;
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
