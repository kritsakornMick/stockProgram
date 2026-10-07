"use client";

import { useEffect, useState } from "react";

// True for a short time after `value` changes (not on the first render). A number that changes in
// real time gets a brief highlight so staff notice it (docs/DESIGN.md §7).
export function useFlashOnChange(value: unknown, ms: number = 600): boolean {
  const [previous, setPrevious] = useState(value);
  const [flash, setFlash] = useState(false);

  if (value !== previous) {
    setPrevious(value);
    setFlash(true);
  }

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(false), ms);
    return () => window.clearTimeout(timer);
  }, [flash, ms]);

  return flash;
}
