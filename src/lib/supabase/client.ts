import { createBrowserClient } from "@supabase/ssr";

import { publicEnv } from "@/lib/env";

// Browser client for Client Components. Uses the publishable key, so RLS always applies.
export function createClient() {
  return createBrowserClient(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
}
