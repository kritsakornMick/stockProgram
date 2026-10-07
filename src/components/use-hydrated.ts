"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

// False while the page is server-rendered and during hydration, true once React runs in the
// browser. Submit buttons stay disabled until then: a click before hydration would submit the
// form natively (a GET with every field, including passwords, in the address bar).
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
