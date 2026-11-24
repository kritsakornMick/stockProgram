"use client";

import { useCallback, useSyncExternalStore } from "react";

// A small value remembered in this browser (localStorage), for a convenience such as "the carrier
// I picked last". Never for anything that must be reliable or shared: storage can be blocked, so
// every access is wrapped and the screen works without it. Server render and hydration see the
// fallback; the stored value appears once React runs in the browser.

const CHANGED = "stored-value-changed";

// What was chosen in this page session, so the choice holds even when storage is blocked.
const memory = new Map<string, string>();

function read(key: string): string | null {
  const chosen = memory.get(key);
  if (chosen !== undefined) return chosen;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

export function useStoredValue(
  key: string,
  fallback: string,
): [string, (value: string) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(key) ?? fallback,
    () => fallback,
  );
  const set = useCallback(
    (next: string) => {
      memory.set(key, next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // storage blocked: the choice lasts until the page is closed only
      }
      window.dispatchEvent(new Event(CHANGED));
    },
    [key],
  );
  return [value, set];
}
