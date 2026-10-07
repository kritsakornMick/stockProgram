// Scanners and cameras often read the same code several times in a row. A code that repeats within
// the window is ignored, so one label never counts twice (docs/phase-2 B1). The window only
// protects a scan that is still active: once the screen has finished with it (saved, cancelled or
// an error shown) the screen calls reset(), so an intentional re-scan right afterwards is never
// dropped (Phase 2 review MINOR-5).

export const SCAN_DEDUPE_MS = 1500;

export type ScanDeduper = ((code: string) => boolean) & { reset: () => void };

// Returns a function that answers "should this scan be handled?". A different code is always
// accepted. The same code is accepted again once the window has passed since its last accepted
// scan, or once reset() has been called.
export function createScanDeduper(
  windowMs: number = SCAN_DEDUPE_MS,
  now: () => number = () => Date.now(),
): ScanDeduper {
  const accepted = new Map<string, number>();
  const accept = (code: string) => {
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
  return Object.assign(accept, { reset: () => accepted.clear() });
}
