"use client";

import { useCallback, useRef } from "react";

// One idempotency key per request, created when the request is first made and kept for retries
// of the same request (docs/STANDARDS.md §6). If the user changes anything in the request, the
// signature changes and a new key is made, so a corrected request is never confused with the
// failed one. After a success call done() so the next request starts fresh.
export function useRequestKey(): {
  keyFor: (signature: string) => string;
  done: () => void;
} {
  const current = useRef<{ signature: string; key: string } | null>(null);

  const keyFor = useCallback((signature: string) => {
    if (current.current?.signature !== signature) {
      current.current = { signature, key: crypto.randomUUID() };
    }
    return current.current.key;
  }, []);

  const done = useCallback(() => {
    current.current = null;
  }, []);

  return { keyFor, done };
}
