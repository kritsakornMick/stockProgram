// Scanners and cameras often read the same code several times in a row. A code that repeats within
// the window is ignored, so one label never counts twice (docs/phase-2 B1).

export const SCAN_DEDUPE_MS = 1500;

export type ScanDeduper = (code: string) => boolean;

// Returns a function that answers "should this scan be handled?". A different code is always
// accepted. The same code is accepted again once the window has passed since its last accepted
// scan.
export function createScanDeduper(
  windowMs: number = SCAN_DEDUPE_MS,
  now: () => number = () => Date.now(),
): ScanDeduper {
  const accepted = new Map<string, number>();
  return (code: string) => {
    const time = now();
    const previous = accepted.get(code);
    if (previous !== undefined && time - previous < windowMs) return false;
    accepted.set(code, time);
    // Keep the map small during a long shift.
    if (accepted.size > 200) {
      for (const [key, at] of accepted) {
        if (time - at >= windowMs) accepted.delete(key);
      }
    }
    return true;
  };
}
