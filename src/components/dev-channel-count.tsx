"use client";

import { useEffect, useState } from "react";

import { createClient } from "@/lib/supabase/client";

// Development only (never rendered in a production build): the number of open realtime channels.
// A screen that leaks channels (a missing cleanup, StrictMode double mount) would make it grow;
// the leak check in docs/phase-3-report.md and the E2E suite read it.
export function DevChannelCount() {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const supabase = createClient();
    const read = () => setCount(supabase.getChannels().length);
    read();
    const timer = window.setInterval(read, 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (process.env.NODE_ENV === "production" || count === null) return null;
  return (
    <div
      data-testid="dev-channel-count"
      data-count={count}
      className="fixed bottom-[calc(var(--bottom-bar-h)+0.25rem)] left-1 z-50 rounded-sm bg-charcoal px-2 py-0.5 text-[13px] text-background tabular-nums lg:bottom-1"
    >
      dev: ช่อง realtime {count}
    </div>
  );
}
