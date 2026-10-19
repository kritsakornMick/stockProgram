// Scan feedback (docs/STANDARDS.md §7, DESIGN §7): a short high beep and a short vibration for
// success, a low double buzz and a longer vibration for errors. Sounds are generated with the Web
// Audio API (no audio files). Browser only: call these from event handlers.

export type FeedbackKind = "success" | "error" | "warning";

let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  context ??= new Ctor();
  if (context.state === "suspended") void context.resume();
  return context;
}

function tone(frequency: number, startMs: number, durationMs: number) {
  const ctx = audio();
  if (!ctx) return;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = "square";
  oscillator.frequency.value = frequency;
  const start = ctx.currentTime + startMs / 1000;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.25, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationMs / 1000);
  oscillator.connect(gain).connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(start + durationMs / 1000 + 0.02);
}

function vibrate(pattern: number | number[]) {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Some browsers refuse without a user gesture: feedback is optional.
    }
  }
}

// `sound: false` keeps the vibration and drops the beep (a screen with a mute button).
export function feedback(
  kind: FeedbackKind,
  options: { sound?: boolean } = {},
): void {
  const sound = options.sound !== false;
  try {
    if (kind === "success") {
      if (sound) tone(1760, 0, 90);
      vibrate(60);
    } else if (kind === "warning") {
      if (sound) tone(880, 0, 120);
      vibrate([60, 40, 60]);
    } else {
      if (sound) {
        tone(220, 0, 140);
        tone(196, 190, 200);
      }
      vibrate([80, 60, 80]);
    }
  } catch {
    // Never let feedback break a scan.
  }
}
