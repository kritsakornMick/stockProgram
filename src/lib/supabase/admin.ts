import "server-only";

import { createClient } from "@supabase/supabase-js";

import { publicEnv } from "@/lib/env";
import { serverEnv } from "@/lib/env.server";
import type { Database } from "@/types/database";

// Secret-key client: BYPASSES RLS. Allowed only for user management, R2 presign/verify,
// public tracking lookup, cron-like jobs and scripts (docs/STANDARDS.md §6).
// Every call site must carry a comment explaining why the RLS bypass is needed.
export function createAdminClient() {
  return createClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    serverEnv.SUPABASE_SECRET_KEY,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
}
